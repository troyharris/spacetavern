// sim owns its own types; sim imports nothing outside src/sim/ (docs/11 module boundaries).
// narrator (Phase 1+) imports sim *types* only, never sim internals.
//
// `SimEffect` is imported type-only from ./effects.js, which in turn imports these journal/
// state types type-only from here — a type-only circular reference, erased at compile time
// (no runtime cycle), same as the store's ColonistRow/SimColonist mirroring elsewhere.
import type { SimEffect } from './effects.js';

/** Colonist lifecycle status (docs/04). Phase 3 only ever produces 'active'. */
export type SimColonistStatus = 'active';

/** Relationship kinds (docs/05). `married` and `family` stay reserved and are never produced. */
export type SimRelationshipKind =
  'neutral' | 'friends' | 'rivals' | 'lovers' | 'partners' | 'estranged';

/** The gated romance milestones the AI may propose (`relationship_step`, docs/05, docs/09). */
export type SimRelationshipStep = 'become_lovers' | 'become_partners' | 'separate';

/** Why the sim refused a proposed step (journaled as `relationship_step_refused`). */
export type SimStepRefusal = 'wrong_kind' | 'thresholds' | 'too_soon' | 'already_committed';

export interface SimColonist {
  id: number;
  name: string;
  /** Immutable profile context; optional only for self-contained legacy sim fixtures. */
  age?: number;
  pronouns?: string;
  /** 0-100 trait: baseline pull toward the tavern (docs/04). */
  sociability: number;
  present: boolean;
  /** Tick after which a present colonist leaves; null when absent. */
  departsAfterTick: number | null;
  /** Flavor + casting hint only at slice (docs/04); not a labor simulation. */
  job: string;
  /** Base daily wage in scrip; payday use begins in Phase 2. */
  wageRate?: number;
  /** Reserved by ADR-0006; remains null while the product is text-only. */
  portraitRef?: string | null;
  /** 2-3 per colonist, drawn from the curated list (docs/04); sim never invents traits. */
  traits: string[];
  /** -100..100, drifts per tick/day via bounded deltas only (docs/04). */
  mood: number;
  /** Disposable scrip; drinks come out of this (docs/04). */
  cash: number;
  /** 0-5, resets overnight (docs/04). */
  intoxication: number;
  /** Currently-true facts, mutated only via the `update_bio_fact` effect (docs/04, Chunk 2). */
  bioFacts: string[];
  status: SimColonistStatus;
  /** Ticks (this day) at which the colonist was present; consumed by the off-screen step (docs/03). */
  presentTicksToday: number[];
}

export interface SimRelationship {
  /** Colonist id, or PLAYER_ID (see src/shared) for player-authored edges. */
  source: number;
  target: number;
  /** -100..100 general warmth/hostility (docs/05). */
  affinity: number;
  /** 0..100 romantic interest of source toward target (docs/05). */
  romance: number;
  /** AI-authored current texture, length-capped (docs/05); null until first written. */
  note: string | null;
  /** Derived from thresholds and stored for prompt clarity (docs/05). */
  kind: SimRelationshipKind;
  /** Day the current kind began (docs/05); 0 until a kind changes. */
  kindSinceDay: number;
}

export interface SimTavern {
  cash: number;
  /** -100..100 (docs/03 state ownership). */
  reputation: number;
  /** Running tallies for the day; reset by end-of-day (docs/03 end-of-day pipeline). */
  revenueToday: number;
  drinksToday: number;
  /** Latent Phase 2 accounting fields; migration 009 activates their gameplay paths. */
  openingCash: number;
  costOfGoodsToday: number;
  restockSpendToday: number;
  otherIncomeToday: number;
  otherExpenseToday: number;
  upkeep: number;
  insolvencySinceDay: number | null;
  /** Unprompted player actions taken this evening; reset by end-of-day (docs/08). */
  unpromptedActionsToday: number;
  /** The evening's drawn beat budget (docs/07); carried, not yet read. */
  beatBudgetToday: number;
}

export interface SimMenuItem {
  key: string;
  name: string;
  displayOrder: number;
  unitCost: number;
  referencePrice: number;
  price: number;
  /** null is tolerated only while reading a pre-migration/legacy fixture; schema 9 is finite. */
  stock: number | null;
  pendingRestock: number;
}

export type EconomyIndex = 'wage' | 'supply_cost';

export interface SimEconomyShove {
  id: string;
  index: EconomyIndex;
  amount: number;
  startDay: number;
  decayDays: number;
}

export interface SimEconomy {
  wageIndex: number;
  supplyCostIndex: number;
  activeShoves: SimEconomyShove[];
  /** The last colony events rolled, newest last (docs/03); carried, not yet written. */
  colonyEventHistory: { day: number; eventId: string }[];
}

/** Immutable accounting closure for one completed tavern day (docs/06, docs/10). */
export interface SimDailyLedger {
  day: number;
  openingCash: number;
  salesRevenue: number;
  drinksSold: number;
  costOfGoods: number;
  restockSpend: number;
  upkeep: number;
  otherIncome: number;
  otherExpense: number;
  closingCash: number;
  wageIndex: number;
  supplyCostIndex: number;
  paydayTotal: number;
}

export type SimPhase = 'evening' | 'closed';

export interface SimState {
  day: number;
  tick: number;
  phase: SimPhase;
  colonists: SimColonist[];
  relationships: SimRelationship[];
  tavern: SimTavern;
  menu: SimMenuItem[];
  economy: SimEconomy;
}

export type SimAction = { type: 'advance' };

export interface SimManagementPlanLine {
  itemKey: string;
  price: number;
  restockQuantity: number;
}

export type SimJournalEntry =
  | { type: 'game_created'; seed: number; name: string; playerName?: string }
  | { type: 'tick_advanced'; day: number; tick: number; rngPositions: Record<string, number> }
  | { type: 'colonist_arrived'; colonistId: number; name: string }
  | { type: 'colonist_departed'; colonistId: number; name: string }
  | { type: 'colonist_turned_away'; colonistId: number; name: string }
  | {
      type: 'drink_ordered';
      colonistId: number;
      name: string;
      item: string;
      price: number;
      itemName?: string;
      unitCost?: number;
    }
  | { type: 'stock_out'; colonistId: number; name: string; item: string; itemName: string }
  | {
      type: 'menu_prices_set';
      day: number;
      changes: { itemKey: string; from: number; to: number }[];
    }
  | {
      type: 'restock_order_set';
      day: number;
      lines: { itemKey: string; quantity: number; unitCost: number; total: number }[];
    }
  | {
      type: 'restock_arrived';
      day: number;
      lines: { itemKey: string; quantity: number; unitCost: number; total: number }[];
      total: number;
    }
  | { type: 'day_completed'; day: number; drinksSold: number; revenue: number }
  | { type: 'day_opened'; day: number }
  | { type: 'upkeep_paid'; day: number; amount: number }
  | { type: 'insolvency_started'; day: number; cash: number; recoveryDays: number }
  | { type: 'insolvency_warning'; day: number; cash: number; recoveryDays: number }
  | { type: 'solvency_restored'; day: number; cash: number }
  | { type: 'bankruptcy_declared'; day: number; cash: number; insolvencySinceDay: number }
  | ({ type: 'day_ledger_closed' } & SimDailyLedger)
  | {
      type: 'wages_paid';
      day: number;
      wageIndex: number;
      payments: { colonistId: number; amount: number }[];
      total: number;
    }
  | ({ type: 'economy_shove_applied' } & SimEconomyShove)
  | {
      type: 'economy_indices_updated';
      day: number;
      wageIndex: number;
      supplyCostIndex: number;
      expiredShoveIds: string[];
    }
  | {
      type: 'inventory_adjusted';
      itemKey: string;
      requested: number;
      applied: number;
      unitCost: number;
      costOfGoods: number;
      source: SimEffect;
    }
  | { type: 'effect_applied'; effect: SimEffect; effectsVersion: string }
  | {
      type: 'memory_added';
      colonistId: number;
      day: number;
      text: string;
      importance: number;
      tags: string[];
    }
  | {
      type: 'followup_scheduled';
      hint: string;
      participants: number[];
      earliestDay: number;
      expiresDay: number | null;
    }
  | {
      type: 'relationship_kind_changed';
      source: number;
      target: number;
      from: SimRelationshipKind;
      to: SimRelationshipKind;
      /** `step` for an accepted `relationship_step`, `derived` for threshold derivation. */
      cause?: 'derived' | 'step';
    }
  | {
      type: 'relationship_step_refused';
      source: number;
      target: number;
      step: SimRelationshipStep;
      reason: SimStepRefusal;
    }
  | {
      type: 'offscreen_day_simulated';
      day: number;
      moodShifts: { colonistId: number; from: number; to: number }[];
      relationshipShifts: {
        source: number;
        target: number;
        from: number;
        to: number;
        reason: 'copresence' | 'cowork' | 'decay';
      }[];
    };

export interface TickResult {
  state: SimState;
  entries: SimJournalEntry[];
}

/** A game-ending outcome decided by the deterministic close (docs/06). */
export interface SimEnding {
  reason: 'bankruptcy';
  /** The day whose close declared it (the closed day, not the following day). */
  day: number;
}

export interface EndOfDayResult extends TickResult {
  ledger: SimDailyLedger;
  ending: SimEnding | null;
}

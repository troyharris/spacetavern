import type {
  EndOfDayResult,
  SimDailyLedger,
  SimEnding,
  SimJournalEntry,
  SimState,
} from './types.js';
import type { Rng } from './rng.js';
import { runOffscreenDay } from './offscreen.js';
import { recomputeKinds } from './relationships.js';
import { economyForDay, isPayday, payWages } from './economy.js';
import { END_OF_DAY_MOOD_RELAX, INSOLVENCY_GRACE_DAYS, MOOD_MAX, MOOD_MIN } from './tuning.js';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

interface SolvencyOutcome {
  insolvencySinceDay: number | null;
  entries: SimJournalEntry[];
  ending: SimEnding | null;
}

/**
 * Insolvency timeline (docs/06). Closing below zero starts a grace period of
 * INSOLVENCY_GRACE_DAYS full recovery days; each continued negative close warns with the days
 * remaining; a negative close on since + INSOLVENCY_GRACE_DAYS declares bankruptcy. Zero is
 * solvent. Any nonnegative close before that check clears the insolvency.
 */
export function evaluateSolvency(
  day: number,
  closingCash: number,
  insolvencySinceDay: number | null,
): SolvencyOutcome {
  if (closingCash >= 0) {
    return {
      insolvencySinceDay: null,
      entries:
        insolvencySinceDay === null ? [] : [{ type: 'solvency_restored', day, cash: closingCash }],
      ending: null,
    };
  }
  if (insolvencySinceDay === null) {
    return {
      insolvencySinceDay: day,
      entries: [
        { type: 'insolvency_started', day, cash: closingCash, recoveryDays: INSOLVENCY_GRACE_DAYS },
      ],
      ending: null,
    };
  }
  const elapsed = day - insolvencySinceDay;
  if (elapsed >= INSOLVENCY_GRACE_DAYS) {
    return {
      insolvencySinceDay,
      entries: [{ type: 'bankruptcy_declared', day, cash: closingCash, insolvencySinceDay }],
      ending: { reason: 'bankruptcy', day },
    };
  }
  return {
    insolvencySinceDay,
    entries: [
      {
        type: 'insolvency_warning',
        day,
        cash: closingCash,
        recoveryDays: INSOLVENCY_GRACE_DAYS - elapsed,
      },
    ],
    ending: null,
  };
}

/** Recovery days left after the close of `lastClosedDay`, or null when solvent. */
export function recoveryDaysRemaining(
  lastClosedDay: number,
  insolvencySinceDay: number | null,
): number | null {
  if (insolvencySinceDay === null) return null;
  return Math.max(0, INSOLVENCY_GRACE_DAYS - (lastClosedDay - insolvencySinceDay));
}

// End-of-day pipeline (docs/03). Ledger, upkeep, paydays, the off-screen colonist step, solvency,
// and index decay are active. The only RNG use is the `'offscreen'` stream (contract 3).
export function runEndOfDay(state: SimState, rng: Rng): EndOfDayResult {
  let colonists = state.colonists.map((c) => ({ ...c }));
  const departureEntries: SimJournalEntry[] = [];

  for (const colonist of colonists) {
    if (colonist.present) {
      colonist.present = false;
      colonist.departsAfterTick = null;
      departureEntries.push({
        type: 'colonist_departed',
        colonistId: colonist.id,
        name: colonist.name,
      });
    }
    colonist.intoxication = 0;
    colonist.mood = clamp(
      Math.round(colonist.mood * (1 - END_OF_DAY_MOOD_RELAX)),
      MOOD_MIN,
      MOOD_MAX,
    );
  }

  // Wages use the index in effect on the closing day and never touch tavern cash (docs/06).
  const payday = isPayday(state.day);
  const wages = payday ? payWages(colonists, state.economy.wageIndex) : null;
  if (wages) colonists = wages.colonists;

  // Off-screen step (docs/03): after wages, before solvency; never touches tavern cash.
  const offscreen = runOffscreenDay(state.day, colonists, state.relationships, payday, rng);
  colonists = offscreen.colonists;
  const kinds = recomputeKinds(offscreen.relationships, state.day);
  const offscreenEntries: SimJournalEntry[] = [offscreen.entry, ...kinds.entries];

  // Next-day indices: decay is evaluated at D+1 and expired shoves are dropped (docs/03 step 5).
  const nextDay = state.day + 1;
  const next = economyForDay(state.economy.activeShoves, nextDay);

  const closingCash = state.tavern.cash - state.tavern.upkeep;
  const ledger: SimDailyLedger = {
    day: state.day,
    openingCash: state.tavern.openingCash,
    salesRevenue: state.tavern.revenueToday,
    drinksSold: state.tavern.drinksToday,
    costOfGoods: state.tavern.costOfGoodsToday,
    restockSpend: state.tavern.restockSpendToday,
    upkeep: state.tavern.upkeep,
    otherIncome: state.tavern.otherIncomeToday,
    otherExpense: state.tavern.otherExpenseToday,
    closingCash,
    wageIndex: state.economy.wageIndex,
    supplyCostIndex: state.economy.supplyCostIndex,
    paydayTotal: wages?.total ?? 0,
  };

  const solvency = evaluateSolvency(state.day, closingCash, state.tavern.insolvencySinceDay);

  const upkeepEntry: SimJournalEntry = {
    type: 'upkeep_paid',
    day: state.day,
    amount: state.tavern.upkeep,
  };
  const ledgerEntry: SimJournalEntry = { type: 'day_ledger_closed', ...ledger };

  const tail: SimJournalEntry[] = [];
  if (wages) {
    tail.push({
      type: 'wages_paid',
      day: state.day,
      wageIndex: state.economy.wageIndex,
      payments: wages.payments,
      total: wages.total,
    });
  }
  if (
    next.expiredShoveIds.length > 0 ||
    next.economy.wageIndex !== state.economy.wageIndex ||
    next.economy.supplyCostIndex !== state.economy.supplyCostIndex
  ) {
    tail.push({
      type: 'economy_indices_updated',
      day: nextDay,
      wageIndex: next.economy.wageIndex,
      supplyCostIndex: next.economy.supplyCostIndex,
      expiredShoveIds: next.expiredShoveIds,
    });
  }

  return {
    state: {
      ...state,
      day: nextDay,
      tick: 0,
      phase: 'closed',
      colonists,
      relationships: kinds.relationships,
      tavern: {
        ...state.tavern,
        cash: closingCash,
        openingCash: closingCash,
        revenueToday: 0,
        drinksToday: 0,
        costOfGoodsToday: 0,
        restockSpendToday: 0,
        otherIncomeToday: 0,
        otherExpenseToday: 0,
        unpromptedActionsToday: 0,
        insolvencySinceDay: solvency.insolvencySinceDay,
      },
      economy: { ...next.economy, colonyEventHistory: state.economy.colonyEventHistory },
    },
    entries: [
      ...departureEntries,
      upkeepEntry,
      ledgerEntry,
      ...offscreenEntries,
      ...solvency.entries,
      ...tail,
    ],
    ledger,
    ending: solvency.ending,
  };
}

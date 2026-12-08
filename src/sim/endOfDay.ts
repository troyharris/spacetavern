import type { EndOfDayResult, SimDailyLedger, SimJournalEntry, SimState } from './types.js';
import { economyForDay, isPayday, payWages } from './economy.js';
import { END_OF_DAY_MOOD_RELAX, MOOD_MAX, MOOD_MIN } from './tuning.js';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// End-of-day pipeline (docs/03). Ledger, upkeep, paydays, and index decay are active; solvency lands in Step 9. Purely deterministic; no RNG draws today.
export function runEndOfDay(state: SimState): EndOfDayResult {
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
      },
      economy: next.economy,
    },
    entries: [...departureEntries, upkeepEntry, ledgerEntry, ...tail],
    ledger,
  };
}

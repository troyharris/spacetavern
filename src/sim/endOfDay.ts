import type { EndOfDayResult, SimDailyLedger, SimJournalEntry, SimState } from './types.js';
import { END_OF_DAY_MOOD_RELAX, MOOD_MAX, MOOD_MIN } from './tuning.js';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// End-of-day pipeline (docs/03). Step 2 activates the generic ledger/upkeep path while upkeep
// remains zero for Phase 1-compatible worlds. Paydays, solvency, and index decay land in their
// later Phase 2 steps. Purely deterministic; no RNG draws today.
export function runEndOfDay(state: SimState): EndOfDayResult {
  const colonists = state.colonists.map((c) => ({ ...c }));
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
    paydayTotal: 0,
  };

  const upkeepEntry: SimJournalEntry = {
    type: 'upkeep_paid',
    day: state.day,
    amount: state.tavern.upkeep,
  };
  const ledgerEntry: SimJournalEntry = { type: 'day_ledger_closed', ...ledger };

  return {
    state: {
      ...state,
      day: state.day + 1,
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
    },
    entries: [...departureEntries, upkeepEntry, ledgerEntry],
    ledger,
  };
}

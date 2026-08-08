import type { SimJournalEntry, SimState, TickResult } from './types.js';
import { END_OF_DAY_MOOD_RELAX, MOOD_MAX, MOOD_MIN } from './tuning.js';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// End-of-day pipeline (docs/03), slice scope: everyone present departs, intoxication resets,
// mood relaxes toward neutral, the day rolls over. No upkeep/paydays/off-screen step at slice
// (docs/03 slice tier) — those land in Phase 2/3. Purely deterministic; no RNG draws today
// (an off-screen step that needs one is a later phase's addition, not this one's).
export function runEndOfDay(state: SimState): TickResult {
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

  const dayCompletedEntry: SimJournalEntry = {
    type: 'day_completed',
    day: state.day,
    drinksSold: state.tavern.drinksToday,
    revenue: state.tavern.revenueToday,
  };

  return {
    state: {
      ...state,
      day: state.day + 1,
      tick: 0,
      phase: 'closed',
      colonists,
      tavern: { ...state.tavern, revenueToday: 0, drinksToday: 0 },
    },
    entries: [...departureEntries, dayCompletedEntry],
  };
}

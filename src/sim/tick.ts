import type { Rng } from './rng.js';
import type { SimAction, SimColonist, SimJournalEntry, SimState, TickResult } from './types.js';

// Per-tick pipeline (docs/03), Phase 0 subset: departures, then arrivals. No purchases,
// mood drift, or beat eligibility yet — those land with the vertical slice (Phase 1).
export function runTick(state: SimState, _action: SimAction, rng: Rng): TickResult {
  const nextTick = state.tick + 1;
  const colonists: SimColonist[] = state.colonists.map((c) => ({ ...c }));

  const departureEntries: SimJournalEntry[] = [];
  for (const colonist of colonists) {
    if (colonist.present && colonist.departsAfterTick !== null && colonist.departsAfterTick < nextTick) {
      colonist.present = false;
      colonist.departsAfterTick = null;
      departureEntries.push({ type: 'colonist_departed', colonistId: colonist.id, name: colonist.name });
    }
  }

  const arrivalEntries: SimJournalEntry[] = [];
  for (const colonist of colonists) {
    if (colonist.present) continue;
    const arrivalRoll = rng.next('arrivals');
    if (arrivalRoll * 100 < colonist.sociability) {
      const stayRoll = rng.next('arrivals');
      const stay = 1 + Math.floor(stayRoll * 4); // 1-4 ticks (docs/03 assumption)
      colonist.present = true;
      colonist.departsAfterTick = nextTick + stay;
      arrivalEntries.push({ type: 'colonist_arrived', colonistId: colonist.id, name: colonist.name });
    }
  }

  // Recorded after this tick's draws, so a resumed RNG reproduces the same future sequence.
  const tickAdvancedEntry: SimJournalEntry = {
    type: 'tick_advanced',
    day: state.day,
    tick: nextTick,
    rngPositions: rng.positions(),
  };

  return {
    state: { day: state.day, tick: nextTick, colonists },
    entries: [tickAdvancedEntry, ...departureEntries, ...arrivalEntries],
  };
}

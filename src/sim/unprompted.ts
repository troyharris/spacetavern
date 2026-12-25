import { UNPROMPTED_ACTIONS_PER_EVENING } from './tuning.js';
import type { SimState } from './types.js';

/**
 * Counts one unprompted player action against tonight's soft cap (docs/08, Phase 3 Contract 10).
 * The counter always advances — a declined action still spends the keeper's attention, and a
 * withdrawn one is never refunded. `withinCap` is true for actions 1..UNPROMPTED_ACTIONS_PER_EVENING.
 * Pure: returns a new state.
 */
export function beginUnpromptedAction(state: SimState): { state: SimState; withinCap: boolean } {
  const count = state.tavern.unpromptedActionsToday + 1;
  return {
    state: { ...state, tavern: { ...state.tavern, unpromptedActionsToday: count } },
    withinCap: count <= UNPROMPTED_ACTIONS_PER_EVENING,
  };
}

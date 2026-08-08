import type { Rng } from './rng.js';
import type { SimAction, SimColonist, SimJournalEntry, SimState, TickResult } from './types.js';
import {
  ARRIVAL_MAX_P,
  ARRIVAL_MIN_P,
  ARRIVAL_MOOD_DIVISOR,
  EARLY_LEAVE_CHANCE_BROKE,
  EARLY_LEAVE_CHANCE_LOW_MOOD,
  LOW_MOOD_THRESHOLD,
  MAX_INTOXICATION,
  MOOD_ABSENT_DRIFT,
  MOOD_ALONE_PENALTY,
  MOOD_COMPANY_BONUS,
  MOOD_COMPANY_BONUS_THRESHOLD,
  MOOD_JITTER_RANGE,
  MOOD_MAX,
  MOOD_MIN,
  PURCHASE_BASE_P,
  PURCHASE_INTOX_TERM,
  PURCHASE_MAX_P,
  PURCHASE_MOOD_BONUS,
  PURCHASE_MOOD_DIVISOR,
  STAY_MAX_TICKS,
  STAY_MIN_TICKS,
} from './tuning.js';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// Per-tick pipeline (docs/03), slice scope: departures, arrivals, purchases (one drink type,
// fixed price, infinite stock), bounded mood drift. Beat eligibility (step 5) is orchestrator/
// narrator territory starting Chunk 5 — the sim exposes only presence/mood for the brief.
export function runTick(state: SimState, _action: SimAction, rng: Rng): TickResult {
  const nextTick = state.tick + 1;
  const colonists: SimColonist[] = state.colonists.map((c) => ({ ...c }));
  const tavern = { ...state.tavern };
  const drinkItem = state.menu[0];

  // 1. Departures — natural stay-duration expiry, then an early-leave roll for present
  // colonists who are broke or miserable (docs/03: "broke, upset, shift starting" may leave).
  const departureEntries: SimJournalEntry[] = [];
  const departedThisTick = new Set<number>();
  for (const colonist of colonists) {
    if (!colonist.present) continue;

    if (colonist.departsAfterTick !== null && colonist.departsAfterTick < nextTick) {
      colonist.present = false;
      colonist.departsAfterTick = null;
      departedThisTick.add(colonist.id);
      departureEntries.push({
        type: 'colonist_departed',
        colonistId: colonist.id,
        name: colonist.name,
      });
      continue;
    }

    const broke = drinkItem !== undefined && colonist.cash < drinkItem.price;
    const lowMood = colonist.mood < LOW_MOOD_THRESHOLD;
    if (broke || lowMood) {
      const leaveChance = broke ? EARLY_LEAVE_CHANCE_BROKE : EARLY_LEAVE_CHANCE_LOW_MOOD;
      const leaveRoll = rng.next('arrivals');
      if (leaveRoll < leaveChance) {
        colonist.present = false;
        colonist.departsAfterTick = null;
        departedThisTick.add(colonist.id);
        departureEntries.push({
          type: 'colonist_departed',
          colonistId: colonist.id,
          name: colonist.name,
        });
      }
    }
  }

  // 2. Arrivals — sociability weighted by mood (docs/03: "mood can drive drinking or isolation").
  const arrivalEntries: SimJournalEntry[] = [];
  for (const colonist of colonists) {
    if (colonist.present || departedThisTick.has(colonist.id)) continue;
    const p = clamp(
      (colonist.sociability / 100) * (1 + colonist.mood / ARRIVAL_MOOD_DIVISOR),
      ARRIVAL_MIN_P,
      ARRIVAL_MAX_P,
    );
    const arrivalRoll = rng.next('arrivals');
    if (arrivalRoll < p) {
      const stayRoll = rng.next('arrivals');
      const stay = STAY_MIN_TICKS + Math.floor(stayRoll * (STAY_MAX_TICKS - STAY_MIN_TICKS + 1));
      colonist.present = true;
      // `departsAfterTick` is the last tick they remain present. Inclusive arithmetic makes
      // a one-tick stay cover only this arrival tick and a four-tick stay cover exactly four.
      colonist.departsAfterTick = nextTick + stay - 1;
      arrivalEntries.push({
        type: 'colonist_arrived',
        colonistId: colonist.id,
        name: colonist.name,
      });
    }
  }

  // 3. Purchases — one drink type, fixed price, infinite stock at slice (docs/06 slice tier).
  const purchaseEntries: SimJournalEntry[] = [];
  if (drinkItem) {
    for (const colonist of colonists) {
      if (!colonist.present) continue;
      if (colonist.cash < drinkItem.price) continue;
      const p = clamp(
        PURCHASE_BASE_P +
          colonist.mood / PURCHASE_MOOD_DIVISOR +
          colonist.intoxication * PURCHASE_INTOX_TERM,
        0,
        PURCHASE_MAX_P,
      );
      const purchaseRoll = rng.next('purchases');
      if (purchaseRoll < p) {
        colonist.cash -= drinkItem.price;
        tavern.cash += drinkItem.price;
        tavern.revenueToday += drinkItem.price;
        tavern.drinksToday += 1;
        colonist.intoxication = Math.min(MAX_INTOXICATION, colonist.intoxication + 1);
        colonist.mood = clamp(colonist.mood + PURCHASE_MOOD_BONUS, MOOD_MIN, MOOD_MAX);
        purchaseEntries.push({
          type: 'drink_ordered',
          colonistId: colonist.id,
          name: colonist.name,
          item: drinkItem.key,
          price: drinkItem.price,
        });
      }
    }
  }

  // 4. State drift — bounded mood jitter; company warms, solitude cools; absence drifts to
  // neutral (docs/03 step 4). Presence is already final at this point in the pipeline.
  for (const colonist of colonists) {
    if (colonist.present) {
      const othersPresent = colonists.filter((c) => c.present && c.id !== colonist.id).length;
      const companyTerm =
        othersPresent >= MOOD_COMPANY_BONUS_THRESHOLD
          ? MOOD_COMPANY_BONUS
          : othersPresent === 0
            ? MOOD_ALONE_PENALTY
            : 0;
      const jitterRoll = rng.next('mood');
      const jitter = Math.floor(jitterRoll * (2 * MOOD_JITTER_RANGE + 1)) - MOOD_JITTER_RANGE;
      colonist.mood = clamp(colonist.mood + companyTerm + jitter, MOOD_MIN, MOOD_MAX);
    } else if (colonist.mood !== 0) {
      colonist.mood += colonist.mood > 0 ? -MOOD_ABSENT_DRIFT : MOOD_ABSENT_DRIFT;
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
    state: { ...state, tick: nextTick, phase: 'evening', colonists, tavern },
    entries: [tickAdvancedEntry, ...departureEntries, ...arrivalEntries, ...purchaseEntries],
  };
}

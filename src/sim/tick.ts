import type { Rng } from './rng.js';
import type {
  SimAction,
  SimColonist,
  SimJournalEntry,
  SimMenuItem,
  SimState,
  TickResult,
} from './types.js';
import {
  ARRIVAL_MAX_P,
  ARRIVAL_MIN_P,
  ARRIVAL_MOOD_DIVISOR,
  ARRIVAL_PRICE_BASE,
  ARRIVAL_PRICE_MAX,
  ARRIVAL_PRICE_MIN,
  ARRIVAL_PRICE_RATIO_TERM,
  ARRIVAL_REPUTATION_DIVISOR,
  ARRIVAL_REPUTATION_MAX,
  ARRIVAL_REPUTATION_MIN,
  ARRIVAL_UNAFFORDABLE_MULTIPLIER,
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
  MENU_BASE_WEIGHTS,
  JOB_ITEM_BONUS,
  MENU_JOB_WEIGHT_BONUS,
  PURCHASE_AFFORDABILITY_DIVISOR,
  PURCHASE_AFFORDABILITY_MAX,
  PURCHASE_AFFORDABILITY_MIN,
  PURCHASE_BASE_MAX_P,
  PURCHASE_BASE_P,
  PURCHASE_INTOX_TERM,
  PURCHASE_MAX_P,
  PURCHASE_MELANCHOLY_LOW_MOOD_TERM,
  PURCHASE_MIN_P,
  PURCHASE_MOOD_BONUS,
  PURCHASE_MOOD_DIVISOR,
  PURCHASE_PRICE_BASE,
  PURCHASE_PRICE_MAX,
  PURCHASE_PRICE_MIN,
  PURCHASE_PRICE_RATIO_TERM,
  PURCHASE_TRAIT_TERMS,
  REPUTATION_MAX,
  REPUTATION_MIN,
  STAY_MAX_TICKS,
  STAY_MIN_TICKS,
  TAVERN_SEATS,
} from './tuning.js';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function referenceRatio(item: SimMenuItem): number {
  // Released Phase 2 worlds always have a positive reference price. Treat a legacy/test-only zero
  // as reference-priced so old self-contained fixtures remain readable rather than dividing by 0.
  return item.referencePrice > 0 ? item.price / item.referencePrice : 1;
}

export function arrivalProbability(
  colonist: SimColonist,
  menu: readonly SimMenuItem[],
  reputation: number,
): number {
  const existingBase = clamp(
    (colonist.sociability / 100) * (1 + colonist.mood / ARRIVAL_MOOD_DIVISOR),
    ARRIVAL_MIN_P,
    ARRIVAL_MAX_P,
  );
  const menuRatio =
    menu.length === 0 ? 1 : menu.reduce((sum, item) => sum + referenceRatio(item), 0) / menu.length;
  const priceVisit = clamp(
    ARRIVAL_PRICE_BASE - ARRIVAL_PRICE_RATIO_TERM * menuRatio,
    ARRIVAL_PRICE_MIN,
    ARRIVAL_PRICE_MAX,
  );
  const reputationVisit = clamp(
    1 + reputation / ARRIVAL_REPUTATION_DIVISOR,
    ARRIVAL_REPUTATION_MIN,
    ARRIVAL_REPUTATION_MAX,
  );
  const canAffordAny = menu.some((item) => colonist.cash >= item.price);
  const cashVisit = canAffordAny ? 1 : ARRIVAL_UNAFFORDABLE_MULTIPLIER;
  return clamp(
    existingBase * priceVisit * reputationVisit * cashVisit,
    ARRIVAL_MIN_P,
    ARRIVAL_MAX_P,
  );
}

export function orderProbability(colonist: SimColonist, item: SimMenuItem): number {
  if (colonist.cash < item.price) return 0;
  const traitTerm = colonist.traits.reduce(
    (sum, trait) => sum + (PURCHASE_TRAIT_TERMS[trait] ?? 0),
    colonist.traits.includes('melancholy') && colonist.mood < 0
      ? PURCHASE_MELANCHOLY_LOW_MOOD_TERM
      : 0,
  );
  const baseThirst = clamp(
    PURCHASE_BASE_P +
      colonist.mood / PURCHASE_MOOD_DIVISOR +
      colonist.intoxication * PURCHASE_INTOX_TERM +
      traitTerm,
    PURCHASE_MIN_P,
    PURCHASE_BASE_MAX_P,
  );
  const priceResponse = clamp(
    PURCHASE_PRICE_BASE - PURCHASE_PRICE_RATIO_TERM * referenceRatio(item),
    PURCHASE_PRICE_MIN,
    PURCHASE_PRICE_MAX,
  );
  const affordability = clamp(
    colonist.cash / (PURCHASE_AFFORDABILITY_DIVISOR * item.price),
    PURCHASE_AFFORDABILITY_MIN,
    PURCHASE_AFFORDABILITY_MAX,
  );
  return clamp(baseThirst * priceResponse * affordability, 0, PURCHASE_MAX_P);
}

export function menuItemWeight(colonist: SimColonist, item: SimMenuItem): number {
  if (colonist.cash < item.price) return 0;
  let weight = MENU_BASE_WEIGHTS[item.displayOrder] ?? 0;
  const job = colonist.job.toLowerCase();
  if (JOB_ITEM_BONUS[job] === item.displayOrder) weight += MENU_JOB_WEIGHT_BONUS;
  return weight;
}

export function chooseMenuItem(
  colonist: SimColonist,
  menu: readonly SimMenuItem[],
  roll: number,
): SimMenuItem | undefined {
  const ordered = [...menu].sort(
    (a, b) => a.displayOrder - b.displayOrder || a.key.localeCompare(b.key),
  );
  const weighted = ordered.map((item) => ({ item, weight: menuItemWeight(colonist, item) }));
  const total = weighted.reduce((sum, candidate) => sum + candidate.weight, 0);
  if (total <= 0) return undefined;
  const target = clamp(roll, 0, 1 - Number.EPSILON) * total;
  let accumulated = 0;
  for (const candidate of weighted) {
    accumulated += candidate.weight;
    if (target < accumulated) return candidate.item;
  }
  return weighted.at(-1)?.item;
}

export function effectiveUnitCost(item: SimMenuItem, supplyCostIndex: number): number {
  return Math.max(1, Math.round(item.unitCost * supplyCostIndex));
}

// Per-tick pipeline (docs/03): departures, price-sensitive arrivals, finite-stock purchases,
// bounded mood drift. Beat eligibility remains orchestrator/narrator territory.
export function runTick(state: SimState, _action: SimAction, rng: Rng): TickResult {
  const nextTick = state.tick + 1;
  const colonists: SimColonist[] = state.colonists.map((c) => ({ ...c }));
  const tavern = { ...state.tavern };
  const menu = state.menu.map((item) => ({ ...item }));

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

    const broke = menu.length > 0 && !menu.some((item) => colonist.cash >= item.price);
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

  // 2. Arrivals — the Phase 1 sociability/mood base multiplied by the three legible economy paths.
  // Every draw (arrival roll, then stay roll on success) happens in colonist order regardless of
  // capacity, so RNG positions are unchanged. Would-be arrivals are then admitted up to the free
  // seats (docs/03, Phase 3 Contract 2): ranked by roll / p ascending, ties by colonist id.
  const arrivalEntries: SimJournalEntry[] = [];
  const turnedAwayEntries: SimJournalEntry[] = [];
  const wouldArrive: { colonist: SimColonist; score: number; stay: number }[] = [];
  for (const colonist of colonists) {
    if (colonist.present || departedThisTick.has(colonist.id)) continue;
    const p = arrivalProbability(colonist, menu, tavern.reputation);
    const arrivalRoll = rng.next('arrivals');
    if (arrivalRoll < p) {
      const stayRoll = rng.next('arrivals');
      const stay = STAY_MIN_TICKS + Math.floor(stayRoll * (STAY_MAX_TICKS - STAY_MIN_TICKS + 1));
      wouldArrive.push({ colonist, score: arrivalRoll / p, stay });
    }
  }
  const freeSeats = Math.max(0, TAVERN_SEATS - colonists.filter((c) => c.present).length);
  const admitted = new Set(
    [...wouldArrive]
      .sort((a, b) => a.score - b.score || a.colonist.id - b.colonist.id)
      .slice(0, freeSeats)
      .map((candidate) => candidate.colonist.id),
  );
  for (const { colonist, stay } of wouldArrive) {
    if (admitted.has(colonist.id)) {
      colonist.present = true;
      // `departsAfterTick` is the last tick they remain present. Inclusive arithmetic makes
      // a one-tick stay cover only this arrival tick and a four-tick stay cover exactly four.
      colonist.departsAfterTick = nextTick + stay - 1;
      arrivalEntries.push({
        type: 'colonist_arrived',
        colonistId: colonist.id,
        name: colonist.name,
      });
    } else {
      turnedAwayEntries.push({
        type: 'colonist_turned_away',
        colonistId: colonist.id,
        name: colonist.name,
      });
    }
  }

  // 3. Purchases — for each present colonist, the purchases stream always draws item choice
  // first and order attempt second. Even a single affordable line consumes the choice draw; no
  // affordable line consumes neither. This draw order is part of deterministic replay.
  const purchaseEntries: SimJournalEntry[] = [];
  for (const colonist of colonists) {
    if (!colonist.present) continue;
    if (!menu.some((item) => colonist.cash >= item.price)) continue;
    const item = chooseMenuItem(colonist, menu, rng.next('purchases'));
    if (!item) continue;
    if (rng.next('purchases') >= orderProbability(colonist, item)) continue;

    if (item.stock === 0) {
      tavern.reputation = clamp(tavern.reputation - 1, REPUTATION_MIN, REPUTATION_MAX);
      purchaseEntries.push({
        type: 'stock_out',
        colonistId: colonist.id,
        name: colonist.name,
        item: item.key,
        itemName: item.name,
      });
      continue;
    }

    const unitCost = effectiveUnitCost(item, state.economy.supplyCostIndex);
    if (item.stock !== null) item.stock -= 1;
    colonist.cash -= item.price;
    tavern.cash += item.price;
    tavern.revenueToday += item.price;
    tavern.drinksToday += 1;
    tavern.costOfGoodsToday += unitCost;
    colonist.intoxication = Math.min(MAX_INTOXICATION, colonist.intoxication + 1);
    colonist.mood = clamp(colonist.mood + PURCHASE_MOOD_BONUS, MOOD_MIN, MOOD_MAX);
    purchaseEntries.push({
      type: 'drink_ordered',
      colonistId: colonist.id,
      name: colonist.name,
      item: item.key,
      itemName: item.name,
      price: item.price,
      unitCost,
    });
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

  // 5. Presence log for the off-screen step (docs/03): final presence only, no RNG.
  for (const colonist of colonists) {
    if (colonist.present) colonist.presentTicksToday = [...colonist.presentTicksToday, nextTick];
  }

  // Recorded after this tick's draws, so a resumed RNG reproduces the same future sequence.
  const tickAdvancedEntry: SimJournalEntry = {
    type: 'tick_advanced',
    day: state.day,
    tick: nextTick,
    rngPositions: rng.positions(),
  };

  return {
    state: { ...state, tick: nextTick, phase: 'evening', colonists, tavern, menu },
    entries: [
      tickAdvancedEntry,
      ...departureEntries,
      ...arrivalEntries,
      ...turnedAwayEntries,
      ...purchaseEntries,
    ],
  };
}

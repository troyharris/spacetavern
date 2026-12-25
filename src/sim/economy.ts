import {
  INDEX_DECIMALS,
  PAYDAY_INTERVAL_DAYS,
  SHOVE_MAX_DECAY_DAYS,
  SHOVE_MAX_MAGNITUDE,
  SHOVE_MIN_DECAY_DAYS,
  SUPPLY_COST_INDEX_MAX,
  SUPPLY_COST_INDEX_MIN,
  WAGE_INDEX_MAX,
  WAGE_INDEX_MIN,
} from './tuning.js';
import type {
  EconomyIndex,
  SimColonist,
  SimEconomy,
  SimEconomyShove,
  SimJournalEntry,
  SimState,
  TickResult,
} from './types.js';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** True on Days 7, 14, 21, ... (docs/06). */
export function isPayday(day: number): boolean {
  return day > 0 && day % PAYDAY_INTERVAL_DAYS === 0;
}

/** The first payday on or after `day`. */
export function nextPaydayDay(day: number): number {
  return Math.ceil(Math.max(day, 1) / PAYDAY_INTERVAL_DAYS) * PAYDAY_INTERVAL_DAYS;
}

/** Whole-scrip wage for one payday: round(wageRate × interval × wageIndex). */
export function paydayAmount(wageRate: number, wageIndex: number): number {
  return Math.round(wageRate * PAYDAY_INTERVAL_DAYS * wageIndex);
}

/** Linear decay: full amount on startDay, zero once decayDays have elapsed. */
export function shoveContribution(shove: SimEconomyShove, day: number): number {
  return shove.amount * clamp(1 - (day - shove.startDay) / shove.decayDays, 0, 1);
}

export function effectiveIndex(
  index: EconomyIndex,
  shoves: readonly SimEconomyShove[],
  day: number,
): number {
  let sum = 0;
  for (const shove of shoves) {
    if (shove.index === index) sum += shoveContribution(shove, day);
  }
  const [min, max] =
    index === 'wage'
      ? [WAGE_INDEX_MIN, WAGE_INDEX_MAX]
      : [SUPPLY_COST_INDEX_MIN, SUPPLY_COST_INDEX_MAX];
  return Math.round(clamp(1 + sum, min, max) * INDEX_DECIMALS) / INDEX_DECIMALS;
}

/** Both effective indices for `day`, with expired shoves (zero contribution) removed. */
export function economyForDay(
  shoves: readonly SimEconomyShove[],
  day: number,
): { economy: Omit<SimEconomy, 'colonyEventHistory'>; expiredShoveIds: string[] } {
  const active = shoves.filter((s) => day - s.startDay < s.decayDays);
  const expiredShoveIds = shoves.filter((s) => day - s.startDay >= s.decayDays).map((s) => s.id);
  return {
    economy: {
      wageIndex: effectiveIndex('wage', active, day),
      supplyCostIndex: effectiveIndex('supply_cost', active, day),
      activeShoves: active.map((s) => ({ ...s })),
    },
    expiredShoveIds,
  };
}

export type ApplyShoveFailureReason =
  | 'invalid_id'
  | 'duplicate_id'
  | 'invalid_index'
  | 'invalid_amount'
  | 'invalid_decay_days'
  | 'invalid_start_day';

export type ApplyShoveResult =
  (TickResult & { ok: true }) | { ok: false; reason: ApplyShoveFailureReason };

/**
 * Harness-only seam (docs/06): no route, UI, beat seed, or AI permission calls this. A shove
 * must start on the current day; the named index is recomputed immediately for that day.
 */
export function applyEconomyShove(state: SimState, shove: SimEconomyShove): ApplyShoveResult {
  if (typeof shove.id !== 'string' || shove.id.length === 0) {
    return { ok: false, reason: 'invalid_id' };
  }
  if (state.economy.activeShoves.some((s) => s.id === shove.id)) {
    return { ok: false, reason: 'duplicate_id' };
  }
  if (shove.index !== 'wage' && shove.index !== 'supply_cost') {
    return { ok: false, reason: 'invalid_index' };
  }
  if (!Number.isFinite(shove.amount) || Math.abs(shove.amount) > SHOVE_MAX_MAGNITUDE) {
    return { ok: false, reason: 'invalid_amount' };
  }
  if (
    !Number.isInteger(shove.decayDays) ||
    shove.decayDays < SHOVE_MIN_DECAY_DAYS ||
    shove.decayDays > SHOVE_MAX_DECAY_DAYS
  ) {
    return { ok: false, reason: 'invalid_decay_days' };
  }
  if (shove.startDay !== state.day) return { ok: false, reason: 'invalid_start_day' };

  const shoves = [...state.economy.activeShoves.map((s) => ({ ...s })), { ...shove }];
  const current = economyForDay(shoves, state.day).economy;
  const economy: SimEconomy = {
    ...state.economy,
    activeShoves: shoves,
    wageIndex: shove.index === 'wage' ? current.wageIndex : state.economy.wageIndex,
    supplyCostIndex:
      shove.index === 'supply_cost' ? current.supplyCostIndex : state.economy.supplyCostIndex,
  };
  const entry: SimJournalEntry = {
    type: 'economy_shove_applied',
    id: shove.id,
    index: shove.index,
    amount: shove.amount,
    startDay: shove.startDay,
    decayDays: shove.decayDays,
  };
  return { ok: true, state: { ...state, economy }, entries: [entry] };
}

/** Pays every colonist with a wage rate; external company inflow, never touches tavern cash. */
export function payWages(
  colonists: readonly SimColonist[],
  wageIndex: number,
): { colonists: SimColonist[]; payments: { colonistId: number; amount: number }[]; total: number } {
  const payments: { colonistId: number; amount: number }[] = [];
  let total = 0;
  const paid = colonists.map((c) => {
    if (c.wageRate === undefined) return { ...c };
    const amount = paydayAmount(c.wageRate, wageIndex);
    payments.push({ colonistId: c.id, amount });
    total += amount;
    return { ...c, cash: c.cash + amount };
  });
  return { colonists: paid, payments, total };
}

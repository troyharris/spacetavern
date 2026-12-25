// Layer-3 economy harness (docs/13, docs/06). A network-free multi-day runner that drives the
// same pure sim reducers production uses (runTick, runEndOfDay, replaceManagementPlan,
// openManagedDay, applyEconomyShove) from the real authored content. No AI, no DB, no clock:
// beats and summaries consume none of the sim's RNG streams, so omitting them cannot change the
// economy. Lives outside src/sim/ because it reads src/content/ (sim imports nothing outward).
import {
  MENU_ITEMS,
  STARTING_TAVERN_CASH,
  STARTING_TAVERN_REPUTATION,
  DAILY_UPKEEP,
  GENERATED_CAST_DAILY_UPKEEP,
} from '../content/tuning.js';
import type { MenuItemTuning } from '../content/tuning.js';
import { CAST_ROSTER } from '../content/cast-roster.js';
import { STARTER_CAST } from '../content/starter-cast.js';
import type { ColonistSeed } from '../content/starter-cast.js';
import { TICKS_PER_EVENING } from '../shared/constants.js';
import { rollCastArchetypes } from '../sim/cast.js';
import { applyEconomyShove } from '../sim/economy.js';
import { runEndOfDay } from '../sim/endOfDay.js';
import { openManagedDay, replaceManagementPlan } from '../sim/management.js';
import { createRng } from '../sim/rng.js';
import { runTick } from '../sim/tick.js';
import {
  SUPPLY_COST_INDEX_MAX,
  SUPPLY_COST_INDEX_MIN,
  WAGE_INDEX_MAX,
  WAGE_INDEX_MIN,
} from '../sim/tuning.js';
import type {
  EconomyIndex,
  SimEconomyShove,
  SimJournalEntry,
  SimManagementPlanLine,
  SimMenuItem,
  SimState,
} from '../sim/types.js';

/** The tuning data a run is built from; the baseline is exactly what a new game uses. */
export interface EconomyTuning {
  startingCash: number;
  startingReputation: number;
  upkeep: number;
  menu: readonly MenuItemTuning[];
  cast: readonly ColonistSeed[];
  /**
   * Per-seed cast, used instead of `cast` when present. Rolled casts are a pure function of the
   * game seed (Phase 3 Contract 1), so a gate over rolled casts sees one cast per seed.
   */
  castFor?: (seed: number) => readonly ColonistSeed[];
}

export const BASELINE_TUNING: EconomyTuning = {
  startingCash: STARTING_TAVERN_CASH,
  startingReputation: STARTING_TAVERN_REPUTATION,
  upkeep: DAILY_UPKEEP,
  menu: MENU_ITEMS,
  cast: STARTER_CAST,
};

/**
 * The cast a new generated game starts from, minus the AI: archetypes from `rollCastArchetypes`
 * with placeholder names C01..C25 (the AI only adds names, backstories, and bio facts, none of
 * which the economy reads). Uses its own Rng, so the game's streams are untouched.
 */
export function rolledCast(seed: number): ColonistSeed[] {
  return rollCastArchetypes(createRng(seed), CAST_ROSTER).map((a) => ({
    id: a.id,
    name: `C${String(a.id).padStart(2, '0')}`,
    age: a.age,
    pronouns: a.pronouns,
    sociability: a.sociability,
    job: a.job,
    wageRate: a.wageRate,
    traits: a.traits as ColonistSeed['traits'],
    mood: a.mood,
    cash: a.cash,
    backstory: a.archetypeHint,
    bioFacts: [],
  }));
}

/** New-game tuning for the generated path: baseline economy, one rolled 25-colonist cast per seed. */
export const ROLLED_TUNING: EconomyTuning = {
  ...BASELINE_TUNING,
  upkeep: GENERATED_CAST_DAILY_UPKEEP,
  castFor: rolledCast,
};

export class HarnessInputError extends Error {
  constructor(message: string) {
    super(`harness input: ${message}`);
    this.name = 'HarnessInputError';
  }
}

export class InvariantViolation extends Error {
  constructor(context: string, message: string) {
    super(`invariant violated (${context}): ${message}`);
    this.name = 'InvariantViolation';
  }
}

/** Mirrors createNewGame: day 1, evening already open, starting stock on the shelf. */
export function initialState(tuning: EconomyTuning = BASELINE_TUNING, seed = 1): SimState {
  const cast = tuning.castFor ? tuning.castFor(seed) : tuning.cast;
  return {
    day: 1,
    tick: 0,
    phase: 'evening',
    colonists: cast.map((seed) => ({
      id: seed.id,
      name: seed.name,
      age: seed.age,
      pronouns: seed.pronouns,
      sociability: seed.sociability,
      present: false,
      departsAfterTick: null,
      job: seed.job,
      wageRate: seed.wageRate,
      traits: [...seed.traits],
      mood: seed.mood,
      cash: seed.cash,
      intoxication: 0,
      status: 'active' as const,
      presentTicksToday: [],
      bioFacts: [...seed.bioFacts],
    })),
    relationships: [],
    tavern: {
      cash: tuning.startingCash,
      reputation: tuning.startingReputation,
      revenueToday: 0,
      drinksToday: 0,
      openingCash: tuning.startingCash,
      costOfGoodsToday: 0,
      restockSpendToday: 0,
      otherIncomeToday: 0,
      otherExpenseToday: 0,
      upkeep: tuning.upkeep,
      insolvencySinceDay: null,
      unpromptedActionsToday: 0,
      beatBudgetToday: 3,
    },
    menu: tuning.menu.map((item) => ({
      key: item.key,
      name: item.name,
      displayOrder: item.displayOrder,
      unitCost: item.unitCost,
      referencePrice: item.referencePrice,
      price: item.startingPrice,
      stock: item.startingStock,
      pendingRestock: 0,
    })),
    economy: { wageIndex: 1, supplyCostIndex: 1, activeShoves: [], colonyEventHistory: [] },
  };
}

// ---- Policies ---------------------------------------------------------------------------

/** What a scripted keeper can see while planning a closed day: committed state only. */
export interface PlanningView {
  day: number;
  menu: readonly SimMenuItem[];
  cash: number;
}

export interface Policy {
  name: string;
  planDay(view: PlanningView): SimManagementPlanLine[];
}

/** The reference price the design pillars name; policies scale this, never the tuning under test. */
const REFERENCE_PRICE = new Map(BASELINE_TUNING.menu.map((m) => [m.key, m.referencePrice]));
const TARGET_STOCK = new Map(BASELINE_TUNING.menu.map((m) => [m.key, m.startingStock]));

export function scaledPrice(itemKey: string, multiplier: number): number {
  const reference = REFERENCE_PRICE.get(itemKey);
  if (reference === undefined) throw new HarnessInputError(`unknown menu item "${itemKey}"`);
  return Math.min(99, Math.max(1, Math.round(reference * multiplier)));
}

function restockToTarget(item: SimMenuItem): number {
  const target = TARGET_STOCK.get(item.key) ?? 0;
  return Math.min(99, Math.max(0, target - (item.stock ?? 0)));
}

/** Prices at `multiplier` × reference; optionally buys every line back up to its starting stock. */
export function pricingPolicy(
  name: string,
  multiplier: number,
  options: { restock: boolean },
): Policy {
  return {
    name,
    planDay: (view) =>
      view.menu.map((item) => ({
        itemKey: item.key,
        price: scaledPrice(item.key, multiplier),
        restockQuantity: options.restock ? restockToTarget(item) : 0,
      })),
  };
}

/** Visible mistake: 2.5× prices, no restocking, never corrects. */
export const deliberateFailurePolicy = pricingPolicy('deliberate-failure', 2.5, { restock: false });
/** Reference prices, restock to starting stock every closed day. */
export const competentPolicy = pricingPolicy('competent', 1, { restock: true });
/** Friendly pricing at 0.80× reference with target-stock restocking. */
export const generousPolicy = pricingPolicy('generous', 0.8, { restock: true });

/** An adverse economy shove scripted by day; applied through the pure harness-only seam. */
export interface ScheduledShove {
  id: string;
  index: EconomyIndex;
  amount: number;
  startDay: number;
  decayDays: number;
}

/** Simultaneous wage −0.30 (14 days) and supply-cost +0.30 (10 days) at each start day. */
export function adversePair(startDay: number): ScheduledShove[] {
  return [
    { id: `wage-${startDay}`, index: 'wage', amount: -0.3, startDay, decayDays: 14 },
    { id: `supply-${startDay}`, index: 'supply_cost', amount: 0.3, startDay, decayDays: 10 },
  ];
}

export const ADVERSE_SHOVES: readonly ScheduledShove[] = [...adversePair(15), ...adversePair(50)];
/** The day the last scheduled adverse shove (Day 50, 14 days) has fully expired. */
export const FINAL_SHOVE_EXPIRY_DAY = 64;

// ---- Invariants -------------------------------------------------------------------------

function sumColonistCash(state: SimState): number {
  return state.colonists.reduce((sum, c) => sum + c.cash, 0);
}

/** Cheap structural checks that must hold at every tick and day (docs/03 invariants). */
export function checkStateInvariants(state: SimState, context: string): void {
  const fail = (message: string): never => {
    throw new InvariantViolation(context, message);
  };
  for (const item of state.menu) {
    if (item.stock === null) fail(`${item.key} stock is null`);
    else if (!Number.isInteger(item.stock) || item.stock < 0)
      fail(`${item.key} stock ${item.stock}`);
    if (item.pendingRestock < 0) fail(`${item.key} pendingRestock ${item.pendingRestock}`);
  }
  for (const c of state.colonists) {
    if (!Number.isInteger(c.cash) || c.cash < 0) fail(`${c.name} cash ${c.cash}`);
    if (c.intoxication < 0 || c.intoxication > 5) fail(`${c.name} intoxication ${c.intoxication}`);
    if (c.mood < -100 || c.mood > 100) fail(`${c.name} mood ${c.mood}`);
  }
  const { wageIndex, supplyCostIndex } = state.economy;
  if (wageIndex < WAGE_INDEX_MIN || wageIndex > WAGE_INDEX_MAX) fail(`wageIndex ${wageIndex}`);
  if (supplyCostIndex < SUPPLY_COST_INDEX_MIN || supplyCostIndex > SUPPLY_COST_INDEX_MAX) {
    fail(`supplyCostIndex ${supplyCostIndex}`);
  }
  if (!Number.isInteger(state.tavern.cash)) fail(`tavern cash ${state.tavern.cash}`);
}

function checkTickInvariants(before: SimState, after: SimState, context: string): void {
  checkStateInvariants(after, context);
  // Within a tick money only moves between colonists and the till.
  const delta =
    after.tavern.cash + sumColonistCash(after) - (before.tavern.cash + sumColonistCash(before));
  if (delta !== 0)
    throw new InvariantViolation(context, `tick created or destroyed ${delta} scrip`);
  // Today's accounting identity: cash = opening + sales + other income - restock - other expense.
  const t = after.tavern;
  const expected =
    t.openingCash + t.revenueToday + t.otherIncomeToday - t.restockSpendToday - t.otherExpenseToday;
  if (t.cash !== expected) {
    throw new InvariantViolation(context, `till ${t.cash} != ledger-so-far ${expected}`);
  }
}

// ---- Runner -----------------------------------------------------------------------------

export interface DayRecord {
  day: number;
  closingCash: number;
  drinksSold: number;
  salesRevenue: number;
  restockSpend: number;
  stockOuts: number;
  arrivals: number;
  /** Would-be arrivals refused for lack of a seat (Contract 2). */
  turnedAway: number;
  paydayTotal: number;
  wageIndex: number;
  supplyCostIndex: number;
  /** Stock on the shelf at close, per menu line in display order. */
  closingStock: number[];
  insolvent: boolean;
}

export interface InsolvencyInterval {
  startDay: number;
  /** Day of the nonnegative close that cleared it; null if still open at the end of the run. */
  clearedDay: number | null;
}

export interface GameReport {
  seed: number;
  policy: string;
  daysPlayed: number;
  outcome: 'survived' | 'bankrupt';
  finishedDay: number | null;
  /** Days that carried an insolvency_started or insolvency_warning entry. */
  warningDays: number[];
  insolvencies: InsolvencyInterval[];
  days: DayRecord[];
  finalCash: number;
  minStock: number;
}

export interface RunOptions {
  seed: number;
  policy: Policy;
  /** Play Day 1 through the close of Day `days`. */
  days: number;
  tuning?: EconomyTuning;
  shoves?: readonly ScheduledShove[];
}

function validateOptions(options: RunOptions): void {
  if (!Number.isInteger(options.seed) || options.seed < 1) {
    throw new HarnessInputError(`seed must be a positive integer, got ${options.seed}`);
  }
  if (!Number.isInteger(options.days) || options.days < 1) {
    throw new HarnessInputError(`days must be a positive integer, got ${options.days}`);
  }
  const ids = new Set<string>();
  for (const shove of options.shoves ?? []) {
    if (ids.has(shove.id)) throw new HarnessInputError(`duplicate shove id "${shove.id}"`);
    ids.add(shove.id);
    if (!Number.isInteger(shove.startDay) || shove.startDay < 1) {
      throw new HarnessInputError(`shove "${shove.id}" startDay ${shove.startDay}`);
    }
  }
}

function applyShovesFor(
  state: SimState,
  day: number,
  shoves: readonly ScheduledShove[],
  ctx: string,
) {
  let next = state;
  for (const shove of shoves) {
    if (shove.startDay !== day) continue;
    const simShove: SimEconomyShove = { ...shove };
    const result = applyEconomyShove(next, simShove);
    if (!result.ok)
      throw new HarnessInputError(`${ctx}: shove "${shove.id}" rejected: ${result.reason}`);
    next = result.state;
  }
  return next;
}

/** Plays one seeded game with a scripted policy, checking invariants after every tick and close. */
export function runGame(options: RunOptions): GameReport {
  validateOptions(options);
  const { seed, policy, days } = options;
  const shoves = options.shoves ?? [];
  const rng = createRng(seed);
  let state = initialState(options.tuning, seed);
  const records: DayRecord[] = [];
  const warningDays: number[] = [];
  const insolvencies: InsolvencyInterval[] = [];
  let finishedDay: number | null = null;
  let minStock = Math.min(...state.menu.map((m) => m.stock ?? 0));

  state = applyShovesFor(state, 1, shoves, `seed ${seed} day 1`);

  for (let day = 1; day <= days; day++) {
    const ctx = `seed ${seed} policy ${policy.name} day ${day}`;
    if (state.day !== day) throw new InvariantViolation(ctx, `state is on day ${state.day}`);

    if (day > 1) {
      state = applyShovesFor(state, day, shoves, ctx);
      const plan = policy.planDay({ day, menu: state.menu, cash: state.tavern.cash });
      const planned = replaceManagementPlan(state, plan);
      if (!planned.ok)
        throw new HarnessInputError(`${ctx}: policy plan rejected: ${planned.reason}`);
      const opened = openManagedDay(planned.state);
      if (!opened.ok) throw new InvariantViolation(ctx, `openManagedDay: ${opened.reason}`);
      state = opened.state;
      checkStateInvariants(state, `${ctx} opened`);
      minStock = Math.min(minStock, ...state.menu.map((m) => m.stock ?? 0));
    }

    let stockOuts = 0;
    let arrivals = 0;
    let turnedAway = 0;
    for (let t = 0; t < TICKS_PER_EVENING; t++) {
      const result = runTick(state, { type: 'advance' }, rng);
      checkTickInvariants(state, result.state, `${ctx} tick ${t + 1}`);
      for (const entry of result.entries) {
        if (entry.type === 'stock_out') stockOuts++;
        if (entry.type === 'colonist_arrived') arrivals++;
        if (entry.type === 'colonist_turned_away') turnedAway++;
      }
      state = result.state;
    }
    minStock = Math.min(minStock, ...state.menu.map((m) => m.stock ?? 0));
    const closingStock = state.menu.map((m) => m.stock ?? 0);

    const before = state;
    const closed = runEndOfDay(state, rng);
    checkStateInvariants(closed.state, `${ctx} closed`);
    const ledger = closed.ledger;
    const identity =
      ledger.openingCash +
      ledger.salesRevenue +
      ledger.otherIncome -
      ledger.restockSpend -
      ledger.upkeep -
      ledger.otherExpense;
    if (identity !== ledger.closingCash) {
      throw new InvariantViolation(
        ctx,
        `ledger identity ${identity} != closing ${ledger.closingCash}`,
      );
    }
    if (closed.state.tavern.cash !== ledger.closingCash) {
      throw new InvariantViolation(ctx, `till ${closed.state.tavern.cash} != ledger closing`);
    }
    const colonistDelta = sumColonistCash(closed.state) - sumColonistCash(before);
    if (colonistDelta !== ledger.paydayTotal) {
      throw new InvariantViolation(
        ctx,
        `colonist cash moved ${colonistDelta}, payday ${ledger.paydayTotal}`,
      );
    }

    recordSolvency(closed.entries, warningDays, insolvencies);
    records.push({
      day,
      closingCash: ledger.closingCash,
      drinksSold: ledger.drinksSold,
      salesRevenue: ledger.salesRevenue,
      restockSpend: ledger.restockSpend,
      stockOuts,
      arrivals,
      turnedAway,
      paydayTotal: ledger.paydayTotal,
      wageIndex: ledger.wageIndex,
      supplyCostIndex: ledger.supplyCostIndex,
      closingStock,
      insolvent: closed.state.tavern.insolvencySinceDay !== null,
    });
    state = closed.state;
    if (closed.ending) {
      finishedDay = closed.ending.day;
      break;
    }
  }

  return {
    seed,
    policy: policy.name,
    daysPlayed: records.length,
    outcome: finishedDay === null ? 'survived' : 'bankrupt',
    finishedDay,
    warningDays,
    insolvencies,
    days: records,
    finalCash: records.at(-1)?.closingCash ?? state.tavern.cash,
    minStock,
  };
}

function recordSolvency(
  entries: readonly SimJournalEntry[],
  warningDays: number[],
  insolvencies: InsolvencyInterval[],
): void {
  for (const entry of entries) {
    if (entry.type === 'insolvency_started') {
      warningDays.push(entry.day);
      insolvencies.push({ startDay: entry.day, clearedDay: null });
    } else if (entry.type === 'insolvency_warning') {
      warningDays.push(entry.day);
    } else if (entry.type === 'solvency_restored') {
      const open = insolvencies.at(-1);
      if (open && open.clearedDay === null) open.clearedDay = entry.day;
    }
  }
}

// ---- Price-response sample --------------------------------------------------------------

export interface BandTotals {
  multiplier: number;
  /** Admitted arrivals. */
  arrivals: number;
  /** Arrival attempts: admitted plus turned away. Capacity truncates `arrivals`, never this. */
  attempts: number;
  orders: number;
}

/**
 * Identical starting states, differing only in posted prices, over one evening per seed. Shelves
 * are overfilled so supply never masks demand; `orders` counts filled drink orders.
 */
export function priceResponseSample(
  multipliers: readonly number[],
  seeds: readonly number[],
  tuning: EconomyTuning = BASELINE_TUNING,
): BandTotals[] {
  return multipliers.map((multiplier) => {
    let arrivals = 0;
    let attempts = 0;
    let orders = 0;
    for (const seed of seeds) {
      const base = initialState(tuning, seed);
      let state: SimState = {
        ...base,
        menu: base.menu.map((item) => ({
          ...item,
          price: scaledPrice(item.key, multiplier),
          stock: 999,
        })),
      };
      const rng = createRng(seed);
      for (let t = 0; t < TICKS_PER_EVENING; t++) {
        const result = runTick(state, { type: 'advance' }, rng);
        for (const entry of result.entries) {
          if (entry.type === 'colonist_arrived') {
            arrivals++;
            attempts++;
          }
          if (entry.type === 'colonist_turned_away') attempts++;
          if (entry.type === 'drink_ordered') orders++;
        }
        state = result.state;
      }
    }
    return { multiplier, arrivals, attempts, orders };
  });
}

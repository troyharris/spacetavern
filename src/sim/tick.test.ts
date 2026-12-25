import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runEndOfDay } from './endOfDay.js';
import { createRng } from './rng.js';
import {
  arrivalProbability,
  chooseMenuItem,
  menuItemWeight,
  orderProbability,
  runTick,
} from './tick.js';
import type { SimColonist, SimJournalEntry, SimMenuItem, SimState } from './types.js';
import type { Rng } from './rng.js';

// Self-contained fixture cast (sim/ may not import src/content/ — see docs/11 module
// boundaries). Mirrors src/content/starter-cast.ts in shape and values by convention only.
const GOLDEN_SEED = 1;
const EVENING_TICKS = 8;

function finiteMenu(): SimMenuItem[] {
  return [
    {
      key: 'swill',
      name: 'cheap swill',
      displayOrder: 0,
      unitCost: 2,
      referencePrice: 4,
      price: 4,
      stock: 24,
      pendingRestock: 0,
    },
    {
      key: 'lager',
      name: 'standard lager',
      displayOrder: 1,
      unitCost: 3,
      referencePrice: 6,
      price: 6,
      stock: 16,
      pendingRestock: 0,
    },
    {
      key: 'imported_spirit',
      name: 'imported spirit',
      displayOrder: 2,
      unitCost: 6,
      referencePrice: 10,
      price: 10,
      stock: 8,
      pendingRestock: 0,
    },
  ];
}

function freshCast(): SimColonist[] {
  return [
    {
      id: 1,
      name: 'Okafor',
      sociability: 90,
      present: false,
      departsAfterTick: null,
      job: 'hauler',
      traits: ['gregarious', 'generous'],
      mood: 20,
      cash: 45,
      intoxication: 0,
      status: 'active' as const,
      presentTicksToday: [],
      bioFacts: [],
    },
    {
      id: 2,
      name: 'Dmitri',
      sociability: 70,
      present: false,
      departsAfterTick: null,
      job: 'welder',
      traits: ['hot_headed', 'private'],
      mood: -10,
      cash: 30,
      intoxication: 0,
      status: 'active' as const,
      presentTicksToday: [],
      bioFacts: [],
    },
    {
      id: 3,
      name: 'Reyes',
      sociability: 55,
      present: false,
      departsAfterTick: null,
      job: 'med-tech',
      traits: ['stoic', 'dry_witted'],
      mood: 5,
      cash: 50,
      intoxication: 0,
      status: 'active' as const,
      presentTicksToday: [],
      bioFacts: [],
    },
    {
      id: 4,
      name: 'Chen',
      sociability: 40,
      present: false,
      departsAfterTick: null,
      job: 'admin',
      traits: ['suspicious', 'private'],
      mood: -5,
      cash: 60,
      intoxication: 0,
      status: 'active' as const,
      presentTicksToday: [],
      bioFacts: [],
    },
    {
      id: 5,
      name: 'Ilsa',
      sociability: 25,
      present: false,
      departsAfterTick: null,
      job: 'botanist',
      traits: ['homesick', 'melancholy'],
      mood: -20,
      cash: 25,
      intoxication: 0,
      status: 'active' as const,
      presentTicksToday: [],
      bioFacts: [],
    },
  ];
}

function freshState(): SimState {
  return {
    day: 1,
    tick: 0,
    phase: 'evening',
    colonists: freshCast(),
    relationships: [],
    tavern: {
      beatBudgetToday: 3,
      cash: 200,
      reputation: 0,
      revenueToday: 0,
      drinksToday: 0,
      openingCash: 200,
      costOfGoodsToday: 0,
      restockSpendToday: 0,
      otherIncomeToday: 0,
      otherExpenseToday: 0,
      upkeep: 18,
      insolvencySinceDay: null,
      unpromptedActionsToday: 0,
    },
    menu: finiteMenu(),
    economy: { colonyEventHistory: [], wageIndex: 1, supplyCostIndex: 1, activeShoves: [] },
  };
}

function playEvening(seed: number, ticks = EVENING_TICKS): SimJournalEntry[] {
  const rng = createRng(seed);
  let state = freshState();
  const entries: SimJournalEntry[] = [];
  for (let i = 0; i < ticks; i++) {
    const result = runTick(state, { type: 'advance' }, rng);
    state = result.state;
    entries.push(...result.entries);
  }
  const endOfDay = runEndOfDay(state, rng);
  entries.push(...endOfDay.entries);
  return entries;
}

const goldenPath = fileURLToPath(
  new URL(`./golden/evening-seed-${GOLDEN_SEED}.json`, import.meta.url),
);

describe('runTick — golden evening', () => {
  it(`matches the blessed golden journal for seed ${GOLDEN_SEED} (full evening + end-of-day)`, () => {
    const entries = playEvening(GOLDEN_SEED);

    if (process.env['UPDATE_GOLDEN']) {
      writeFileSync(goldenPath, JSON.stringify(entries, null, 2) + '\n');
      throw new Error(
        'Golden journal re-blessed — review the diff before committing, then rerun tests.',
      );
    }

    const golden = JSON.parse(readFileSync(goldenPath, 'utf-8'));
    expect(entries).toEqual(golden);
  });

  it('logs each tick for exactly the colonists present after it, without extra RNG draws', () => {
    const rng = createRng(GOLDEN_SEED);
    let state = freshState();
    const expected = new Map<number, number[]>();
    for (let i = 0; i < 6; i++) {
      state = runTick(state, { type: 'advance' }, rng).state;
      for (const c of state.colonists) {
        if (c.present) expected.set(c.id, [...(expected.get(c.id) ?? []), state.tick]);
      }
    }
    for (const c of state.colonists) expect(c.presentTicksToday).toEqual(expected.get(c.id) ?? []);
    expect(Object.keys(rng.positions()).sort()).toEqual(['arrivals', 'mood', 'purchases']);
  });

  it('produces at least one arrival on tick 1 (the roadmap walking-skeleton thread)', () => {
    const rng = createRng(GOLDEN_SEED);
    const result = runTick(freshState(), { type: 'advance' }, rng);
    const arrivals = result.entries.filter((e) => e.type === 'colonist_arrived');
    expect(arrivals.length).toBeGreaterThanOrEqual(1);
  });
});

describe('runTick — determinism', () => {
  it('same seed + same actions produce identical journals across two full runs', () => {
    const first = playEvening(GOLDEN_SEED);
    const second = playEvening(GOLDEN_SEED);
    expect(first).toEqual(second);
  });

  it('does not mutate the input state', () => {
    const state = freshState();
    const snapshot = JSON.parse(JSON.stringify(state));
    const rng = createRng(GOLDEN_SEED);
    runTick(state, { type: 'advance' }, rng);
    expect(state).toEqual(snapshot);
  });
});

describe('runTick — edge cases', () => {
  function arrivalRng(stayRoll: number): Rng {
    let arrivalDraw = 0;
    return {
      next(stream) {
        if (stream === 'arrivals') {
          arrivalDraw++;
          if (arrivalDraw === 1) return 0;
          if (arrivalDraw === 2) return stayRoll;
          return 1;
        }
        return 1;
      },
      positions: () => ({ arrivals: arrivalDraw }),
    };
  }

  function singleColonistState(): SimState {
    return {
      ...freshState(),
      colonists: [
        {
          id: 1,
          name: 'Visitor',
          sociability: 100,
          present: false,
          departsAfterTick: null,
          job: '',
          traits: [],
          mood: 0,
          cash: 100,
          intoxication: 0,
          status: 'active' as const,
          presentTicksToday: [],
          bioFacts: [],
        },
      ],
    };
  }

  it('a minimum one-tick stay is present only for its arrival tick', () => {
    const rng = arrivalRng(0);
    const arrived = runTick(singleColonistState(), { type: 'advance' }, rng);
    expect(arrived.state.colonists[0]?.departsAfterTick).toBe(1);

    const departed = runTick(arrived.state, { type: 'advance' }, rng);
    expect(departed.entries).toContainEqual({
      type: 'colonist_departed',
      colonistId: 1,
      name: 'Visitor',
    });
    expect(departed.state.colonists[0]?.present).toBe(false);
  });

  it('a maximum four-tick stay remains through four ticks and leaves before the fifth', () => {
    const rng = arrivalRng(0.999999);
    let result = runTick(singleColonistState(), { type: 'advance' }, rng);
    expect(result.state.colonists[0]?.departsAfterTick).toBe(4);
    for (let tick = 2; tick <= 4; tick++) {
      result = runTick(result.state, { type: 'advance' }, rng);
      expect(result.state.colonists[0]?.present, `tick ${tick}`).toBe(true);
      expect(result.entries.some((entry) => entry.type === 'colonist_departed')).toBe(false);
    }
    result = runTick(result.state, { type: 'advance' }, rng);
    expect(result.entries).toContainEqual({
      type: 'colonist_departed',
      colonistId: 1,
      name: 'Visitor',
    });
    expect(result.state.colonists[0]?.present).toBe(false);
  });

  it('emits no arrivals when everyone is already present', () => {
    const state: SimState = {
      ...freshState(),
      colonists: freshCast().map((c) => ({ ...c, present: true, departsAfterTick: 99 })),
    };
    const rng = createRng(GOLDEN_SEED);
    const result = runTick(state, { type: 'advance' }, rng);
    expect(result.entries.some((e) => e.type === 'colonist_arrived')).toBe(false);
  });

  it('a colonist departs exactly when departsAfterTick < the new tick', () => {
    const state: SimState = {
      ...freshState(),
      tick: 1,
      colonists: [
        {
          id: 1,
          name: 'Stays',
          sociability: 0,
          present: true,
          departsAfterTick: 2,
          job: '',
          traits: [],
          mood: 0,
          cash: 100,
          intoxication: 0,
          status: 'active' as const,
          presentTicksToday: [],
          bioFacts: [],
        },
        {
          id: 2,
          name: 'Leaves',
          sociability: 0,
          present: true,
          departsAfterTick: 1,
          job: '',
          traits: [],
          mood: 0,
          cash: 100,
          intoxication: 0,
          status: 'active' as const,
          presentTicksToday: [],
          bioFacts: [],
        },
      ],
    };
    const rng = createRng(GOLDEN_SEED);
    const result = runTick(state, { type: 'advance' }, rng); // tick -> 2

    const departed = result.entries.filter((e) => e.type === 'colonist_departed');
    expect(departed).toEqual([{ type: 'colonist_departed', colonistId: 2, name: 'Leaves' }]);

    const stays = result.state.colonists.find((c) => c.id === 1);
    const leaves = result.state.colonists.find((c) => c.id === 2);
    expect(stays?.present).toBe(true);
    expect(leaves?.present).toBe(false);
    expect(leaves?.departsAfterTick).toBeNull();
  });

  it('does not let a departing colonist re-enter during the same tick', () => {
    const state: SimState = {
      ...singleColonistState(),
      tick: 1,
      colonists: [
        {
          ...singleColonistState().colonists[0]!,
          present: true,
          departsAfterTick: 1,
        },
      ],
    };
    let arrivalDraws = 0;
    const rng: Rng = {
      next: (stream) => {
        if (stream === 'arrivals') arrivalDraws++;
        return 0;
      },
      positions: () => ({ arrivals: arrivalDraws }),
    };

    const result = runTick(state, { type: 'advance' }, rng);

    expect(result.entries).toContainEqual({
      type: 'colonist_departed',
      colonistId: 1,
      name: 'Visitor',
    });
    expect(result.entries.some((entry) => entry.type === 'colonist_arrived')).toBe(false);
    expect(result.state.colonists[0]?.present).toBe(false);
    expect(arrivalDraws).toBe(0);
  });

  it('a broke present colonist never orders a drink', () => {
    const state: SimState = {
      ...freshState(),
      tick: 1,
      colonists: [
        {
          id: 1,
          name: 'Broke',
          sociability: 0,
          present: true,
          departsAfterTick: 8,
          job: '',
          traits: [],
          mood: 50,
          cash: 0,
          intoxication: 0,
          status: 'active' as const,
          presentTicksToday: [],
          bioFacts: [],
        },
      ],
    };
    const rng = createRng(GOLDEN_SEED);
    const result = runTick(state, { type: 'advance' }, rng);
    expect(result.entries.some((e) => e.type === 'drink_ordered')).toBe(false);
    expect(result.state.colonists[0]?.cash).toBe(0);
  });
});

describe('Phase 2 demand formulas and choice', () => {
  const colonist: SimColonist = {
    id: 1,
    name: 'Visitor',
    sociability: 80,
    present: true,
    departsAfterTick: 8,
    job: 'hauler',
    traits: ['gregarious'],
    mood: 0,
    cash: 40,
    intoxication: 0,
    status: 'active' as const,
    presentTicksToday: [],
    bioFacts: [],
  };

  it('matches the accepted arrival formula and its affordability floor', () => {
    expect(arrivalProbability(colonist, finiteMenu(), 0)).toBeCloseTo(0.8);
    expect(arrivalProbability({ ...colonist, cash: 0 }, finiteMenu(), 0)).toBeCloseTo(0.28);
    expect(arrivalProbability({ ...colonist, sociability: 0 }, finiteMenu(), -100)).toBe(0.02);
  });

  it('matches order formula table and boundary cases', () => {
    const swill = finiteMenu()[0]!;
    expect(orderProbability(colonist, swill)).toBeCloseTo(0.42);
    expect(orderProbability({ ...colonist, cash: 3 }, swill)).toBe(0);
    expect(
      orderProbability(
        { ...colonist, mood: 100, intoxication: 5, traits: ['gregarious', 'generous'] },
        { ...swill, price: 1 },
      ),
    ).toBe(0.9);
    expect(
      orderProbability(
        { ...colonist, mood: -100, traits: ['private', 'stoic', 'melancholy'], cash: 100 },
        { ...swill, price: 99 },
      ),
    ).toBeCloseTo(0.000455, 5); // gouging floor PURCHASE_PRICE_MIN 0.02 (was 0.15; docs/06 2026-12-08)
  });

  it('applies display-order base weights, job modifiers, and cash eligibility', () => {
    const menu = finiteMenu();
    expect(menu.map((item) => menuItemWeight(colonist, item))).toEqual([5, 2, 1]);
    expect(menu.map((item) => menuItemWeight({ ...colonist, job: 'admin' }, item))).toEqual([
      3, 2, 3,
    ]);
    expect(menu.map((item) => menuItemWeight({ ...colonist, job: 'botanist' }, item))).toEqual([
      3, 4, 1,
    ]);
    expect(
      menu.map((item) => menuItemWeight({ ...colonist, cash: 5, job: 'admin' }, item)),
    ).toEqual([3, 0, 0]);
    expect(chooseMenuItem(colonist, menu, 0)?.key).toBe('swill');
    expect(chooseMenuItem(colonist, menu, 0.7)?.key).toBe('lager');
    expect(chooseMenuItem(colonist, menu, 0.99)?.key).toBe('imported_spirit');
  });

  it('produces fewer arrivals and orders at higher price bands over fixed seeds', () => {
    function activity(multiplier: number): { arrivals: number; orders: number } {
      let arrivals = 0;
      let orders = 0;
      for (let seed = 1; seed <= 2_000; seed++) {
        const state = {
          ...freshState(),
          colonists: [{ ...colonist, present: false, departsAfterTick: null, cash: 100 }],
          menu: finiteMenu().map((item) => ({
            ...item,
            price: Math.round(item.referencePrice * multiplier),
            stock: 10_000,
          })),
        };
        const result = runTick(state, { type: 'advance' }, createRng(seed));
        if (result.entries.some((entry) => entry.type === 'colonist_arrived')) arrivals++;
        if (result.entries.some((entry) => entry.type === 'drink_ordered')) orders++;
      }
      return { arrivals, orders };
    }

    const cheap = activity(0.75);
    const reference = activity(1);
    const expensive = activity(1.5);
    expect(cheap.arrivals).toBeGreaterThan(reference.arrivals);
    expect(reference.arrivals).toBeGreaterThan(expensive.arrivals);
    expect(cheap.orders).toBeGreaterThan(reference.orders);
    expect(reference.orders).toBeGreaterThan(expensive.orders);
  });
});

describe('Phase 2 finite stock and accounting', () => {
  function purchaseRng(choiceRoll = 0, orderRoll = 0): Rng {
    let purchases = 0;
    return {
      next(stream) {
        if (stream === 'purchases') {
          purchases++;
          return purchases % 2 === 1 ? choiceRoll : orderRoll;
        }
        if (stream === 'mood') return 0.5;
        return 1;
      },
      positions: () => ({ purchases }),
    };
  }

  function buyerState(stock: number): SimState {
    return {
      ...freshState(),
      colonists: [
        {
          id: 1,
          name: 'Buyer',
          sociability: 50,
          present: true,
          departsAfterTick: 8,
          job: 'hauler',
          traits: ['gregarious'],
          mood: 0,
          cash: 20,
          intoxication: 0,
          status: 'active' as const,
          presentTicksToday: [],
          bioFacts: [],
        },
      ],
      menu: finiteMenu().map((item, index) => ({ ...item, stock: index === 0 ? stock : 0 })),
    };
  }

  it('transfers the posted price, consumes one stock, and records replacement COGS', () => {
    const state = buyerState(2);
    const beforeTotal = state.tavern.cash + state.colonists[0]!.cash;
    const result = runTick(state, { type: 'advance' }, purchaseRng());
    expect(result.state.menu[0]?.stock).toBe(1);
    expect(result.state.colonists[0]?.cash).toBe(16);
    expect(result.state.tavern.cash).toBe(204);
    expect(result.state.tavern.revenueToday).toBe(4);
    expect(result.state.tavern.drinksToday).toBe(1);
    expect(result.state.tavern.costOfGoodsToday).toBe(2);
    expect(result.state.tavern.cash + result.state.colonists[0]!.cash).toBe(beforeTotal);
    expect(result.entries).toContainEqual({
      type: 'drink_ordered',
      colonistId: 1,
      name: 'Buyer',
      item: 'swill',
      itemName: 'cheap swill',
      price: 4,
      unitCost: 2,
    });
    expect(result.entries.find((entry) => entry.type === 'tick_advanced')).toEqual(
      expect.objectContaining({ rngPositions: expect.objectContaining({ purchases: 2 }) }),
    );
  });

  it('makes a failed empty-stock attempt visible without cash, intoxication, or COGS changes', () => {
    const state = buyerState(0);
    const result = runTick(state, { type: 'advance' }, purchaseRng());
    expect(result.state.menu[0]?.stock).toBe(0);
    expect(result.state.colonists[0]?.cash).toBe(20);
    expect(result.state.colonists[0]?.intoxication).toBe(0);
    expect(result.state.tavern).toEqual(
      expect.objectContaining({
        cash: 200,
        reputation: -1,
        revenueToday: 0,
        drinksToday: 0,
        costOfGoodsToday: 0,
      }),
    );
    expect(result.entries).toContainEqual({
      type: 'stock_out',
      colonistId: 1,
      name: 'Buyer',
      item: 'swill',
      itemName: 'cheap swill',
    });
  });

  it('never drives stock negative across repeated failed attempts', () => {
    let state = buyerState(0);
    for (let tick = 0; tick < 5; tick++) {
      state = runTick(state, { type: 'advance' }, purchaseRng()).state;
      expect(state.menu.every((item) => item.stock === null || item.stock >= 0)).toBe(true);
    }
  });
});

describe('runTick — tavern capacity (Phase 3 Contract 2)', () => {
  function crowd(count: number, presentIds: number[] = []): SimState {
    const base = freshState();
    return {
      ...base,
      colonists: Array.from({ length: count }, (_, index): SimColonist => {
        const id = index + 1;
        const present = presentIds.includes(id);
        return {
          id,
          name: `C${id}`,
          sociability: 100,
          present,
          departsAfterTick: present ? 8 : null,
          job: 'hauler',
          traits: [],
          mood: 0,
          cash: 100, // not broke, so no early-leave roll disturbs the scripted arrivals draws
          intoxication: 0,
          status: 'active' as const,
          presentTicksToday: [],
          bioFacts: [],
        };
      }),
    };
  }

  // Arrival rolls are scripted per colonist (in colonist order); every other draw is 0.5.
  function scriptedRng(arrivalRolls: number[]): Rng {
    let n = 0;
    const positions: Record<string, number> = {};
    return {
      next(stream: string) {
        positions[stream] = (positions[stream] ?? 0) + 1;
        if (stream !== 'arrivals') return 0.5;
        const value = positions.arrivals! % 2 === 1 ? arrivalRolls[n++]! : 0.5;
        return value;
      },
      positions: () => ({ ...positions }),
    };
  }

  it('admits the lowest roll/p candidates and turns the rest away', () => {
    const state = crowd(14);
    // Colonist i rolls (15 - i) / 100, so id 14 has the lowest score and ids 1 and 2 the highest.
    const rolls = state.colonists.map((c) => (15 - c.id) / 100);
    const p = arrivalProbability(state.colonists[0]!, state.menu, 0);
    expect(p).toBeGreaterThan(0.14);
    const result = runTick(state, { type: 'advance' }, scriptedRng(rolls));
    const arrived = result.entries
      .filter((e) => e.type === 'colonist_arrived')
      .map((e) => (e as { colonistId: number }).colonistId);
    const turnedAway = result.entries.filter((e) => e.type === 'colonist_turned_away');
    expect(arrived).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(turnedAway).toEqual([
      { type: 'colonist_turned_away', colonistId: 1, name: 'C1' },
      { type: 'colonist_turned_away', colonistId: 2, name: 'C2' },
    ]);
    expect(result.state.colonists.filter((c) => c.present)).toHaveLength(12);
    expect(result.state.colonists[0]!.present).toBe(false);
  });

  it('counts already-seated colonists against the free seats', () => {
    const state = crowd(14, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const result = runTick(state, { type: 'advance' }, scriptedRng([0.01, 0.02, 0.03, 0.04]));
    expect(result.entries.filter((e) => e.type === 'colonist_arrived')).toHaveLength(2);
    expect(result.entries.filter((e) => e.type === 'colonist_turned_away')).toHaveLength(2);
    expect(result.state.colonists.filter((c) => c.present)).toHaveLength(12);
  });

  it('breaks score ties by colonist id', () => {
    const state = crowd(13);
    const result = runTick(state, { type: 'advance' }, scriptedRng(Array(13).fill(0.05)));
    expect(result.entries.filter((e) => e.type === 'colonist_turned_away')).toEqual([
      { type: 'colonist_turned_away', colonistId: 13, name: 'C13' },
    ]);
  });

  it('consumes identical RNG draws whether or not the room is full', () => {
    const rolls = Array(14).fill(0.05);
    const full = scriptedRng(rolls);
    runTick(crowd(14), { type: 'advance' }, full);
    const uncapped = scriptedRng(rolls);
    runTick(
      { ...crowd(14), colonists: crowd(14).colonists.slice(0, 12) },
      { type: 'advance' },
      uncapped,
    );
    // 14 colonists draw (roll + stay) each; 12 draw the same per colonist.
    expect(full.positions().arrivals).toBe(28);
    expect(uncapped.positions().arrivals).toBe(24);
    expect(full.positions().mood).toBe(12);
  });

  it('does not turn anyone away at or under capacity', () => {
    const result = runTick(crowd(12), { type: 'advance' }, scriptedRng(Array(12).fill(0.05)));
    expect(result.entries.some((e) => e.type === 'colonist_turned_away')).toBe(false);
    expect(result.state.colonists.every((c) => c.present)).toBe(true);
  });
});

describe('menuItemWeight — JOB_ITEM_BONUS', () => {
  const item = (displayOrder: number): SimMenuItem => ({
    ...finiteMenu()[displayOrder]!,
    price: 1,
  });
  const weights = (job: string) =>
    [0, 1, 2].map((order) => menuItemWeight({ ...freshCast()[0]!, job, cash: 100 }, item(order)));

  it.each([
    ['hauler', [5, 2, 1]],
    ['welder', [5, 2, 1]],
    ['driller', [5, 2, 1]],
    ['mechanic', [5, 2, 1]],
    ['admin', [3, 2, 3]],
    ['med-tech', [3, 2, 3]],
    ['geologist', [3, 2, 3]],
    ['botanist', [3, 4, 1]],
    ['comms', [3, 4, 1]],
    ['unknown', [3, 2, 1]],
  ])('weights %s', (job, expected) => {
    expect(weights(job)).toEqual(expected);
  });
});

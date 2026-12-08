import { describe, expect, it } from 'vitest';
import type { GameSnapshot } from '../store/gameRepo.js';
import { mergeStateIntoSnapshot, snapshotToSimState } from './stateMapping.js';

function foundationSnapshot(): GameSnapshot {
  return {
    id: 1,
    name: 'Foundation Test',
    seed: 7,
    day: 3,
    tick: 2,
    phase: 'evening',
    schemaVersion: 7,
    status: 'active',
    finishedReason: null,
    finishedDay: null,
    rngPositions: { arrivals: 4 },
    colonists: [],
    relationships: [],
    tavern: {
      cash: 173,
      reputation: 4,
      revenueToday: 12,
      drinksToday: 3,
      openingCash: 161,
      costOfGoodsToday: 6,
      restockSpendToday: 8,
      otherIncomeToday: 2,
      otherExpenseToday: 1,
      upkeep: 18,
      insolvencySinceDay: null,
      unpromptedActionsToday: 0,
    },
    menu: [
      {
        key: 'swill',
        name: 'cheap swill',
        displayOrder: 0,
        unitCost: 2,
        referencePrice: 4,
        price: 5,
        stock: null,
        pendingRestock: 7,
      },
    ],
    economy: {
      wageIndex: 0.9,
      supplyCostIndex: 1.2,
      activeShoves: [
        { id: 'supply-1', index: 'supply_cost', amount: 0.2, startDay: 3, decayDays: 5 },
      ],
    },
    player: { name: 'Riley', backstory: 'New arrival' },
  };
}

describe('stateMapping economy foundation', () => {
  it('maps every foundation field into sim state without sharing mutable rows', () => {
    const snapshot = foundationSnapshot();
    const state = snapshotToSimState(snapshot);

    expect(state.tavern).toEqual(snapshot.tavern);
    expect(state.menu).toEqual(snapshot.menu);
    expect(state.economy).toEqual(snapshot.economy);

    state.menu[0]!.pendingRestock = 99;
    state.economy.activeShoves[0]!.amount = 0.3;
    expect(snapshot.menu[0]?.pendingRestock).toBe(7);
    expect(snapshot.economy.activeShoves[0]?.amount).toBe(0.2);
  });

  it('merges changed sim foundation fields while preserving store-only data', () => {
    const snapshot = foundationSnapshot();
    const state = snapshotToSimState(snapshot);
    state.tavern = { ...state.tavern, openingCash: 170, costOfGoodsToday: 9 };
    state.menu[0] = { ...state.menu[0]!, stock: 11, pendingRestock: 0 };
    state.economy = { wageIndex: 1.1, supplyCostIndex: 0.8, activeShoves: [] };

    const merged = mergeStateIntoSnapshot(snapshot, state, { arrivals: 5 });

    expect(merged.tavern).toEqual(state.tavern);
    expect(merged.menu).toEqual(state.menu);
    expect(merged.economy).toEqual(state.economy);
    expect(merged.player).toEqual(snapshot.player);
    expect(merged.rngPositions).toEqual({ arrivals: 5 });
  });

  it('round-trips the Phase 3 foundation fields and copies presentTicksToday', () => {
    const snapshot: GameSnapshot = {
      ...foundationSnapshot(),
      colonists: [
        {
          id: 1,
          name: 'Okafor',
          age: 38,
          pronouns: 'she/her',
          sociability: 90,
          present: true,
          departsAfterTick: 6,
          job: 'hauler',
          wageRate: 18,
          portraitRef: null,
          traits: ['gregarious'],
          mood: 10,
          cash: 20,
          intoxication: 1,
          backstory: 'Keeps the freight moving.',
          bioFacts: ['Won at cards'],
          status: 'active',
          presentTicksToday: [2, 3],
        },
      ],
      relationships: [
        { sourceId: 1, targetId: 0, affinity: 45, romance: 0, note: null, kind: 'friends' },
        { sourceId: 1, targetId: 2, affinity: -50, romance: 0, note: 'bad blood', kind: 'rivals' },
      ],
    };
    snapshot.tavern = { ...snapshot.tavern, unpromptedActionsToday: 3 };

    const state = snapshotToSimState(snapshot);
    expect(state.colonists[0]).toMatchObject({ status: 'active', presentTicksToday: [2, 3] });
    expect(state.relationships.map((r) => r.kind)).toEqual(['friends', 'rivals']);
    expect(state.tavern.unpromptedActionsToday).toBe(3);

    // The sim copy must not alias the store row.
    state.colonists[0]!.presentTicksToday.push(4);
    expect(snapshot.colonists[0]?.presentTicksToday).toEqual([2, 3]);

    // Changes made in the sim flow back through the merge; store-only fields survive.
    state.relationships[0] = { ...state.relationships[0]!, kind: 'neutral' };
    state.tavern = { ...state.tavern, unpromptedActionsToday: 5 };
    const merged = mergeStateIntoSnapshot(snapshot, state, {});
    expect(merged.colonists[0]).toMatchObject({
      presentTicksToday: [2, 3, 4],
      status: 'active',
      backstory: 'Keeps the freight moving.',
    });
    expect(merged.relationships.map((r) => r.kind)).toEqual(['neutral', 'rivals']);
    expect(merged.tavern.unpromptedActionsToday).toBe(5);
    expect(snapshotToSimState(merged)).toEqual(state);
  });
});

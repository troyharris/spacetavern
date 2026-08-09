import { describe, expect, it } from 'vitest';
import { applyEffects, type SimEffect } from './effects.js';
import type { SimState } from './types.js';

function baseState(overrides: Partial<SimState> = {}): SimState {
  return {
    day: 3,
    tick: 4,
    phase: 'evening',
    colonists: [
      {
        id: 1,
        name: 'Okafor',
        sociability: 90,
        present: true,
        departsAfterTick: 8,
        job: 'hauler',
        traits: ['gregarious'],
        mood: 80,
        cash: 10,
        intoxication: 2,
        bioFacts: ['fact one', 'fact two'],
      },
      {
        id: 2,
        name: 'Dmitri',
        sociability: 70,
        present: true,
        departsAfterTick: 8,
        job: 'welder',
        traits: ['hot_headed'],
        mood: -90,
        cash: 3,
        intoxication: 0,
        bioFacts: [],
      },
    ],
    relationships: [{ source: 0, target: 1, affinity: 95, romance: 98, note: null }],
    tavern: {
      cash: 200,
      reputation: 8,
      revenueToday: 0,
      drinksToday: 0,
      openingCash: 0,
      costOfGoodsToday: 0,
      restockSpendToday: 0,
      otherIncomeToday: 0,
      otherExpenseToday: 0,
      upkeep: 0,
      insolvencySinceDay: null,
    },
    menu: [
      {
        key: 'swill',
        name: 'cheap swill',
        displayOrder: 0,
        unitCost: 0,
        referencePrice: 0,
        price: 4,
        stock: null,
        pendingRestock: 0,
      },
    ],
    economy: { wageIndex: 1, supplyCostIndex: 1, activeShoves: [] },
    ...overrides,
  };
}

describe('applyEffects — relationship_delta', () => {
  it('clamps affinity at the authoritative ceiling', () => {
    const result = applyEffects(baseState(), [
      { type: 'relationship_delta', source: 0, target: 1, dimension: 'affinity', amount: 20 },
    ]);
    const rel = result.state.relationships.find((r) => r.source === 0 && r.target === 1);
    expect(rel?.affinity).toBe(100);
  });

  it('clamps romance at the authoritative ceiling', () => {
    const result = applyEffects(baseState(), [
      { type: 'relationship_delta', source: 0, target: 1, dimension: 'romance', amount: 10 },
    ]);
    const rel = result.state.relationships.find((r) => r.source === 0 && r.target === 1);
    expect(rel?.romance).toBe(100);
  });

  it('clamps romance at the authoritative floor (0)', () => {
    const result = applyEffects(baseState(), [
      { type: 'relationship_delta', source: 0, target: 1, dimension: 'romance', amount: -500 },
    ]);
    const rel = result.state.relationships.find((r) => r.source === 0 && r.target === 1);
    expect(rel?.romance).toBe(0);
  });

  it('auto-creates a sparse edge that has never been touched before', () => {
    const result = applyEffects(baseState(), [
      { type: 'relationship_delta', source: 0, target: 2, dimension: 'affinity', amount: 5 },
    ]);
    const rel = result.state.relationships.find((r) => r.source === 0 && r.target === 2);
    expect(rel).toEqual({ source: 0, target: 2, affinity: 5, romance: 0, note: null });
  });
});

describe('applyEffects — mood_delta', () => {
  it('clamps mood within [-100, 100]', () => {
    const result = applyEffects(baseState(), [
      { type: 'mood_delta', colonistId: 1, amount: 30 },
      { type: 'mood_delta', colonistId: 2, amount: -30 },
    ]);
    expect(result.state.colonists.find((c) => c.id === 1)?.mood).toBe(100);
    expect(result.state.colonists.find((c) => c.id === 2)?.mood).toBe(-100);
  });

  it('is a no-op (no crash) for an unknown colonist id', () => {
    const state = baseState();
    const result = applyEffects(state, [{ type: 'mood_delta', colonistId: 999, amount: 10 }]);
    expect(result.state.colonists).toEqual(state.colonists);
  });
});

describe('applyEffects — add_memory', () => {
  it('does not touch colonist state; emits memory_added and effect_applied', () => {
    const state = baseState();
    const effect: SimEffect = {
      type: 'add_memory',
      colonistId: 1,
      text: 'A vivid moment.',
      importance: 5,
      tags: ['drama'],
    };
    const result = applyEffects(state, [effect]);
    expect(result.state.colonists).toEqual(state.colonists);
    expect(result.entries).toEqual([
      {
        type: 'memory_added',
        colonistId: 1,
        day: 3,
        text: 'A vivid moment.',
        importance: 5,
        tags: ['drama'],
      },
      { type: 'effect_applied', effect, effectsVersion: 'effects/v1' },
    ]);
  });
});

describe('applyEffects — update_bio_fact', () => {
  it('adds a new fact', () => {
    const result = applyEffects(baseState(), [
      { type: 'update_bio_fact', colonistId: 1, op: 'add', text: 'new fact' },
    ]);
    expect(result.state.colonists.find((c) => c.id === 1)?.bioFacts).toEqual([
      'fact one',
      'fact two',
      'new fact',
    ]);
  });

  it('does not add a duplicate fact', () => {
    const result = applyEffects(baseState(), [
      { type: 'update_bio_fact', colonistId: 1, op: 'add', text: 'fact one' },
    ]);
    expect(result.state.colonists.find((c) => c.id === 1)?.bioFacts).toEqual([
      'fact one',
      'fact two',
    ]);
  });

  it('caps bio_facts at the authoritative cap', () => {
    const state = baseState({
      colonists: [
        {
          id: 1,
          name: 'Okafor',
          sociability: 90,
          present: true,
          departsAfterTick: 8,
          job: 'hauler',
          traits: [],
          mood: 0,
          cash: 10,
          intoxication: 0,
          bioFacts: ['1', '2', '3', '4', '5', '6', '7', '8'],
        },
      ],
    });
    const result = applyEffects(state, [
      { type: 'update_bio_fact', colonistId: 1, op: 'add', text: '9' },
    ]);
    expect(result.state.colonists[0]?.bioFacts).toHaveLength(8);
    expect(result.state.colonists[0]?.bioFacts).not.toContain('9');
  });

  it('removes a fact by exact text match', () => {
    const result = applyEffects(baseState(), [
      { type: 'update_bio_fact', colonistId: 1, op: 'remove', text: 'fact one' },
    ]);
    expect(result.state.colonists.find((c) => c.id === 1)?.bioFacts).toEqual(['fact two']);
  });

  it('is a no-op for an unknown colonist id', () => {
    const state = baseState();
    const result = applyEffects(state, [
      { type: 'update_bio_fact', colonistId: 999, op: 'add', text: 'x' },
    ]);
    expect(result.state.colonists).toEqual(state.colonists);
  });
});

describe('applyEffects — update_relationship_note', () => {
  it('sets a note on an existing edge', () => {
    const result = applyEffects(baseState(), [
      { type: 'update_relationship_note', source: 0, target: 1, text: 'still tense' },
    ]);
    const rel = result.state.relationships.find((r) => r.source === 0 && r.target === 1);
    expect(rel?.note).toBe('still tense');
  });

  it('creates the edge if it does not exist yet', () => {
    const result = applyEffects(baseState(), [
      { type: 'update_relationship_note', source: 1, target: 2, text: 'first impression' },
    ]);
    const rel = result.state.relationships.find((r) => r.source === 1 && r.target === 2);
    expect(rel).toEqual({
      source: 1,
      target: 2,
      affinity: 0,
      romance: 0,
      note: 'first impression',
    });
  });
});

describe('applyEffects — colonist_leaves_tavern', () => {
  it('marks the colonist absent and clears their planned stay', () => {
    const result = applyEffects(baseState(), [{ type: 'colonist_leaves_tavern', colonistId: 1 }]);
    const okafor = result.state.colonists.find((c) => c.id === 1);
    expect(okafor?.present).toBe(false);
    expect(okafor?.departsAfterTick).toBeNull();
  });

  it('is a no-op for an unknown colonist id', () => {
    const state = baseState();
    const result = applyEffects(state, [{ type: 'colonist_leaves_tavern', colonistId: 999 }]);
    expect(result.state.colonists).toEqual(state.colonists);
  });
});

describe('applyEffects — money_delta', () => {
  it('moves tavern cash', () => {
    const result = applyEffects(baseState(), [
      { type: 'money_delta', entity: 'tavern', colonistId: null, amount: 50 },
    ]);
    expect(result.state.tavern.cash).toBe(250);
  });

  it('floors colonist cash at zero — cannot force negative cash (docs/09)', () => {
    const result = applyEffects(baseState(), [
      { type: 'money_delta', entity: 'colonist', colonistId: 2, amount: -20 },
    ]);
    expect(result.state.colonists.find((c) => c.id === 2)?.cash).toBe(0);
  });

  it('is a no-op (no crash) when entity is colonist but colonistId is null', () => {
    const state = baseState();
    const result = applyEffects(state, [
      { type: 'money_delta', entity: 'colonist', colonistId: null, amount: 10 },
    ]);
    expect(result.state.colonists).toEqual(state.colonists);
  });

  it('is a no-op for an unknown colonist id', () => {
    const state = baseState();
    const result = applyEffects(state, [
      { type: 'money_delta', entity: 'colonist', colonistId: 999, amount: 10 },
    ]);
    expect(result.state.colonists).toEqual(state.colonists);
  });
});

describe('applyEffects — inventory_delta', () => {
  it('is a no-op on state at slice (infinite stock, docs/06) but still journals effect_applied', () => {
    const state = baseState();
    const effect: SimEffect = { type: 'inventory_delta', itemKey: 'swill', amount: -1 };
    const result = applyEffects(state, [effect]);
    expect(result.state.menu).toEqual(state.menu);
    expect(result.entries).toEqual([
      { type: 'effect_applied', effect, effectsVersion: 'effects/v1' },
    ]);
  });
});

describe('applyEffects — reputation_delta', () => {
  it('clamps reputation within [-100, 100]', () => {
    const result = applyEffects(baseState(), [{ type: 'reputation_delta', amount: 500 }]);
    expect(result.state.tavern.reputation).toBe(100);
  });
});

describe('applyEffects — schedule_followup', () => {
  it('does not touch state; emits followup_scheduled and effect_applied', () => {
    const state = baseState();
    const effect: SimEffect = {
      type: 'schedule_followup',
      hint: 'Dmitri might come back for his forty scrip.',
      participants: [1, 2],
      earliestDay: 5,
      expiresDay: 12,
    };
    const result = applyEffects(state, [effect]);
    expect(result.state).toEqual(state);
    expect(result.entries).toEqual([
      {
        type: 'followup_scheduled',
        hint: 'Dmitri might come back for his forty scrip.',
        participants: [1, 2],
        earliestDay: 5,
        expiresDay: 12,
      },
      { type: 'effect_applied', effect, effectsVersion: 'effects/v1' },
    ]);
  });
});

describe('applyEffects — general', () => {
  it('does not mutate the input state', () => {
    const state = baseState();
    const snapshot = JSON.parse(JSON.stringify(state));
    applyEffects(state, [
      { type: 'mood_delta', colonistId: 1, amount: 10 },
      { type: 'relationship_delta', source: 0, target: 1, dimension: 'affinity', amount: 5 },
      { type: 'update_bio_fact', colonistId: 1, op: 'add', text: 'new' },
    ]);
    expect(state).toEqual(snapshot);
  });

  it('applies effects in order, each emitting its own effect_applied entry', () => {
    const result = applyEffects(baseState(), [
      { type: 'reputation_delta', amount: 1 },
      { type: 'reputation_delta', amount: 1 },
    ]);
    expect(result.entries).toHaveLength(2);
    expect(result.state.tavern.reputation).toBe(10);
  });

  it('an empty effects list is a no-op', () => {
    const state = baseState();
    const result = applyEffects(state, []);
    expect(result.state).toEqual(state);
    expect(result.entries).toEqual([]);
  });
});

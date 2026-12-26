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
        status: 'active' as const,
        presentTicksToday: [],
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
        status: 'active' as const,
        presentTicksToday: [],
        bioFacts: [],
      },
    ],
    relationships: [
      {
        kindSinceDay: 0,
        source: 0,
        target: 1,
        affinity: 95,
        romance: 98,
        note: null,
        kind: 'neutral' as const,
      },
    ],
    tavern: {
      beatBudgetToday: 3,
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
      unpromptedActionsToday: 0,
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
    economy: { colonyEventHistory: [], wageIndex: 1, supplyCostIndex: 1, activeShoves: [] },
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
    expect(rel).toEqual({
      source: 0,
      target: 2,
      affinity: 5,
      romance: 0,
      note: null,
      kind: 'neutral',
      kindSinceDay: 0,
    });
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
      { type: 'effect_applied', effect, effectsVersion: 'effects/v2' },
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
          status: 'active' as const,
          presentTicksToday: [],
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
      kind: 'neutral' as const,
      kindSinceDay: 0,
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

describe('applyEffects — inventory_delta on legacy null stock', () => {
  it('leaves stock null (untracked) but still records COGS and the adjustment', () => {
    const state = baseState();
    const effect: SimEffect = { type: 'inventory_delta', itemKey: 'swill', amount: -1 };
    const result = applyEffects(state, [effect]);
    expect(result.state.menu[0]!.stock).toBeNull();
    expect(result.entries.map((e) => e.type)).toEqual(['inventory_adjusted', 'effect_applied']);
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
      { type: 'effect_applied', effect, effectsVersion: 'effects/v2' },
    ]);
  });
});

function stockedState(stock: number | null = 5): SimState {
  const base = baseState();
  return {
    ...base,
    menu: [{ ...base.menu[0]!, key: 'swill', unitCost: 2, stock }],
  };
}

describe('applyEffects — tavern money ledger tallies', () => {
  it('positive tavern money_delta is other income, not sales revenue', () => {
    const r = applyEffects(baseState(), [
      { type: 'money_delta', entity: 'tavern', colonistId: null, amount: 12 },
    ]);
    expect(r.state.tavern).toMatchObject({
      cash: 212,
      otherIncomeToday: 12,
      otherExpenseToday: 0,
      revenueToday: 0,
      drinksToday: 0,
    });
  });

  it('negative tavern money_delta is other expense', () => {
    const r = applyEffects(baseState(), [
      { type: 'money_delta', entity: 'tavern', colonistId: null, amount: -7 },
    ]);
    expect(r.state.tavern).toMatchObject({ cash: 193, otherIncomeToday: 0, otherExpenseToday: 7 });
  });

  it('colonist money_delta leaves tavern tallies alone', () => {
    const r = applyEffects(baseState(), [
      { type: 'money_delta', entity: 'colonist', colonistId: 1, amount: -4 },
    ]);
    expect(r.state.tavern).toEqual(baseState().tavern);
  });
});

describe('applyEffects — inventory_delta', () => {
  const adjusted = (r: ReturnType<typeof applyEffects>) =>
    r.entries.filter((e) => e.type === 'inventory_adjusted');

  it('consumes available units, adds COGS, no revenue or cash', () => {
    const effect: SimEffect = { type: 'inventory_delta', itemKey: 'swill', amount: -2 };
    const r = applyEffects(stockedState(5), [effect]);
    expect(r.state.menu[0]!.stock).toBe(3);
    expect(r.state.tavern).toMatchObject({ costOfGoodsToday: 4, revenueToday: 0, cash: 200 });
    expect(r.entries).toEqual([
      {
        type: 'inventory_adjusted',
        itemKey: 'swill',
        requested: -2,
        applied: -2,
        unitCost: 2,
        costOfGoods: 4,
        source: effect,
      },
      { type: 'effect_applied', effect, effectsVersion: 'effects/v2' },
    ]);
  });

  it('applies only available stock and never goes negative', () => {
    const r = applyEffects(stockedState(1), [
      { type: 'inventory_delta', itemKey: 'swill', amount: -3 },
    ]);
    expect(r.state.menu[0]!.stock).toBe(0);
    expect(r.state.tavern.costOfGoodsToday).toBe(2);
    expect(adjusted(r)[0]).toMatchObject({ requested: -3, applied: -1, costOfGoods: 2 });
  });

  it('with zero stock applies nothing', () => {
    const r = applyEffects(stockedState(0), [
      { type: 'inventory_delta', itemKey: 'swill', amount: -2 },
    ]);
    expect(r.state.menu[0]!.stock).toBe(0);
    expect(r.state.tavern.costOfGoodsToday).toBe(0);
    expect(adjusted(r)[0]).toMatchObject({ requested: -2, applied: 0, costOfGoods: 0 });
  });

  it('zero amount is a recorded no-op', () => {
    const r = applyEffects(stockedState(5), [
      { type: 'inventory_delta', itemKey: 'swill', amount: 0 },
    ]);
    expect(r.state.menu).toEqual(stockedState(5).menu);
    expect(r.state.tavern).toEqual(baseState().tavern);
    expect(adjusted(r)[0]).toMatchObject({ requested: 0, applied: 0, costOfGoods: 0 });
  });

  it('positive amount adds units with no COGS, revenue, or cash', () => {
    const r = applyEffects(stockedState(5), [
      { type: 'inventory_delta', itemKey: 'swill', amount: 2 },
    ]);
    expect(r.state.menu[0]!.stock).toBe(7);
    expect(r.state.tavern).toEqual(baseState().tavern);
    expect(adjusted(r)[0]).toMatchObject({ requested: 2, applied: 2, costOfGoods: 0 });
  });

  it('unknown item changes nothing and emits no adjustment', () => {
    const r = applyEffects(stockedState(5), [
      { type: 'inventory_delta', itemKey: 'nope', amount: -1 },
    ]);
    expect(r.state).toEqual(stockedState(5));
    expect(adjusted(r)).toEqual([]);
  });

  it('uses the supply-cost-indexed unit cost', () => {
    const state = {
      ...stockedState(5),
      economy: { wageIndex: 1, supplyCostIndex: 1.5, activeShoves: [], colonyEventHistory: [] },
    };
    const r = applyEffects(state, [{ type: 'inventory_delta', itemKey: 'swill', amount: -2 }]);
    expect(r.state.tavern.costOfGoodsToday).toBe(6);
  });

  it('does not mutate the input menu', () => {
    const state = stockedState(5);
    const copy = JSON.parse(JSON.stringify(state));
    applyEffects(state, [{ type: 'inventory_delta', itemKey: 'swill', amount: -2 }]);
    expect(state).toEqual(copy);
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

describe('applyEffects — relationship kinds (docs/05)', () => {
  it('recomputes kinds after the batch and journals each change after the effect entries', () => {
    const result = applyEffects(baseState({ relationships: [] }), [
      { type: 'relationship_delta', source: 1, target: 0, dimension: 'affinity', amount: 20 },
      { type: 'relationship_delta', source: 1, target: 0, dimension: 'affinity', amount: 20 },
    ]);
    expect(result.state.relationships[0]).toMatchObject({ affinity: 40, kind: 'friends' });
    expect(result.entries.map((e) => e.type)).toEqual([
      'effect_applied',
      'effect_applied',
      'relationship_kind_changed',
    ]);
    expect(result.entries.at(-1)).toEqual({
      type: 'relationship_kind_changed',
      source: 1,
      target: 0,
      from: 'neutral',
      to: 'friends',
      cause: 'derived',
    });
    expect(result.state.relationships[0]!.kindSinceDay).toBe(result.state.day);
  });

  it('emits nothing when no kind changes', () => {
    const result = applyEffects(baseState(), [{ type: 'mood_delta', colonistId: 1, amount: 3 }]);
    expect(result.entries.some((e) => e.type === 'relationship_kind_changed')).toBe(false);
  });
});

describe('applyEffects — relationship_step (docs/05)', () => {
  const stepState = (relationships: SimState['relationships']) => baseState({ relationships });
  const edge = (
    source: number,
    target: number,
    affinity: number,
    romance: number,
    kind: SimState['relationships'][number]['kind'] = 'neutral',
    kindSinceDay = 0,
  ) => ({ source, target, affinity, romance, note: null, kind, kindSinceDay });

  it('an accepted step changes the kind, then journals kind_changed before effect_applied', () => {
    const effect: SimEffect = {
      type: 'relationship_step',
      source: 1,
      target: 0,
      step: 'become_lovers',
    };
    const result = applyEffects(stepState([edge(1, 0, 30, 50)]), [effect]);
    expect(result.state.relationships[0]).toMatchObject({ kind: 'lovers', kindSinceDay: 3 });
    expect(result.entries).toEqual([
      {
        type: 'relationship_kind_changed',
        source: 1,
        target: 0,
        from: 'neutral',
        to: 'lovers',
        cause: 'step',
      },
      { type: 'effect_applied', effect, effectsVersion: 'effects/v2' },
    ]);
  });

  it('creates the colonist→player edge when absent, which then fails the gates (refused)', () => {
    const effect: SimEffect = {
      type: 'relationship_step',
      source: 1,
      target: 0,
      step: 'become_lovers',
    };
    const result = applyEffects(stepState([]), [effect]);
    expect(result.state.relationships).toEqual([]);
    expect(result.entries.map((e) => e.type)).toEqual(['relationship_step_refused']);
  });

  it('a refused step journals no effect_applied and changes nothing', () => {
    const effect: SimEffect = {
      type: 'relationship_step',
      source: 1,
      target: 0,
      step: 'become_lovers',
    };
    const rels = [edge(1, 0, 29, 80)];
    const result = applyEffects(stepState(rels), [effect]);
    expect(result.state.relationships).toEqual(rels);
    expect(result.entries).toEqual([
      {
        type: 'relationship_step_refused',
        source: 1,
        target: 0,
        step: 'become_lovers',
        reason: 'thresholds',
      },
    ]);
  });

  it('effects in one batch see each other: a romance bump can open the gate for a later step', () => {
    const result = applyEffects(stepState([edge(1, 0, 30, 45)]), [
      { type: 'relationship_delta', source: 1, target: 0, dimension: 'romance', amount: 5 },
      { type: 'relationship_step', source: 1, target: 0, step: 'become_lovers' },
    ]);
    expect(result.state.relationships[0]!.kind).toBe('lovers');
  });

  it('separate ends a romance; the later derivation keeps it estranged', () => {
    const result = applyEffects(stepState([edge(1, 0, 80, 90, 'partners', 1)]), [
      { type: 'relationship_step', source: 1, target: 0, step: 'separate' },
    ]);
    expect(result.state.relationships[0]).toMatchObject({ kind: 'estranged', kindSinceDay: 3 });
  });

  it('a step does not mutate its input state', () => {
    const state = stepState([edge(1, 0, 30, 50)]);
    const copy = structuredClone(state);
    applyEffects(state, [
      { type: 'relationship_step', source: 1, target: 0, step: 'become_lovers' },
    ]);
    expect(state).toEqual(copy);
  });

  it('an unknown colonist is ignored without a journal entry', () => {
    const result = applyEffects(stepState([]), [
      { type: 'relationship_step', source: 77, target: 0, step: 'separate' },
    ]);
    expect(result.entries).toEqual([]);
  });
});

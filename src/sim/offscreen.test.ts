import { describe, expect, it } from 'vitest';
import { runEndOfDay } from './endOfDay.js';
import { runOffscreenDay } from './offscreen.js';
import { createRng, type Rng } from './rng.js';
import type { SimColonist, SimRelationship, SimState } from './types.js';

const colonist = (id: number, over: Partial<SimColonist> = {}): SimColonist => ({
  id,
  name: `C${id}`,
  sociability: 50,
  present: false,
  departsAfterTick: null,
  job: `job${id}`,
  traits: [],
  mood: 0,
  cash: 10,
  intoxication: 0,
  bioFacts: [],
  status: 'active',
  presentTicksToday: [],
  ...over,
});
const edge = (source: number, target: number, affinity: number): SimRelationship => ({
  kindSinceDay: 0,
  source,
  target,
  affinity,
  romance: 0,
  note: null,
  kind: 'neutral',
});
const fixedRng = (value: number): Rng => ({ next: () => value, positions: () => ({}) });
const scripted = (values: number[]): Rng => {
  let i = 0;
  return { next: () => values[i++]!, positions: () => ({}) };
};
const aff = (rels: SimRelationship[], s: number, t: number) =>
  rels.find((r) => r.source === s && r.target === t)?.affinity;

describe('off-screen mood', () => {
  it('swings round((r*2-1)*4) per colonist in id order, plus trait bias and payday', () => {
    const cs = [
      colonist(1, { traits: ['melancholy', 'homesick'] }),
      colonist(2, { traits: ['gregarious'] }),
      colonist(3),
    ];
    // r: 1 → +4 (ceil of 3.99.. rounds to 4), 0 → −4, 0.5 → 0
    const rng = scripted([0.9999, 0, 0.5]);
    const out = runOffscreenDay(1, cs, [], false, rng);
    expect(out.colonists.map((c) => c.mood)).toEqual([4 - 3, -4 + 1, 0]);
    expect(out.entry.moodShifts).toEqual([
      { colonistId: 1, from: 0, to: 1 },
      { colonistId: 2, from: 0, to: -3 },
    ]);
    const payday = runOffscreenDay(1, cs, [], true, scripted([0.5, 0.5, 0.5]));
    expect(payday.colonists.map((c) => c.mood)).toEqual([0, 4, 3]); // 3 + bias each
  });

  it('draws in id order even when the input is not sorted, and returns input order', () => {
    const out = runOffscreenDay(1, [colonist(2), colonist(1)], [], false, scripted([0, 0.9999]));
    expect(out.colonists.map((c) => c.id)).toEqual([2, 1]);
    expect(out.colonists.map((c) => c.mood)).toEqual([4, -4]); // id 1 drew first (0 → −4)
  });

  it('clamps to −100..100', () => {
    const out = runOffscreenDay(1, [colonist(1, { mood: 99 })], [], true, fixedRng(0.9999));
    expect(out.colonists[0]!.mood).toBe(100);
  });
});

describe('off-screen relationships', () => {
  it('co-presence needs ≥ 2 shared ticks and creates missing edges on both sides', () => {
    const cs = [
      colonist(1, { presentTicksToday: [1, 2, 3] }),
      colonist(2, { presentTicksToday: [2, 3] }),
      colonist(3, { presentTicksToday: [3, 4] }), // shares only tick 3 with each
    ];
    const out = runOffscreenDay(1, cs, [], false, fixedRng(0.5));
    expect(aff(out.relationships, 1, 2)).toBe(1);
    expect(aff(out.relationships, 2, 1)).toBe(1);
    expect(out.relationships.some((r) => r.source === 3 || r.target === 3)).toBe(false);
    expect(out.entry.relationshipShifts.every((s) => s.reason === 'copresence')).toBe(true);
  });

  it('co-work draws once per same-job pair in (a<b) order; r < 0.10 gains', () => {
    const cs = [
      colonist(1, { job: 'hauler' }),
      colonist(2, { job: 'hauler' }),
      colonist(3, { job: 'hauler' }),
    ];
    // 3 mood draws, then pair (1,2) → 0.05 gains, (1,3) → 0.10 does not, (2,3) → 0.0 gains.
    const out = runOffscreenDay(1, cs, [], false, scripted([0.5, 0.5, 0.5, 0.05, 0.1, 0.0]));
    expect(aff(out.relationships, 1, 2)).toBe(1);
    expect(aff(out.relationships, 1, 3)).toBeUndefined();
    expect(aff(out.relationships, 3, 2)).toBe(1);
    expect(out.entry.relationshipShifts.map((s) => s.reason)).toEqual(Array(4).fill('cowork'));
  });

  it('decays weak colonist edges that gained nothing; never touches player edges or strong edges', () => {
    const rels = [edge(1, 2, 5), edge(2, 1, -15), edge(1, 3, 16), edge(0, 1, 5), edge(1, 0, 5)];
    const cs = [colonist(1), colonist(2), colonist(3)];
    const out = runOffscreenDay(1, cs, rels, false, fixedRng(0.5));
    expect(aff(out.relationships, 1, 2)).toBe(4);
    expect(aff(out.relationships, 2, 1)).toBe(-14);
    expect(aff(out.relationships, 1, 3)).toBe(16);
    expect(aff(out.relationships, 0, 1)).toBe(5);
    expect(aff(out.relationships, 1, 0)).toBe(5);
    expect(out.entry.relationshipShifts.every((s) => s.reason === 'decay')).toBe(true);
  });

  it('an edge that gained today does not also decay', () => {
    const cs = [
      colonist(1, { presentTicksToday: [1, 2] }),
      colonist(2, { presentTicksToday: [1, 2] }),
    ];
    const out = runOffscreenDay(1, cs, [edge(1, 2, 5), edge(2, 1, 5)], false, fixedRng(0.5));
    expect(aff(out.relationships, 1, 2)).toBe(6);
    expect(aff(out.relationships, 2, 1)).toBe(6);
  });

  it('+30 ceiling: drift stops at 30 and leaves edges already above 30 alone', () => {
    const cs = [
      colonist(1, { presentTicksToday: [1, 2] }),
      colonist(2, { presentTicksToday: [1, 2] }),
    ];
    const at29 = runOffscreenDay(1, cs, [edge(1, 2, 29), edge(2, 1, 35)], false, fixedRng(0.5));
    expect(aff(at29.relationships, 1, 2)).toBe(30);
    expect(aff(at29.relationships, 2, 1)).toBe(35);
    const at30 = runOffscreenDay(1, cs, [edge(1, 2, 30), edge(2, 1, 30)], false, fixedRng(0.5));
    expect(aff(at30.relationships, 1, 2)).toBe(30);
  });

  it('never decays a negative edge past zero', () => {
    const out = runOffscreenDay(
      1,
      [colonist(1), colonist(2)],
      [edge(1, 2, -1)],
      false,
      fixedRng(0.5),
    );
    expect(aff(out.relationships, 1, 2)).toBe(0);
    const again = runOffscreenDay(1, out.colonists, out.relationships, false, fixedRng(0.5));
    expect(aff(again.relationships, 1, 2)).toBe(0);
  });

  it('clears presentTicksToday and does not mutate its input', () => {
    const cs = [
      colonist(1, { presentTicksToday: [1, 2] }),
      colonist(2, { presentTicksToday: [1, 2] }),
    ];
    const rels = [edge(1, 2, 5)];
    const snapshot = JSON.stringify({ cs, rels });
    const out = runOffscreenDay(1, cs, rels, false, createRng(3));
    expect(JSON.stringify({ cs, rels })).toBe(snapshot);
    expect(out.colonists.every((c) => c.presentTicksToday.length === 0)).toBe(true);
  });

  it('is deterministic and uses only the offscreen stream', () => {
    const cs = [colonist(1, { job: 'x' }), colonist(2, { job: 'x' }), colonist(3)];
    const a = createRng(9);
    const b = createRng(9);
    expect(runOffscreenDay(2, cs, [], false, a)).toEqual(runOffscreenDay(2, cs, [], false, b));
    expect(Object.keys(a.positions())).toEqual(['offscreen']);
    expect(a.positions()['offscreen']).toBe(3 + 1); // 3 mood draws + 1 same-job pair
  });
});

function baseState(): SimState {
  return {
    day: 1,
    tick: 12,
    phase: 'evening',
    colonists: [
      colonist(1, {
        job: 'hauler',
        present: true,
        departsAfterTick: 12,
        presentTicksToday: [1, 2, 3],
      }),
      colonist(2, {
        job: 'hauler',
        present: true,
        departsAfterTick: 12,
        presentTicksToday: [2, 3],
      }),
      colonist(3, { job: 'welder', presentTicksToday: [] }),
    ],
    relationships: [],
    tavern: {
      beatBudgetToday: 3,
      cash: 100,
      reputation: 0,
      revenueToday: 0,
      drinksToday: 0,
      openingCash: 100,
      costOfGoodsToday: 0,
      restockSpendToday: 0,
      otherIncomeToday: 0,
      otherExpenseToday: 0,
      upkeep: 10,
      insolvencySinceDay: null,
      unpromptedActionsToday: 0,
    },
    menu: [],
    economy: { colonyEventHistory: [], wageIndex: 1, supplyCostIndex: 1, activeShoves: [] },
  };
}

describe('runEndOfDay integration', () => {
  it('journals the step after the ledger, before solvency, and never changes tavern cash', () => {
    const state = baseState();
    state.tavern.cash = 5; // closes at −5 → insolvency_started
    const result = runEndOfDay(state, createRng(1));
    const types = result.entries.map((e) => e.type);
    expect(types.indexOf('offscreen_day_simulated')).toBeGreaterThan(
      types.indexOf('day_ledger_closed'),
    );
    expect(types.indexOf('offscreen_day_simulated')).toBeLessThan(
      types.indexOf('insolvency_started'),
    );
    expect(result.ledger.closingCash).toBe(-5);
    expect(result.state.tavern.cash).toBe(-5);
  });

  it('payday adds +3 to mood after the relax', () => {
    const state = { ...baseState(), day: 7 };
    state.colonists = state.colonists.map((c) => ({ ...c, mood: 40 }));
    const result = runEndOfDay(state, fixedRng(0.5));
    expect(result.state.colonists.map((c) => c.mood)).toEqual([33, 33, 33]); // 30 + 3
  });

  it('uses only the offscreen stream and leaves the input state untouched', () => {
    const state = baseState();
    const before = JSON.stringify(state);
    const rng = createRng(4);
    runEndOfDay(state, rng);
    expect(JSON.stringify(state)).toBe(before);
    expect(Object.keys(rng.positions())).toEqual(['offscreen']);
  });

  it('recomputes kinds after the step and journals the change', () => {
    const state = baseState();
    state.relationships = [edge(1, 2, 40), edge(2, 1, 40)];
    const result = runEndOfDay(state, fixedRng(0.5));
    expect(result.state.relationships.map((r) => r.kind)).toEqual(['friends', 'friends']);
    expect(result.entries.filter((e) => e.type === 'relationship_kind_changed')).toHaveLength(2);
  });
});

describe('14-day seeded script', () => {
  function play(seed: number, restartAt: number | null) {
    let state = { ...baseState(), relationships: [edge(1, 3, 3), edge(3, 1, 3)] }; // weak, never co-present
    let rng = createRng(seed);
    const kindChanges: string[] = [];
    const moods: number[][] = [];
    let sawCopresence = false;
    let sawCowork = false;
    let sawDecay = false;
    for (let day = 1; day <= 14; day++) {
      state = {
        ...state,
        day,
        tick: 12,
        colonists: state.colonists.map((c, i) => ({
          ...c,
          // Colonists 1 and 2 drink together on days 1-9; 3 never comes in.
          presentTicksToday: i < 2 && day <= 9 ? [1, 2, 3] : [],
        })),
      };
      if (day === 5) {
        // Stands in for an AI effect: the pair's bond jumps past the friends threshold.
        state = {
          ...state,
          relationships: state.relationships.map((r) =>
            r.source <= 2 && r.target <= 2 ? { ...r, affinity: 40 } : r,
          ),
        };
      }
      if (restartAt === day) rng = createRng(seed, rng.positions()); // quit/reopen
      const result = runEndOfDay(state, rng);
      state = result.state;
      moods.push(state.colonists.map((c) => c.mood));
      for (const e of result.entries) {
        if (e.type === 'relationship_kind_changed') kindChanges.push(`${day}:${e.from}>${e.to}`);
        if (e.type === 'offscreen_day_simulated') {
          for (const s of e.relationshipShifts) {
            if (s.reason === 'copresence') sawCopresence = true;
            if (s.reason === 'cowork') sawCowork = true;
            if (s.reason === 'decay') sawDecay = true;
          }
        }
      }
    }
    return { moods, kindChanges, sawCopresence, sawCowork, sawDecay, state, rng: rng.positions() };
  }

  it('shows mood drift, co-presence, co-work, decay, and a kind transition', () => {
    // Seed chosen from a scan so a co-work roll lands inside the 14 days.
    const run = play(3, null);
    expect(new Set(run.moods.map((m) => m.join(','))).size).toBeGreaterThan(10);
    expect(run.sawCopresence).toBe(true);
    expect(run.sawDecay).toBe(true);
    expect(run.sawCowork).toBe(true);
    expect(run.kindChanges.length).toBeGreaterThan(0);
  });

  it('is identical across a mid-script restart from persisted RNG positions', () => {
    const straight = play(3, null);
    for (const restartAt of [3, 8, 12]) {
      const restarted = play(3, restartAt);
      expect(restarted.moods).toEqual(straight.moods);
      expect(restarted.state).toEqual(straight.state);
      expect(restarted.rng).toEqual(straight.rng);
    }
  });
});

import { describe, expect, it } from 'vitest';
import {
  ADVERSE_SHOVES,
  BASELINE_TUNING,
  HarnessInputError,
  InvariantViolation,
  adversePair,
  checkStateInvariants,
  competentPolicy,
  deliberateFailurePolicy,
  generousPolicy,
  initialState,
  ROLLED_TUNING,
  pricingPolicy,
  rolledCast,
  runGame,
  scaledPrice,
} from './economyHarness.js';
import type { Policy } from './economyHarness.js';

describe('economy harness — runner', () => {
  it('starts from exactly what a new game gets', () => {
    const state = initialState();
    expect(state.day).toBe(1);
    expect(state.phase).toBe('evening');
    expect(state.tavern.cash).toBe(200);
    expect(state.tavern.upkeep).toBe(18);
    expect(state.menu.map((m) => [m.key, m.price, m.stock])).toEqual([
      ['swill', 4, 24],
      ['lager', 6, 16],
      ['imported_spirit', 10, 8],
    ]);
    expect(state.colonists).toHaveLength(5);
  });

  it('is deterministic: same seed and policy give identical reports; seeds differ', () => {
    const a = runGame({ seed: 17, policy: competentPolicy, days: 30 });
    const b = runGame({ seed: 17, policy: competentPolicy, days: 30 });
    const c = runGame({ seed: 18, policy: competentPolicy, days: 30 });
    expect(b).toEqual(a);
    expect(c.days.map((d) => d.closingCash)).not.toEqual(a.days.map((d) => d.closingCash));
  });

  it('pays wages on Days 7, 14, ... and only then', () => {
    const report = runGame({ seed: 3, policy: competentPolicy, days: 21 });
    for (const day of report.days) {
      expect(day.paydayTotal > 0).toBe(day.day % 7 === 0);
    }
  });

  it('applies scheduled shoves through the pure seam and records the indices in force', () => {
    const report = runGame({
      seed: 3,
      policy: competentPolicy,
      days: 30,
      shoves: adversePair(15),
    });
    const byDay = new Map(report.days.map((d) => [d.day, d]));
    expect(byDay.get(14)).toMatchObject({ wageIndex: 1, supplyCostIndex: 1 });
    expect(byDay.get(15)).toMatchObject({ wageIndex: 0.7, supplyCostIndex: 1.3 });
    // supply shove (10 days) has fully decayed by Day 25; wage shove (14 days) by Day 29.
    expect(byDay.get(25)).toMatchObject({ supplyCostIndex: 1 });
    expect(byDay.get(29)).toMatchObject({ wageIndex: 1 });
  });

  it('restocks to starting stock and never lets stock go negative', () => {
    const report = runGame({ seed: 5, policy: competentPolicy, days: 40 });
    expect(report.minStock).toBeGreaterThanOrEqual(0);
    expect(report.days.every((d) => d.restockSpend >= 0)).toBe(true);
    expect(report.days.slice(1).some((d) => d.restockSpend > 0)).toBe(true);
  });

  it('ends a bankrupt game at the closing day and stops playing', () => {
    const report = runGame({ seed: 1, policy: deliberateFailurePolicy, days: 60 });
    expect(report.outcome).toBe('bankrupt');
    expect(report.daysPlayed).toBe(report.finishedDay);
    expect(report.days.at(-1)!.closingCash).toBeLessThan(0);
  });

  it('prices at multiples of the reference, clamped to the legal range', () => {
    expect(['swill', 'lager', 'imported_spirit'].map((k) => scaledPrice(k, 2.5))).toEqual([
      10, 15, 25,
    ]);
    expect(scaledPrice('swill', 0.01)).toBe(1);
    expect(scaledPrice('swill', 100)).toBe(99);
  });
});

describe('economy harness — input validation', () => {
  it('rejects bad run options', () => {
    expect(() => runGame({ seed: 0, policy: competentPolicy, days: 5 })).toThrow(HarnessInputError);
    expect(() => runGame({ seed: 1.5, policy: competentPolicy, days: 5 })).toThrow(
      HarnessInputError,
    );
    expect(() => runGame({ seed: 1, policy: competentPolicy, days: 0 })).toThrow(HarnessInputError);
    expect(() =>
      runGame({
        seed: 1,
        policy: competentPolicy,
        days: 5,
        shoves: [...adversePair(2), ...adversePair(2)],
      }),
    ).toThrow(/duplicate shove id/);
  });

  it('rejects a scheduled shove the sim seam refuses', () => {
    const tooBig = [{ id: 'x', index: 'wage' as const, amount: -0.9, startDay: 2, decayDays: 5 }];
    expect(() => runGame({ seed: 1, policy: competentPolicy, days: 5, shoves: tooBig })).toThrow(
      /invalid_amount/,
    );
  });

  it('rejects a policy plan the management reducer refuses', () => {
    const bad = (mutate: (line: ReturnType<Policy['planDay']>[number]) => void): Policy => ({
      name: 'bad',
      planDay: (view) => {
        const plan = pricingPolicy('p', 1, { restock: false }).planDay(view);
        mutate(plan[0]!);
        return plan;
      },
    });
    expect(() => runGame({ seed: 1, policy: bad((l) => (l.price = 0)), days: 3 })).toThrow(
      /invalid_price/,
    );
    expect(() =>
      runGame({ seed: 1, policy: bad((l) => (l.restockQuantity = 100)), days: 3 }),
    ).toThrow(/invalid_restock_quantity/);
    expect(() => runGame({ seed: 1, policy: bad((l) => (l.itemKey = 'nope')), days: 3 })).toThrow(
      /invalid_item_set/,
    );
    expect(() =>
      runGame({ seed: 1, policy: { name: 'empty', planDay: () => [] }, days: 3 }),
    ).toThrow(/invalid_item_set/);
  });
});

describe('economy harness — invariants', () => {
  it('passes on a healthy state and flags each corruption', () => {
    expect(() => checkStateInvariants(initialState(), 'ok')).not.toThrow();
    const corrupt = (mutate: (s: ReturnType<typeof initialState>) => void) => {
      const s = initialState();
      mutate(s);
      return () => checkStateInvariants(s, 'corrupt');
    };
    expect(corrupt((s) => (s.menu[0]!.stock = -1))).toThrow(InvariantViolation);
    expect(corrupt((s) => (s.menu[0]!.stock = null))).toThrow(/null/);
    expect(corrupt((s) => (s.colonists[0]!.cash = -3))).toThrow(/cash/);
    expect(corrupt((s) => (s.colonists[0]!.mood = 150))).toThrow(/mood/);
    expect(corrupt((s) => (s.economy.wageIndex = 2))).toThrow(/wageIndex/);
    expect(corrupt((s) => (s.economy.supplyCostIndex = 0.1))).toThrow(/supplyCostIndex/);
  });

  it('holds across a long shoved run (every tick and close is checked inside runGame)', () => {
    expect(() =>
      runGame({ seed: 11, policy: generousPolicy, days: 84, shoves: ADVERSE_SHOVES }),
    ).not.toThrow();
    expect(BASELINE_TUNING.menu).toHaveLength(3);
  });
});

describe('economy harness — rolled casts', () => {
  it('rolls 25 colonists named C01..C25 as a pure function of the seed', () => {
    const cast = rolledCast(5);
    expect(cast).toHaveLength(25);
    expect(cast.map((c) => c.name)).toEqual(
      Array.from({ length: 25 }, (_, i) => `C${String(i + 1).padStart(2, '0')}`),
    );
    expect(rolledCast(5)).toEqual(cast);
    expect(rolledCast(6).map((c) => c.job)).not.toEqual(cast.map((c) => c.job));
  });

  it('builds each seed its own cast in the initial state', () => {
    expect(initialState(ROLLED_TUNING, 5).colonists).toHaveLength(25);
    expect(initialState(ROLLED_TUNING, 5).colonists.map((c) => c.job)).toEqual(
      rolledCast(5).map((c) => c.job),
    );
    expect(initialState(ROLLED_TUNING, 6).colonists.map((c) => c.job)).not.toEqual(
      initialState(ROLLED_TUNING, 5).colonists.map((c) => c.job),
    );
  });

  it('holds every tick/day invariant over a 30-day game and is same-seed deterministic', () => {
    const run = () =>
      runGame({ seed: 11, policy: competentPolicy, days: 30, tuning: ROLLED_TUNING });
    const report = run();
    expect(report.outcome).toBe('survived');
    expect(run()).toEqual(report);
  });
});

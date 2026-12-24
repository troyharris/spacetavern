import { describe, expect, it } from 'vitest';
import { effectiveImportance, rankHotMemories } from './memory.js';

describe('effectiveImportance decay table', () => {
  it('importance 5 never decays', () => {
    for (const age of [0, 60, 365, 100000]) expect(effectiveImportance(5, age)).toBe(5);
  });

  // [importance, days per lost point]
  it.each([
    [4, 60],
    [3, 30],
    [2, 14],
    [1, 7],
  ])('importance %i loses one point every %i days, floor 0, at every boundary', (imp, period) => {
    for (let lost = 0; lost <= imp + 1; lost++) {
      const expected = Math.max(0, imp - lost);
      expect(effectiveImportance(imp, lost * period)).toBe(expected);
      expect(effectiveImportance(imp, lost * period + period - 1)).toBe(expected);
    }
    expect(effectiveImportance(imp, period - 1)).toBe(imp);
    expect(effectiveImportance(imp, period)).toBe(imp - 1);
  });

  it('a negative age (clock skew) never raises importance', () => {
    expect(effectiveImportance(3, -10)).toBe(3);
  });
});

describe('rankHotMemories', () => {
  const m = (id: number, day: number, importance: number) => ({ id, day, importance });

  it('ranks by effective importance, then day, then id, and keeps K=5', () => {
    const ranked = rankHotMemories(
      [m(1, 10, 3), m(2, 10, 3), m(3, 11, 3), m(4, 1, 5), m(5, 10, 4), m(6, 10, 1), m(7, 10, 2)],
      11,
    );
    expect(ranked.map((r) => r.id)).toEqual([4, 5, 3, 2, 1]);
  });

  it('drops fully decayed memories and ranks by decayed (not stored) importance', () => {
    // Day 2 importance-1 is gone by day 9; a day-2 importance-4 (still 4) outranks a fresh 3.
    expect(rankHotMemories([m(1, 2, 1)], 8).map((r) => r.id)).toEqual([1]);
    expect(rankHotMemories([m(1, 2, 1)], 9)).toEqual([]);
    expect(rankHotMemories([m(1, 2, 4), m(2, 20, 3)], 21).map((r) => r.id)).toEqual([1, 2]);
    // 3 decays to 2 after 30 days, so a 2-day-old 3 beats it, and a 31-day-old 3 loses to a fresh 2... tie broken by day.
    expect(rankHotMemories([m(1, 1, 3), m(2, 31, 2)], 32).map((r) => r.id)).toEqual([2, 1]);
  });

  it('is deterministic regardless of input order', () => {
    const rows = [m(1, 5, 2), m(2, 5, 2), m(3, 6, 2), m(4, 1, 5)];
    const a = rankHotMemories(rows, 7).map((r) => r.id);
    const b = rankHotMemories([...rows].reverse(), 7).map((r) => r.id);
    expect(a).toEqual(b);
  });
});

import { describe, expect, it } from 'vitest';
import { BEAT_SEEDS, UNPROMPTED_SEED } from './beat-seeds.js';
import { TRAITS } from './traits.js';

describe('BEAT_SEEDS content rules (docs/07, Phase 4 Contract 2)', () => {
  it('has the 21 authored seeds with unique ids and none of the system seeds', () => {
    expect(BEAT_SEEDS).toHaveLength(21);
    const ids = BEAT_SEEDS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain('colony-news');
    expect(ids).not.toContain('continuing-thread');
    expect(ids).not.toContain(UNPROMPTED_SEED.id);
  });

  it('keeps the three original seeds first, in order', () => {
    expect(BEAT_SEEDS.slice(0, 3).map((s) => s.id)).toEqual([
      'confides-in-you',
      'had-too-many',
      'price-complaint',
    ]);
  });

  it('has a non-empty situation of at most 900 chars for every seed', () => {
    for (const s of BEAT_SEEDS) {
      expect(s.situation.trim().length, s.id).toBeGreaterThan(0);
      expect(s.situation.length, s.id).toBeLessThanOrEqual(900);
    }
  });

  it('gives every pair seed pair conditions and no other seed any', () => {
    for (const s of BEAT_SEEDS) {
      if (s.cast === 'pair') expect(s.pairConditions, s.id).toBeDefined();
      else expect(s.pairConditions, s.id).toBeUndefined();
    }
  });

  it('only uses traits from the curated list', () => {
    const allowed = new Set<string>(TRAITS);
    for (const s of BEAT_SEEDS) {
      const used = [...(s.castingHints.traits ?? []), ...(s.pairConditions?.traitsAny ?? [])];
      for (const t of used) expect(allowed.has(t), `${s.id}: ${t}`).toBe(true);
    }
  });

  it('has positive weights and a well-formed boost', () => {
    for (const s of BEAT_SEEDS) {
      expect(s.weight, s.id).toBeGreaterThan(0);
      if (s.colonyEventBoost) expect(s.colonyEventBoost.factor, s.id).toBeGreaterThan(1);
    }
  });

  it('matches the authored class/mode/cast table', () => {
    const row = (id: string) => {
      const s = BEAT_SEEDS.find((x) => x.id === id)!;
      return [s.class, s.mode, s.cast];
    };
    expect(row('short-on-scrip')).toEqual(['colonist_player', 'decision', 'single']);
    expect(row('health-inspector')).toEqual(['tavern_decision', 'decision', 'none']);
    expect(row('card-game')).toEqual(['tavern_decision', 'decision', 'pair']);
    expect(row('argument-flares')).toEqual(['colonist_colonist', 'window', 'pair']);
    expect(row('quiet-reconciliation')).toEqual(['colonist_colonist', 'autonomous', 'pair']);
    expect(BEAT_SEEDS.filter((s) => s.mode === 'window').map((s) => s.id)).toEqual([
      'argument-flares',
      'flirtation-across-the-bar',
      'arm-wrestling',
    ]);
  });

  it('ends each situation with its mode instruction', () => {
    for (const s of BEAT_SEEDS) {
      const tail = s.situation.slice(-140).toLowerCase();
      if (s.mode === 'decision') expect(tail, s.id).toContain('awaiting their response');
      if (s.mode === 'autonomous') expect(tail, s.id).toMatch(/without waiting on the keeper/);
      if (s.mode === 'window') expect(tail, s.id).toMatch(/stop there/);
    }
  });
});

import { describe, expect, it } from 'vitest';
import { deriveKind, recomputeKinds } from './relationships.js';
import type { SimRelationship, SimRelationshipKind } from './types.js';

const edge = (
  source: number,
  target: number,
  affinity: number,
  kind: SimRelationshipKind = 'neutral',
): SimRelationship => ({ kindSinceDay: 0, source, target, affinity, romance: 0, note: null, kind });

describe('deriveKind thresholds and hysteresis', () => {
  it('enters friends at 40 and rivals at −40, exactly', () => {
    expect(deriveKind('neutral', [39])).toBe('neutral');
    expect(deriveKind('neutral', [40])).toBe('friends');
    expect(deriveKind('neutral', [-39])).toBe('neutral');
    expect(deriveKind('neutral', [-40])).toBe('rivals');
  });

  it('requires every governing direction to cross the threshold', () => {
    expect(deriveKind('neutral', [60, 39])).toBe('neutral');
    expect(deriveKind('neutral', [60, 40])).toBe('friends');
    expect(deriveKind('neutral', [-60, -39])).toBe('neutral');
    expect(deriveKind('neutral', [-60, 60])).toBe('neutral');
  });

  it('keeps friends/rivals until affinity falls inside ±30', () => {
    expect(deriveKind('friends', [35, 31])).toBe('friends');
    expect(deriveKind('friends', [35, 30])).toBe('friends');
    expect(deriveKind('friends', [35, 29])).toBe('neutral');
    expect(deriveKind('rivals', [-35, -30])).toBe('rivals');
    expect(deriveKind('rivals', [-35, -29])).toBe('neutral');
  });

  it('a held kind that flips to the opposite extreme re-derives instead of lingering', () => {
    expect(deriveKind('friends', [-50, -50])).toBe('rivals');
    expect(deriveKind('friends', [-35, -35])).toBe('neutral');
  });

  it('never produces Phase 4 kinds', () => {
    for (const a of [-100, -40, 0, 40, 100]) {
      expect(['neutral', 'friends', 'rivals']).toContain(deriveKind('neutral', [a, a]));
    }
  });
});

describe('recomputeKinds', () => {
  it('is symmetric: both directed edges get the same kind and each change is journaled', () => {
    const input = [edge(1, 2, 45), edge(2, 1, 50)];
    const { relationships, entries } = recomputeKinds(input);
    expect(relationships.map((r) => r.kind)).toEqual(['friends', 'friends']);
    expect(entries).toEqual([
      { type: 'relationship_kind_changed', source: 1, target: 2, from: 'neutral', to: 'friends' },
      { type: 'relationship_kind_changed', source: 2, target: 1, from: 'neutral', to: 'friends' },
    ]);
  });

  it('does not make friends from a one-sided edge or a missing reverse edge', () => {
    expect(recomputeKinds([edge(1, 2, 90)]).relationships[0]!.kind).toBe('neutral');
    expect(recomputeKinds([edge(1, 2, 90), edge(2, 1, 10)]).relationships[0]!.kind).toBe('neutral');
  });

  it('applies hysteresis across the pair and drops both edges together', () => {
    const held = [edge(1, 2, 32, 'friends'), edge(2, 1, 33, 'friends')];
    expect(recomputeKinds(held).entries).toEqual([]);
    const broken = [edge(1, 2, 32, 'friends'), edge(2, 1, 20, 'friends')];
    const { relationships, entries } = recomputeKinds(broken);
    expect(relationships.map((r) => r.kind)).toEqual(['neutral', 'neutral']);
    expect(entries).toHaveLength(2);
  });

  it('colonist→player edges use their own affinity only, with the same hysteresis', () => {
    expect(recomputeKinds([edge(3, 0, 40)]).relationships[0]!.kind).toBe('friends');
    expect(recomputeKinds([edge(3, 0, 31, 'friends')]).relationships[0]!.kind).toBe('friends');
    expect(recomputeKinds([edge(3, 0, 29, 'friends')]).relationships[0]!.kind).toBe('neutral');
    expect(recomputeKinds([edge(3, 0, -40)]).relationships[0]!.kind).toBe('rivals');
    // An unrelated player→colonist edge is never touched.
    expect(recomputeKinds([edge(0, 3, 90)]).relationships[0]!.kind).toBe('neutral');
  });

  it('does not mutate its input and returns the same objects when nothing changes', () => {
    const input = [edge(1, 2, 45), edge(2, 1, 50), edge(3, 0, 5)];
    const copy = structuredClone(input);
    const { relationships } = recomputeKinds(input);
    expect(input).toEqual(copy);
    expect(relationships[2]).toBe(input[2]);
  });
});

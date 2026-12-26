import { describe, expect, it } from 'vitest';
import { affinityWord, kindWord, moodWord, relationshipWord, renderGlimpse } from './glimpses.js';

describe('personnel words', () => {
  it('buckets mood at the documented boundaries', () => {
    expect([100, 60, 59, 20, 19, -20, -21, -60, -61].map((m) => moodWord(m))).toEqual([
      'in great spirits',
      'in great spirits',
      'in good spirits',
      'in good spirits',
      'even-keeled',
      'even-keeled',
      'in a foul mood',
      'in a foul mood',
      'in a dark place',
    ]);
  });

  it('buckets affinity toward the keeper with the brief thresholds', () => {
    expect(affinityWord(40)).toBe('warm toward you');
    expect(affinityWord(39)).toBe('neutral toward you');
    expect(affinityWord(-39)).toBe('neutral toward you');
    expect(affinityWord(-40)).toBe('cold toward you');
  });

  it('keeps the room-panel glimpse unchanged', () => {
    expect(renderGlimpse({ mood: 0, intoxication: 0 })).toBe('stone sober, even-keeled');
  });
});

describe('kindWord and relationshipWord (docs/05, docs/12)', () => {
  it('words each kind per the contract', () => {
    expect(kindWord('neutral')).toBe('');
    expect(kindWord('friends')).toBe('a friend');
    expect(kindWord('rivals')).toBe('no friend of yours');
    expect(kindWord('lovers')).toBe('your lover');
    expect(kindWord('partners')).toBe('your partner');
    expect(kindWord('estranged')).toBe('estranged from you');
  });

  it('personnel uses the romance words for the new kinds and the affinity word otherwise', () => {
    expect(relationshipWord('lovers', 50)).toBe('your lover');
    expect(relationshipWord('partners', 50)).toBe('your partner');
    expect(relationshipWord('estranged', -10)).toBe('estranged from you');
    expect(relationshipWord('friends', 45)).toBe('warm toward you');
    expect(relationshipWord('neutral', 0)).toBe('neutral toward you');
  });
});

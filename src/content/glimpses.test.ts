import { describe, expect, it } from 'vitest';
import { affinityWord, moodWord, renderGlimpse } from './glimpses.js';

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

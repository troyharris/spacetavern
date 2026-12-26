import { describe, expect, it } from 'vitest';
import { journalDayQuery, personnelColonistView, personnelResponse } from './api.js';

const file = {
  id: 1,
  name: 'Ada',
  age: 30,
  pronouns: 'she/her',
  job: 'welder',
  traits: ['stoic'],
  status: 'active',
  present: true,
  moodWord: 'even-keeled',
  bioFacts: ['Likes tea.'],
  backstory: 'A backstory.',
  relationshipToKeeper: { kind: 'neutral', word: 'neutral toward you' },
  lastSeenDay: null,
  portraitRef: null,
};

describe('personnel schemas', () => {
  it('accepts a words-only file', () => {
    expect(personnelResponse.parse({ colonists: [file] }).colonists).toHaveLength(1);
  });

  it('is strict: a stray cash, mood, affinity or diary field fails the boundary', () => {
    for (const extra of [{ cash: 5 }, { mood: 3 }, { affinity: 1 }, { diary: 'x' }]) {
      expect(personnelColonistView.safeParse({ ...file, ...extra }).success).toBe(false);
    }
    expect(
      personnelColonistView.safeParse({
        ...file,
        relationshipToKeeper: { ...file.relationshipToKeeper, affinity: 50 },
      }).success,
    ).toBe(false);
  });

  it('only a null portrait ref and a known relationship kind are valid', () => {
    expect(personnelColonistView.safeParse({ ...file, portraitRef: 'x.png' }).success).toBe(false);
    expect(
      personnelColonistView.safeParse({
        ...file,
        relationshipToKeeper: { kind: 'lovers', word: 'your lover' },
      }).success,
    ).toBe(true);
    expect(
      personnelColonistView.safeParse({
        ...file,
        relationshipToKeeper: { kind: 'married', word: 'x' },
      }).success,
    ).toBe(false);
  });
});

describe('journalDayQuery', () => {
  it('coerces integer days >= 1 and rejects the rest', () => {
    expect(journalDayQuery.parse({ day: '7' })).toEqual({ day: 7 });
    for (const day of ['0', '-1', '1.5', 'abc', undefined]) {
      expect(journalDayQuery.safeParse({ day }).success).toBe(false);
    }
  });
});

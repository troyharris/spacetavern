import { describe, expect, it } from 'vitest';
import {
  PROMPT_BUDGET_CHARS,
  PROTECTED_MEMORY_COUNT,
  trimContextToBudget,
  type TrimmableContext,
} from './budget.js';

type Mem = { text: string; importance: number; day: number };
const mem = (text: string, importance: number, day: number): Mem => ({ text, importance, day });

// Measure = total characters of everything trimmable, so each removal has a known effect.
function measure(contexts: TrimmableContext<Mem>[]): number {
  return contexts.reduce(
    (sum, c) =>
      sum +
      c.memories.reduce((n, m) => n + m.text.length, 0) +
      (c.diary
        ? c.diary.opening.length + c.diary.entries.reduce((n, e) => n + e.text.length, 0)
        : 0),
    0,
  );
}

const sample = (): TrimmableContext<Mem>[] => [
  {
    memories: [
      mem('m5', 5, 1),
      mem('m4', 4, 2),
      mem('m3', 3, 3),
      mem('m2a', 2, 4),
      mem('m1', 1, 5),
    ],
    diary: {
      opening: 'OPENING-ONE',
      entries: [
        { day: 7, text: 'late-a' },
        { day: 3, text: 'early-a' },
      ],
    },
  },
  {
    memories: [mem('n3', 3, 3), mem('n2', 2, 9), mem('n2b', 2, 4)],
    diary: { opening: 'OPENING-TWO', entries: [{ day: 5, text: 'mid-b' }] },
  },
];

describe('trimContextToBudget', () => {
  it('does nothing when the prompt already fits', () => {
    const r = trimContextToBudget(sample(), measure, 10_000);
    expect(r.fits).toBe(true);
    expect(r.trimmed).toEqual({ diaryEntries: 0, diaryOpenings: 0, memories: 0 });
    expect(r.contexts).toEqual(sample());
  });

  it('trims oldest diary entries first, across participants', () => {
    const total = measure(sample());
    const r = trimContextToBudget(sample(), measure, total - 1);
    expect(r.trimmed).toEqual({ diaryEntries: 1, diaryOpenings: 0, memories: 0 });
    expect(r.contexts[0]!.diary!.entries.map((e) => e.text)).toEqual(['late-a']); // day 3 went
    expect(r.contexts[1]!.diary!.entries).toHaveLength(1);
  });

  it('then diary openings, then low-importance memories beyond the top three', () => {
    const noEntries = sample().map((c) => ({ ...c, diary: { ...c.diary!, entries: [] } }));
    const afterEntries = measure(noEntries);
    const r1 = trimContextToBudget(sample(), measure, afterEntries - 1);
    expect(r1.trimmed.diaryEntries).toBe(3);
    expect(r1.trimmed.diaryOpenings).toBe(1);
    expect(r1.contexts[0]!.diary!.opening).toBe('');
    expect(r1.contexts[1]!.diary!.opening).toBe('OPENING-TWO');

    const noDiary = noEntries.map((c) => ({ ...c, diary: null }));
    const r2 = trimContextToBudget(sample(), measure, measure(noDiary) - 1);
    expect(r2.trimmed).toEqual({ diaryEntries: 3, diaryOpenings: 2, memories: 1 });
    // The lowest-importance trimmable memory (importance 1, beyond top 3) is the one that went.
    expect(r2.contexts[0]!.memories.map((m) => m.text)).toEqual(['m5', 'm4', 'm3', 'm2a']);
  });

  it('never trims the protected top memories, and reports when it cannot fit', () => {
    const r = trimContextToBudget(sample(), measure, 0);
    expect(r.fits).toBe(false);
    for (const c of r.contexts) {
      expect(c.memories.length).toBeLessThanOrEqual(PROTECTED_MEMORY_COUNT);
    }
    expect(r.contexts[0]!.memories.map((m) => m.text)).toEqual(['m5', 'm4', 'm3']);
    expect(r.contexts[1]!.memories.map((m) => m.text)).toEqual(['n3', 'n2', 'n2b']);
    expect(r.contexts.every((c) => c.diary!.entries.length === 0 && c.diary!.opening === '')).toBe(
      true,
    );
  });

  it('trims lowest importance first, then oldest, then later participant', () => {
    const ctx: TrimmableContext<Mem>[] = [
      {
        memories: [mem('a1', 5, 1), mem('a2', 5, 1), mem('a3', 5, 1), mem('a4', 2, 8)],
        diary: null,
      },
      {
        memories: [mem('b1', 5, 1), mem('b2', 5, 1), mem('b3', 5, 1), mem('b4', 2, 8)],
        diary: null,
      },
    ];
    const r = trimContextToBudget(ctx, measure, measure(ctx) - 1);
    expect(r.contexts[0]!.memories).toHaveLength(4);
    expect(r.contexts[1]!.memories).toHaveLength(3); // tie → later participant
  });

  it('does not mutate its input', () => {
    const input = sample();
    trimContextToBudget(input, measure, 0);
    expect(input).toEqual(sample());
  });
});

describe('PROMPT_BUDGET_CHARS', () => {
  it('matches the contract table', () => {
    expect(PROMPT_BUDGET_CHARS).toEqual({
      narrate_beat: 16_000,
      resolve_player_action: 16_000,
      daily_summary: 14_000,
      generate_colonist: 8_000,
      compress_diary: 8_000,
    });
  });
});

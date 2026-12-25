import { describe, expect, it } from 'vitest';
import { DIARY_KEEP_RECENT_WORDS, DIARY_MAX_WORDS } from '../content/tuning.js';
import type { JournalPayload } from '../shared/journal.js';
import { PROMPT_BUDGET_CHARS } from './budget.js';
import {
  applyDiaryCompression,
  compressDiaryUserPrompt,
  countWords,
  dailySummaryUserPrompt,
  diaryEligibleColonists,
  diaryOverflows,
  diaryWordCount,
  planDiaryCompression,
  validateCompressDiary,
  validateDailySummary,
} from './diary.js';

const COLONISTS = [1, 2, 3, 4, 5, 6].map((id) => ({ id, name: `C${id}` }));
const row = (payload: JournalPayload) => ({ payload });
const words = (n: number) => Array.from({ length: n }, () => 'w').join(' ');

describe('diaryEligibleColonists', () => {
  it('lists every kind of activity once, sorted by id, excluding the player and the inactive', () => {
    const rows = [
      row({ type: 'colonist_arrived', colonistId: 5, name: 'C5' }),
      row({ type: 'colonist_turned_away', colonistId: 3, name: 'C3' }),
      row({ type: 'drink_ordered', colonistId: 2, name: 'C2', item: 'swill', price: 5 }),
      row({ type: 'stock_out', colonistId: 4, name: 'C4', item: 'swill', itemName: 'Swill' }),
      row({ type: 'beat_created', beatId: 1, seedId: 's', participants: [1] }),
      row({ type: 'memory_added', colonistId: 5, day: 1, text: 't', importance: 2, tags: [] }),
      row({
        type: 'effect_applied',
        effect: {
          type: 'relationship_delta',
          source: 3,
          target: 0,
          dimension: 'affinity',
          amount: 4,
        },
        effectsVersion: 'effects/v1',
      }),
      // departures alone are not activity; unknown ids are ignored
      row({ type: 'colonist_departed', colonistId: 6, name: 'C6' }),
      row({ type: 'colonist_arrived', colonistId: 99, name: 'Ghost' }),
    ];
    expect(diaryEligibleColonists(rows, COLONISTS).map((c) => c.id)).toEqual([1, 2, 3, 4, 5]);
  });

  it('counts each effect target (both ends of an edge, money, followup participants)', () => {
    const effect = (e: unknown): { payload: JournalPayload } =>
      row({ type: 'effect_applied', effect: e as never, effectsVersion: 'effects/v1' });
    const rows = [
      effect({
        type: 'relationship_delta',
        source: 1,
        target: 2,
        dimension: 'affinity',
        amount: 1,
      }),
      effect({ type: 'money_delta', entity: 'colonist', colonistId: 3, amount: 1 }),
      effect({ type: 'money_delta', entity: 'tavern', colonistId: null, amount: 1 }),
      effect({
        type: 'schedule_followup',
        hint: 'h',
        participants: [4],
        earliestDay: 2,
        expiresDay: null,
      }),
      effect({ type: 'reputation_delta', amount: 1 }),
    ];
    expect(diaryEligibleColonists(rows, COLONISTS).map((c) => c.id)).toEqual([1, 2, 3, 4]);
    expect(diaryEligibleColonists([], COLONISTS)).toEqual([]);
  });
});

describe('validateDailySummary (diary-line ladder)', () => {
  const eligible = COLONISTS.slice(0, 4);
  const body = (diaryLines: unknown, extra: object = {}) =>
    JSON.stringify({ narration: 'A day.', effects: [], diaryLines, ...extra });

  it('accepts valid lines, and a response with no lines at all', () => {
    const ok = validateDailySummary(
      body([
        { colonistId: 1, text: 'I poured.' },
        { colonistId: 2, text: 'I drank.' },
      ]),
      eligible,
    );
    expect(ok).toMatchObject({ outcome: 'ok', narration: 'A day.', rejected: [] });
    expect(ok.outcome === 'ok' && ok.lines).toHaveLength(2);
    expect(validateDailySummary(body([]), eligible)).toMatchObject({ outcome: 'ok', lines: [] });
    // `diaryLines` omitted entirely (older fixtures) is the same as none.
    expect(validateDailySummary('{"narration":"A day."}', eligible)).toMatchObject({
      outcome: 'ok',
      lines: [],
    });
  });

  it('drops an unknown colonist id but keeps the rest (1 of 3 invalid)', () => {
    const r = validateDailySummary(
      body([
        { colonistId: 1, text: 'a' },
        { colonistId: 2, text: 'b' },
        { colonistId: 77, text: 'c' },
      ]),
      eligible,
    );
    expect(r).toMatchObject({
      outcome: 'ok',
      rejected: [{ colonistId: 77, reason: 'unknown_colonist' }],
    });
    expect(r.outcome === 'ok' && r.lines.map((l) => l.colonistId)).toEqual([1, 2]);
  });

  it('keeps the first line of a duplicated colonist and rejects the rest', () => {
    const r = validateDailySummary(
      body([
        { colonistId: 1, text: 'first' },
        { colonistId: 2, text: 'x' },
        { colonistId: 3, text: 'y' },
        { colonistId: 1, text: 'second' },
      ]),
      eligible,
    );
    expect(r).toMatchObject({ outcome: 'ok', rejected: [{ colonistId: 1, reason: 'duplicate' }] });
    expect(r.outcome === 'ok' && r.lines.find((l) => l.colonistId === 1)?.text).toBe('first');
  });

  it('rejects oversized (> 280 chars), empty, and malformed lines; 280 exactly is fine', () => {
    const r = validateDailySummary(
      body([
        { colonistId: 1, text: 'x'.repeat(280) },
        { colonistId: 2, text: 'ok' },
        { colonistId: 3, text: 'ok' },
        { colonistId: 4, text: 'x'.repeat(281) },
      ]),
      eligible,
    );
    expect(r).toMatchObject({ outcome: 'ok', rejected: [{ colonistId: 4, reason: 'oversized' }] });
    const mixed = validateDailySummary(
      body([
        { colonistId: 1, text: 'a' },
        { colonistId: 2, text: 'b' },
        { colonistId: 3, text: '   ' },
        { colonistId: 'four', text: 'c' },
        'not an object',
      ]),
      eligible,
    );
    expect(mixed.outcome).toBe('failed'); // 3 of 5 invalid
  });

  it('fails the whole response only when MORE than half the supplied lines are invalid', () => {
    const half = validateDailySummary(
      body([
        { colonistId: 1, text: 'a' },
        { colonistId: 99, text: 'b' },
      ]),
      eligible,
    );
    expect(half.outcome).toBe('ok'); // exactly 50% is tolerated
    const majority = validateDailySummary(
      body([
        { colonistId: 1, text: 'a' },
        { colonistId: 98, text: 'b' },
        { colonistId: 99, text: 'c' },
      ]),
      eligible,
    );
    expect(majority).toMatchObject({ outcome: 'failed' });
    // Lines supplied for nobody (empty eligible list) are all invalid.
    expect(validateDailySummary(body([{ colonistId: 1, text: 'a' }]), []).outcome).toBe('failed');
  });

  it('fails on bad envelopes: not JSON, no narration, oversize narration, non-array lines', () => {
    expect(validateDailySummary('nope', eligible).outcome).toBe('failed');
    expect(validateDailySummary('[]', eligible).outcome).toBe('failed');
    expect(validateDailySummary(body([], { narration: '  ' }), eligible).outcome).toBe('failed');
    expect(validateDailySummary(body([], { narration: 'x'.repeat(1601) }), eligible).outcome).toBe(
      'failed',
    );
    expect(validateDailySummary(body('lines'), eligible).outcome).toBe('failed');
  });

  it('tolerates a code fence and ignores proposed effects (this task never changes state)', () => {
    const fenced =
      '```json\n' + body([{ colonistId: 1, text: 'a' }], { effects: [{ x: 1 }] }) + '\n```';
    expect(validateDailySummary(fenced, eligible)).toMatchObject({ outcome: 'ok' });
  });
});

describe('diary size and compression planning', () => {
  const entry = (day: number, n = 50) => ({ day, text: words(n) });

  it('counts words and flags overflow strictly above DIARY_MAX_WORDS', () => {
    expect(countWords('  a  b\nc ')).toBe(3);
    expect(countWords('')).toBe(0);
    const atLimit = { opening: '', entries: [entry(1, DIARY_MAX_WORDS)] };
    expect(diaryOverflows(atLimit)).toBe(false);
    const over = { opening: 'x', entries: [entry(1, DIARY_MAX_WORDS)] };
    expect(diaryWordCount(over)).toBe(DIARY_MAX_WORDS + 1);
    expect(diaryOverflows(over)).toBe(true);
  });

  it('keeps the newest entries within 400 words and compresses everything older', () => {
    // 17 entries of 50 words = 850 words; the newest 8 (400 words) stay.
    const entries = Array.from({ length: 17 }, (_, i) => entry(i + 1));
    const plan = planDiaryCompression(7, { opening: '', entries })!;
    expect(plan.colonistId).toBe(7);
    expect(plan.entriesToCompress.map((e) => e.day)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(plan.throughDay).toBe(9);
    const kept = entries.slice(plan.entriesToCompress.length);
    expect(kept.reduce((n, e) => n + countWords(e.text), 0)).toBeLessThanOrEqual(
      DIARY_KEEP_RECENT_WORDS,
    );
    // One more entry would have broken the keep-recent bound.
    expect(countWords(entries[8]!.text) + 400).toBeGreaterThan(400);
  });

  it('carries the earlier opening, and returns null when nothing is compressible', () => {
    const entries = Array.from({ length: 17 }, (_, i) => entry(i + 1));
    expect(planDiaryCompression(1, { opening: 'Before.', entries })!.openingBefore).toBe('Before.');
    expect(planDiaryCompression(1, { opening: '', entries: [entry(1, 100)] })).toBeNull();
    expect(planDiaryCompression(1, { opening: 'only opening', entries: [] })).toBeNull();
  });

  it('takes only the oldest entries that fit the compress_diary prompt budget', () => {
    // 60 entries of 280 chars is a long backlog (as after repeated failures).
    const entries = Array.from({ length: 60 }, (_, i) => ({
      day: i + 1,
      text: 'x '.repeat(140).trim(),
    }));
    const plan = planDiaryCompression(1, { opening: 'o'.repeat(900), entries })!;
    expect(compressDiaryUserPrompt(plan).length).toBeLessThanOrEqual(
      PROMPT_BUDGET_CHARS.compress_diary,
    );
    expect(plan.entriesToCompress[0]!.day).toBe(1);
    expect(plan.throughDay).toBe(plan.entriesToCompress.at(-1)!.day);
    expect(plan.entriesToCompress.length).toBeLessThan(60);
  });

  it('keeps the daily_summary prompt for 25 diary colonists far under budget', () => {
    const roster = Array.from({ length: 25 }, (_, i) => ({
      id: i + 1,
      name: 'A Fairly Long Name',
    }));
    const prompt = dailySummaryUserPrompt('x'.repeat(10_000), roster);
    expect(prompt.length).toBeLessThanOrEqual(PROMPT_BUDGET_CHARS.daily_summary);
  });
});

describe('applyDiaryCompression (idempotent)', () => {
  const diary = {
    opening: 'old',
    entries: [1, 2, 3, 4].map((d) => ({ day: d, text: `d${d}` })),
    compressedThroughDay: 0,
  };

  it('replaces the opening, drops entries through the day, and advances the marker', () => {
    expect(applyDiaryCompression(diary, 2, 'new')).toEqual({
      opening: 'new',
      entries: [
        { day: 3, text: 'd3' },
        { day: 4, text: 'd4' },
      ],
      compressedThroughDay: 2,
    });
  });

  it('is a no-op once compressed through that day (or later), and never mutates its input', () => {
    const once = applyDiaryCompression(diary, 2, 'new')!;
    expect(applyDiaryCompression(once, 2, 'again')).toBeNull();
    expect(applyDiaryCompression(once, 1, 'again')).toBeNull();
    expect(applyDiaryCompression(once, 3, 'later')!.entries).toEqual([{ day: 4, text: 'd4' }]);
    expect(diary.entries).toHaveLength(4);
  });
});

describe('validateCompressDiary', () => {
  it('accepts an opening up to 900 chars and rejects empty, oversize, extra keys, and junk', () => {
    expect(validateCompressDiary('{"opening":"Early days."}')).toEqual({
      outcome: 'ok',
      opening: 'Early days.',
    });
    expect(validateCompressDiary(JSON.stringify({ opening: 'x'.repeat(900) })).outcome).toBe('ok');
    expect(validateCompressDiary(JSON.stringify({ opening: 'x'.repeat(901) })).outcome).toBe(
      'failed',
    );
    expect(validateCompressDiary('{"opening":"  "}').outcome).toBe('failed');
    expect(validateCompressDiary('{"opening":"a","extra":1}').outcome).toBe('failed');
    expect(validateCompressDiary('{"opening":3}').outcome).toBe('failed');
    expect(validateCompressDiary('nope').outcome).toBe('failed');
  });
});

import { describe, expect, it } from 'vitest';
import { renderJournalLine } from '../content/templates.js';
import type { JournalPayload } from '../shared/journal.js';
import { PROMPT_BUDGET_CHARS } from './budget.js';
import { buildDaySlice, type DaySliceRow } from './daySlice.js';

const row = (tick: number, payload: JournalPayload): DaySliceRow => ({ day: 4, tick, payload });
const arrived = (id: number, name: string, tick: number) =>
  row(tick, { type: 'colonist_arrived', colonistId: id, name });
const departed = (id: number, name: string, tick: number) =>
  row(tick, { type: 'colonist_departed', colonistId: id, name });
const drink = (id: number, name: string, tick: number) =>
  row(tick, { type: 'drink_ordered', colonistId: id, name, item: 'swill', price: 4 });

describe('buildDaySlice — turned away', () => {
  it('tallies colonist_turned_away into the colonist line', () => {
    const rows = [
      row(1, { type: 'colonist_turned_away', colonistId: 3, name: 'Voss' }),
      row(2, { type: 'colonist_turned_away', colonistId: 3, name: 'Voss' }),
      arrived(3, 'Voss', 3),
    ];
    expect(buildDaySlice(rows, 7)).toBe('Voss: arrived 1×, turned away 2×');
  });
});

describe('buildDaySlice', () => {
  it('collapses routine traffic to exactly one tally line per colonist', () => {
    const rows = [
      arrived(1, 'Okafor', 1),
      drink(1, 'Okafor', 1),
      departed(1, 'Okafor', 2),
      arrived(1, 'Okafor', 3),
      drink(1, 'Okafor', 3),
      drink(1, 'Okafor', 4),
      departed(1, 'Okafor', 5),
      arrived(1, 'Okafor', 6),
      drink(1, 'Okafor', 6),
      drink(1, 'Okafor', 7),
      drink(1, 'Okafor', 7),
      arrived(2, 'Dmitri', 2),
      drink(2, 'Dmitri', 2),
    ];
    expect(buildDaySlice(rows, 7).split('\n')).toEqual([
      'Okafor: arrived 3×, departed 2×, 6 drinks',
      'Dmitri: arrived 1×, 1 drink',
    ]);
  });

  it('keeps beat, summary, ledger, economy, and stock-out lines verbatim, in order', () => {
    const verbatim: JournalPayload[] = [
      { type: 'day_opened', day: 4 },
      { type: 'beat_opened', beatId: 1, narration: 'Okafor leans in.', source: 'ai' },
      { type: 'player_acted', beatId: 1, text: 'I pour her a drink.' },
      {
        type: 'beat_resolved',
        beatId: 1,
        narration: 'She laughs.',
        stance: 'played',
        source: 'ai',
      },
      { type: 'stock_out', colonistId: 2, name: 'Dmitri', item: 'swill', itemName: 'cheap swill' },
      {
        type: 'menu_prices_set',
        day: 4,
        changes: [{ itemKey: 'swill', from: 4, to: 5 }],
      },
      { type: 'day_summary', day: 3, text: 'Yesterday was quiet.', source: 'ai' },
    ];
    const rows = [
      row(1, verbatim[0]!),
      arrived(1, 'Okafor', 1),
      ...verbatim.slice(1, 4).map((p, i) => row(2 + i, p)),
      ...verbatim.slice(4).map((p, i) => row(6 + i, p)),
    ];
    const lines = buildDaySlice(rows, 7).split('\n');
    const expected = rows
      .filter((r) => !r.payload.type.startsWith('colonist_'))
      .map((r) => renderJournalLine(r.payload, { seed: 7, day: r.day, tick: r.tick }));
    for (const text of expected.filter((t) => t.length > 0)) expect(lines).toContain(text);
    // Order: verbatim lines keep journal order; the tally sits where Okafor first appeared.
    expect(lines[0]).toBe('Day 4 begins.');
    expect(lines[1]).toBe('Okafor: arrived 1×');
    expect(lines[2]).toBe('Okafor leans in.');
  });

  it('drops internal bookkeeping entries (rendered as empty)', () => {
    const rows = [
      row(1, {
        type: 'relationship_kind_changed',
        source: 1,
        target: 0,
        from: 'neutral',
        to: 'friends',
      }),
      row(1, { type: 'memory_added', colonistId: 1, day: 4, text: 'x', importance: 3, tags: [] }),
    ];
    expect(buildDaySlice(rows, 7)).toBe('');
  });

  it('keeps a worst-case 25-colonist day (12 seats, every seat dry) inside the daily_summary budget', () => {
    const rows: DaySliceRow[] = [];
    for (let tick = 1; tick <= 8; tick++) {
      // At most 12 colonists can be seated at once; rotate through all 25 across the evening.
      for (let seat = 0; seat < 12; seat++) {
        const id = ((tick * 12 + seat) % 25) + 1;
        const name = `Colonist${id}`;
        rows.push(arrived(id, name, tick), drink(id, name, tick), departed(id, name, tick));
        rows.push(
          row(tick, {
            type: 'stock_out',
            colonistId: id,
            name,
            item: 'swill',
            itemName: 'cheap swill',
          }),
        );
      }
    }
    const slice = buildDaySlice(rows, 7);
    const tallyLines = slice.split('\n').filter((l) => /^Colonist\d+: arrived/.test(l));
    expect(tallyLines).toHaveLength(25);
    expect(`Today's journal:\n${slice}`.length).toBeLessThan(PROMPT_BUDGET_CHARS.daily_summary);
  });
});

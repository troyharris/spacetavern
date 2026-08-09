import { describe, expect, it } from 'vitest';
import { pickAmbientLine } from './ambient.js';
import { renderJournalLine, type RenderContext } from './templates.js';

const ctx = (tick: number): RenderContext => ({ seed: 41, day: 1, tick });

describe('ambient presentation variety', () => {
  it('does not repeat an ambient line during an eight-tick evening', () => {
    const lines = Array.from({ length: 8 }, (_, index) => pickAmbientLine(41, 1, index + 1));
    expect(new Set(lines).size).toBe(lines.length);
  });

  it('is deterministic for the same game, day, and tick', () => {
    expect(pickAmbientLine(41, 2, 3)).toBe(pickAmbientLine(41, 2, 3));
  });
});

describe('routine event presentation variety', () => {
  it.each(['colonist_arrived', 'colonist_departed'] as const)(
    'varies %s phrasing across the slice cast in one tick',
    (type) => {
      const lines = Array.from({ length: 5 }, (_, index) =>
        renderJournalLine({ type, colonistId: index + 1, name: 'SAME NAME' }, ctx(3)),
      );
      expect(new Set(lines).size).toBe(lines.length);
    },
  );

  it('varies repeated departures by the same colonist across nearby ticks', () => {
    const lines = [1, 2, 3].map((tick) =>
      renderJournalLine({ type: 'colonist_departed', colonistId: 2, name: 'Dmitri' }, ctx(tick)),
    );
    expect(new Set(lines).size).toBe(lines.length);
  });

  it('renders the same event identically when revisited', () => {
    const payload = {
      type: 'drink_ordered' as const,
      colonistId: 3,
      name: 'Chen',
      item: 'swill',
      price: 4,
    };
    expect(renderJournalLine(payload, ctx(4))).toBe(renderJournalLine(payload, ctx(4)));
  });
});

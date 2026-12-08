import { describe, expect, it } from 'vitest';
import { journalPayload } from '../shared/journal.js';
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
      itemName: 'cheap swill',
      price: 4,
      unitCost: 2,
    };
    expect(renderJournalLine(payload, ctx(4))).toBe(renderJournalLine(payload, ctx(4)));
  });

  it('renders a finite-stock failure in fiction', () => {
    const text = renderJournalLine(
      {
        type: 'stock_out',
        colonistId: 2,
        name: 'Dmitri',
        item: 'lager',
        itemName: 'standard lager',
      },
      ctx(3),
    );
    expect(text).toContain('Dmitri');
    expect(text).toContain('standard lager');
  });

  it('keeps old drink rows without Phase 2 item facts readable', () => {
    const payload = journalPayload.parse({
      type: 'drink_ordered',
      colonistId: 1,
      name: 'Okafor',
      item: 'swill',
      price: 4,
    });
    expect(renderJournalLine(payload, ctx(2))).toContain('swill');
  });

  it('keeps legacy day_completed rows readable beside the complete ledger closure', () => {
    expect(
      renderJournalLine({ type: 'day_completed', day: 1, drinksSold: 4, revenue: 16 }, ctx(8)),
    ).toContain('4 drinks poured, 16 scrip');

    expect(
      renderJournalLine(
        {
          type: 'day_ledger_closed',
          day: 1,
          openingCash: 200,
          salesRevenue: 40,
          drinksSold: 10,
          costOfGoods: 12,
          restockSpend: 7,
          upkeep: 18,
          otherIncome: 3,
          otherExpense: 6,
          closingCash: 212,
          wageIndex: 1,
          supplyCostIndex: 1,
          paydayTotal: 0,
        },
        ctx(8),
      ),
    ).toContain('opening cash 200; sales 40 from 10 drinks');
  });

  it('renders between-days plan and receipt records with their exact quotes', () => {
    expect(
      renderJournalLine(
        {
          type: 'menu_prices_set',
          day: 2,
          changes: [{ itemKey: 'imported_spirit', from: 10, to: 12 }],
        },
        ctx(0),
      ),
    ).toContain('imported spirit 10 → 12');
    expect(
      renderJournalLine(
        {
          type: 'restock_order_set',
          day: 2,
          lines: [{ itemKey: 'lager', quantity: 2, unitCost: 4, total: 8 }],
        },
        ctx(0),
      ),
    ).toContain('2 lager at 4 each (8)');
    expect(
      renderJournalLine(
        {
          type: 'restock_arrived',
          day: 2,
          lines: [{ itemKey: 'lager', quantity: 2, unitCost: 4, total: 8 }],
          total: 8,
        },
        ctx(0),
      ),
    ).toContain('8 scrip paid');
  });
});

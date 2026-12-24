import { renderJournalLine } from '../content/templates.js';
import type { JournalPayload } from '../shared/journal.js';

// The day slice fed to `daily_summary` (docs/09, Phase 3 contract 7). Routine room traffic is
// collapsed to one tally line per colonist so the prompt stays bounded at 25 colonists; every
// other line (ticks, beats, summaries, ledger, economy, stock-outs) is kept verbatim. Pure:
// the caller supplies the day's parsed journal rows in journal order.

export interface DaySliceRow {
  day: number;
  tick: number;
  payload: JournalPayload;
}

interface Tally {
  name: string;
  arrived: number;
  departed: number;
  turnedAway: number;
  drinks: number;
}

function tallyText(t: Tally): string {
  const parts: string[] = [];
  if (t.arrived > 0) parts.push(`arrived ${t.arrived}×`);
  if (t.departed > 0) parts.push(`departed ${t.departed}×`);
  if (t.turnedAway > 0) parts.push(`turned away ${t.turnedAway}×`);
  if (t.drinks > 0) parts.push(`${t.drinks} ${t.drinks === 1 ? 'drink' : 'drinks'}`);
  return `${t.name}: ${parts.join(', ')}`;
}

export function buildDaySlice(rows: DaySliceRow[], seed: number): string {
  const tallies = new Map<number, Tally>();
  // One slot per output line; a tally's slot is where its colonist's first routine event fell.
  const slots: (string | { tally: number })[] = [];

  const tallyFor = (colonistId: number, name: string): Tally => {
    let t = tallies.get(colonistId);
    if (!t) {
      t = { name, arrived: 0, departed: 0, turnedAway: 0, drinks: 0 };
      tallies.set(colonistId, t);
      slots.push({ tally: colonistId });
    }
    return t;
  };

  for (const row of rows) {
    const { payload } = row;
    switch (payload.type) {
      case 'colonist_arrived':
        tallyFor(payload.colonistId, payload.name).arrived++;
        break;
      case 'colonist_departed':
        tallyFor(payload.colonistId, payload.name).departed++;
        break;
      case 'colonist_turned_away':
        tallyFor(payload.colonistId, payload.name).turnedAway++;
        break;
      case 'drink_ordered':
        tallyFor(payload.colonistId, payload.name).drinks++;
        break;
      default: {
        // Internal audit-trail entries render as '' (docs/09 unresolved) and are dropped.
        const text = renderJournalLine(payload, { seed, day: row.day, tick: row.tick });
        if (text.length > 0) slots.push(text);
      }
    }
  }

  return slots
    .map((slot) => (typeof slot === 'string' ? slot : tallyText(tallies.get(slot.tally)!)))
    .join('\n');
}

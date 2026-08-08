import type { JournalPayload } from '../shared/journal.js';
import { hashPick, pickAmbientLine } from './ambient.js';
import { CURRENCY_NAME } from './tuning.js';

// Journal type -> log-line template. Rendering happens server-side; the UI stays dumb and
// renders whatever text it's given (docs/11: ui imports shared only, no game rules client-side).

export interface RenderContext {
  seed: number;
  day: number;
  tick: number;
}

function formatClock(tick: number): string {
  // 8-tick evening, 16:00-24:00 colony time (docs/02 assumption).
  const hour = 16 + (tick - 1);
  return `${String(hour).padStart(2, '0')}:00`;
}

const DRINK_ORDER_LINES: string[] = [
  '{name} slides {price} {currency} across the bar for a glass of swill.',
  '{name} counts out {price} {currency} and knocks back a swill.',
  '{name} taps the counter twice — the usual — and pays {price} {currency}.',
  '{name} orders without a word, drops {price} {currency}, drinks fast.',
];

function renderDrinkOrdered(
  payload: Extract<JournalPayload, { type: 'drink_ordered' }>,
  ctx: RenderContext,
): string {
  const template = hashPick(
    DRINK_ORDER_LINES,
    ctx.seed,
    'drink',
    ctx.day,
    ctx.tick,
    payload.colonistId,
  );
  return template
    .replaceAll('{name}', payload.name)
    .replaceAll('{price}', String(payload.price))
    .replaceAll('{currency}', CURRENCY_NAME);
}

export function renderJournalLine(payload: JournalPayload, ctx: RenderContext): string {
  switch (payload.type) {
    case 'game_created':
      return `Terminal online. ${payload.name}.`;
    case 'tick_advanced': {
      const clock = `— ${formatClock(payload.tick)} —`;
      const ambient = pickAmbientLine(ctx.seed, payload.day, payload.tick);
      return `${clock}\n${ambient}`;
    }
    case 'colonist_arrived':
      return `${payload.name} pushes through the airlock door.`;
    case 'colonist_departed':
      return `${payload.name} heads out into the cold.`;
    case 'drink_ordered':
      return renderDrinkOrdered(payload, ctx);
    case 'day_completed':
      return `Day ${payload.day} closes out: ${payload.drinksSold} drinks poured, ${payload.revenue} ${CURRENCY_NAME} in the till.`;
    // Successful story prose is always AI-authored (docs/09).
    case 'beat_opened':
      return payload.narration;
    case 'player_acted':
      return `> ${payload.text}`;
    case 'beat_resolved':
      return payload.narration;
    case 'beat_resolution_failed':
      return payload.narration;
    case 'day_summary':
      return payload.text;
    case 'day_opened':
      return `Day ${payload.day} begins.`;
    // Internal bookkeeping entries — never surfaced to the player (docs/09 unresolved, leaning:
    // never; docs/07 "evening ends without firing" is a scheduling event, not a scene). The
    // server (Chunk 6) filters these out of the player-visible log entirely rather than sending
    // blank lines; this case only keeps the switch exhaustive for callers iterating every row.
    case 'effect_applied':
    case 'effect_rejected':
    case 'validation_clamped':
    case 'memory_added':
    case 'followup_scheduled':
    case 'beat_created':
    case 'beat_expired':
    case 'ai_task_failed':
      return '';
  }
}

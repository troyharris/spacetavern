import type { JournalPayload } from '../shared/journal.js';

// Journal type -> log-line template. Rendering happens server-side; the UI stays dumb and
// renders whatever text it's given (docs/11: ui imports shared only, no game rules client-side).

function formatClock(tick: number): string {
  // 8-tick evening, 16:00-24:00 colony time (docs/02 assumption).
  const hour = 16 + (tick - 1);
  return `${String(hour).padStart(2, '0')}:00`;
}

export function renderJournalLine(payload: JournalPayload): string {
  switch (payload.type) {
    case 'game_created':
      return `Terminal online. ${payload.name}.`;
    case 'tick_advanced':
      return `— ${formatClock(payload.tick)} —`;
    case 'colonist_arrived':
      return `${payload.name} pushes through the airlock door.`;
    case 'colonist_departed':
      return `${payload.name} heads out into the cold.`;
  }
}

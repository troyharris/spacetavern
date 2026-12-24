import type { AiTaskRequest } from '../ai/client.js';

// Test/dev fixture responder for `generate_colonist` (docs/13 layers 2-3: network-free). Reads the
// slots and colonist ids out of the real prompt so names stay unique across batches without any
// shared state: colonist #N becomes "Colonist <letter N>" (A..Y).

const SLOT_LINE = /Slot (\d+) \(colonist #(\d+)\)/g;

export function fixtureColonistName(id: number): string {
  return `Colonist ${String.fromCharCode(64 + id)}`;
}

export function fixtureBackstory(words = 90): string {
  return Array.from({ length: words }, () => 'word').join(' ');
}

/** A valid batch response for the slots named in `request.user`. */
export function fixtureCastBatchResponse(request: AiTaskRequest): string {
  const slots = [...request.user.matchAll(SLOT_LINE)].map((m) => ({
    slot: Number(m[1]),
    id: Number(m[2]),
  }));
  return JSON.stringify({
    colonists: slots.map(({ slot, id }) => ({
      slot,
      nameCandidates: [fixtureColonistName(id)],
      backstory: fixtureBackstory(),
      bioFacts: [`Fact one about ${id}.`, `Fact two about ${id}.`],
    })),
  });
}

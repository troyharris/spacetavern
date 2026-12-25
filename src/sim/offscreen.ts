// Off-screen daily step (docs/03, Phase 3 contract 3). Pure: consumes only the `'offscreen'`
// RNG stream, never touches tavern cash, never mutates its input.
import type { Rng } from './rng.js';
import type { SimColonist, SimJournalEntry, SimRelationship } from './types.js';
import {
  AFFINITY_MAX,
  AFFINITY_MIN,
  COPRESENCE_AFFINITY_GAIN,
  COPRESENCE_MIN_SHARED_TICKS,
  COWORK_AFFINITY_GAIN,
  COWORK_CHANCE,
  MOOD_MAX,
  MOOD_MIN,
  OFFSCREEN_DECAY_BAND,
  OFFSCREEN_DRIFT_CEILING,
  OFFSCREEN_MOOD_SWING,
  OFFSCREEN_PAYDAY_MOOD_BONUS,
  OFFSCREEN_TRAIT_MOOD_BIAS,
} from './tuning.js';

type OffscreenEntry = Extract<SimJournalEntry, { type: 'offscreen_day_simulated' }>;
type RelationshipShift = OffscreenEntry['relationshipShifts'][number];

export const OFFSCREEN_STREAM = 'offscreen';

export interface OffscreenResult {
  colonists: SimColonist[];
  relationships: SimRelationship[];
  entry: OffscreenEntry;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function runOffscreenDay(
  day: number,
  colonistsIn: SimColonist[],
  relationshipsIn: SimRelationship[],
  payday: boolean,
  rng: Rng,
): OffscreenResult {
  const copies = colonistsIn.map((c) => ({ ...c }));
  const colonists = [...copies].sort((a, b) => a.id - b.id); // draw order; output keeps input order
  const relationships = relationshipsIn.map((r) => ({ ...r }));
  const byKey = new Map<string, SimRelationship>();
  for (const r of relationships) byKey.set(`${r.source}>${r.target}`, r);

  // 1. Mood — one draw per colonist in id order.
  const moodShifts: OffscreenEntry['moodShifts'] = [];
  for (const colonist of colonists) {
    const r = rng.next(OFFSCREEN_STREAM);
    let bias = 0;
    for (const trait of colonist.traits) bias += OFFSCREEN_TRAIT_MOOD_BIAS[trait] ?? 0;
    const swing = Math.round((r * 2 - 1) * OFFSCREEN_MOOD_SWING) + 0; // + 0 normalizes -0
    const from = colonist.mood;
    const to = clamp(
      from + swing + bias + (payday ? OFFSCREEN_PAYDAY_MOOD_BONUS : 0),
      MOOD_MIN,
      MOOD_MAX,
    );
    colonist.mood = to;
    if (to !== from) moodShifts.push({ colonistId: colonist.id, from, to });
  }

  const shifts: RelationshipShift[] = [];
  const gained = new Set<string>();

  function gain(source: number, target: number, amount: number, reason: 'copresence' | 'cowork') {
    const key = `${source}>${target}`;
    let edge = byKey.get(key);
    if (!edge) {
      edge = {
        source,
        target,
        affinity: 0,
        romance: 0,
        note: null,
        kind: 'neutral',
        kindSinceDay: 0,
      };
      byKey.set(key, edge);
      relationships.push(edge);
    }
    // Drift never lifts an edge above the ceiling and never touches one already above it.
    if (edge.affinity >= OFFSCREEN_DRIFT_CEILING) return;
    const from = edge.affinity;
    const to = clamp(Math.min(OFFSCREEN_DRIFT_CEILING, from + amount), AFFINITY_MIN, AFFINITY_MAX);
    if (to === from) return;
    edge.affinity = to;
    gained.add(key);
    shifts.push({ source, target, from, to, reason });
  }

  // 2. Co-presence — unordered pairs sharing ≥ 2 present ticks.
  for (let i = 0; i < colonists.length; i++) {
    for (let j = i + 1; j < colonists.length; j++) {
      const a = colonists[i]!;
      const b = colonists[j]!;
      const bTicks = new Set(b.presentTicksToday);
      let shared = 0;
      for (const t of a.presentTicksToday) if (bTicks.has(t)) shared++;
      if (shared < COPRESENCE_MIN_SHARED_TICKS) continue;
      gain(a.id, b.id, COPRESENCE_AFFINITY_GAIN, 'copresence');
      gain(b.id, a.id, COPRESENCE_AFFINITY_GAIN, 'copresence');
    }
  }

  // 3. Co-work — one draw per same-job pair in (a < b) order.
  for (let i = 0; i < colonists.length; i++) {
    for (let j = i + 1; j < colonists.length; j++) {
      const a = colonists[i]!;
      const b = colonists[j]!;
      if (a.job !== b.job) continue;
      if (rng.next(OFFSCREEN_STREAM) >= COWORK_CHANCE) continue;
      gain(a.id, b.id, COWORK_AFFINITY_GAIN, 'cowork');
      gain(b.id, a.id, COWORK_AFFINITY_GAIN, 'cowork');
    }
  }

  // 4. Decay — colonist↔colonist edges in the weak band that gained nothing today.
  for (const edge of relationships) {
    if (edge.source === 0 || edge.target === 0) continue;
    const magnitude = Math.abs(edge.affinity);
    if (magnitude === 0 || magnitude > OFFSCREEN_DECAY_BAND) continue;
    if (gained.has(`${edge.source}>${edge.target}`)) continue;
    const from = edge.affinity;
    const to = from > 0 ? from - 1 : from + 1;
    edge.affinity = to;
    shifts.push({ source: edge.source, target: edge.target, from, to, reason: 'decay' });
  }

  // 6. Clear the presence log (kind recomputation is the caller's: it owns the journal order).
  for (const colonist of colonists) colonist.presentTicksToday = [];

  return {
    colonists: copies,
    relationships,
    entry: { type: 'offscreen_day_simulated', day, moodShifts, relationshipShifts: shifts },
  };
}

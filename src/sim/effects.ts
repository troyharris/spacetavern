// The pure effect reducer (docs/09 step 5 "Apply"). sim/ imports nothing outside src/sim/
// (docs/11) — `SimJournalEntry`/`SimRelationship`/`SimState` are imported type-only from
// ./types.js, which in turn imports `SimEffect` type-only from here (erased at compile time,
// no runtime cycle).
import type { SimJournalEntry, SimRelationship, SimState } from './types.js';
import {
  AFFINITY_MAX,
  AFFINITY_MIN,
  BIO_FACTS_CAP,
  MOOD_MAX,
  MOOD_MIN,
  REPUTATION_MAX,
  REPUTATION_MIN,
  ROMANCE_MAX,
  ROMANCE_MIN,
} from './tuning.js';

// Mirrors src/shared/effects.ts's zod-inferred `Effect` union field-for-field (sim/ can't
// import shared/ — docs/11). The narrator (Chunk 4) converts validated shared Effects into
// this shape before calling applyEffects; keep the two in sync when the vocabulary changes.
export type SimEffect =
  | {
      type: 'relationship_delta';
      source: number;
      target: number;
      dimension: 'affinity' | 'romance';
      amount: number;
    }
  | { type: 'mood_delta'; colonistId: number; amount: number }
  | { type: 'add_memory'; colonistId: number; text: string; importance: number; tags: string[] }
  | { type: 'update_bio_fact'; colonistId: number; op: 'add' | 'remove'; text: string }
  | { type: 'update_relationship_note'; source: number; target: number; text: string }
  | { type: 'colonist_leaves_tavern'; colonistId: number }
  | {
      type: 'money_delta';
      entity: 'tavern' | 'colonist';
      colonistId: number | null;
      amount: number;
    }
  | { type: 'inventory_delta'; itemKey: string; amount: number }
  | { type: 'reputation_delta'; amount: number }
  | {
      type: 'schedule_followup';
      hint: string;
      participants: number[];
      earliestDay: number;
      expiresDay: number | null;
    };

// Mirrors src/shared/effects.ts's EFFECTS_VERSION — duplicated because sim/ can't import
// shared/. Bump both together when the vocabulary changes.
const EFFECTS_VERSION = 'effects/v1';

export interface ApplyEffectsResult {
  state: SimState;
  entries: SimJournalEntry[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Sparse edges (docs/05/10) — returns the (possibly extended) array and the touched index. */
function findOrCreateRelationship(
  relationships: SimRelationship[],
  source: number,
  target: number,
): { relationships: SimRelationship[]; index: number } {
  const index = relationships.findIndex((r) => r.source === source && r.target === target);
  if (index >= 0) return { relationships, index };
  const next = [...relationships, { source, target, affinity: 0, romance: 0, note: null }];
  return { relationships: next, index: next.length - 1 };
}

// Applies already-validated effects (docs/09 step 5 "Apply"; the narrator's validation ladder,
// Chunk 2c, is what gets an effect here at all). Defensively clamps to the sim's *authoritative*
// state bounds (mood/affinity/romance/reputation ranges, colonist-cash floor) — a second,
// independent clamp layer from the narrator's AI-facing *delta-magnitude* caps (docs/09 table);
// the two protect different things and both matter. Copy-then-modify throughout (docs/03: sim
// never mutates input state).
export function applyEffects(state: SimState, effects: SimEffect[]): ApplyEffectsResult {
  const colonists = state.colonists.map((c) => ({
    ...c,
    traits: [...c.traits],
    bioFacts: [...c.bioFacts],
  }));
  let relationships = state.relationships.map((r) => ({ ...r }));
  let tavern = { ...state.tavern };
  const entries: SimJournalEntry[] = [];

  const colonistIndex = (id: number): number => colonists.findIndex((c) => c.id === id);

  for (const effect of effects) {
    switch (effect.type) {
      case 'relationship_delta': {
        const found = findOrCreateRelationship(relationships, effect.source, effect.target);
        relationships = found.relationships;
        const rel = relationships[found.index]!;
        relationships[found.index] =
          effect.dimension === 'affinity'
            ? { ...rel, affinity: clamp(rel.affinity + effect.amount, AFFINITY_MIN, AFFINITY_MAX) }
            : { ...rel, romance: clamp(rel.romance + effect.amount, ROMANCE_MIN, ROMANCE_MAX) };
        break;
      }
      case 'mood_delta': {
        const i = colonistIndex(effect.colonistId);
        if (i < 0) break;
        colonists[i] = {
          ...colonists[i]!,
          mood: clamp(colonists[i]!.mood + effect.amount, MOOD_MIN, MOOD_MAX),
        };
        break;
      }
      case 'add_memory': {
        // Memories aren't part of SimState (docs/10: the store holds them, keyed by colonist);
        // journaled for the orchestrator to persist into the memories table.
        entries.push({
          type: 'memory_added',
          colonistId: effect.colonistId,
          day: state.day,
          text: effect.text,
          importance: effect.importance,
          tags: effect.tags,
        });
        break;
      }
      case 'update_bio_fact': {
        const i = colonistIndex(effect.colonistId);
        if (i < 0) break;
        const colonist = colonists[i]!;
        if (effect.op === 'add') {
          if (
            !colonist.bioFacts.includes(effect.text) &&
            colonist.bioFacts.length < BIO_FACTS_CAP
          ) {
            colonists[i] = { ...colonist, bioFacts: [...colonist.bioFacts, effect.text] };
          }
        } else {
          colonists[i] = {
            ...colonist,
            bioFacts: colonist.bioFacts.filter((f) => f !== effect.text),
          };
        }
        break;
      }
      case 'update_relationship_note': {
        const found = findOrCreateRelationship(relationships, effect.source, effect.target);
        relationships = found.relationships;
        relationships[found.index] = { ...relationships[found.index]!, note: effect.text };
        break;
      }
      case 'colonist_leaves_tavern': {
        const i = colonistIndex(effect.colonistId);
        if (i < 0) break;
        colonists[i] = { ...colonists[i]!, present: false, departsAfterTick: null };
        break;
      }
      case 'money_delta': {
        if (effect.entity === 'tavern') {
          tavern = { ...tavern, cash: tavern.cash + effect.amount };
        } else if (effect.colonistId !== null) {
          const i = colonistIndex(effect.colonistId);
          if (i < 0) break;
          // docs/09: "cannot force negative colonist cash".
          colonists[i] = {
            ...colonists[i]!,
            cash: Math.max(0, colonists[i]!.cash + effect.amount),
          };
        }
        break;
      }
      case 'inventory_delta': {
        // Stock is infinite at slice (docs/06) — nothing to touch yet. Still journaled via
        // effect_applied below so the audit trail is complete once stock tracking lands.
        break;
      }
      case 'reputation_delta': {
        tavern = {
          ...tavern,
          reputation: clamp(tavern.reputation + effect.amount, REPUTATION_MIN, REPUTATION_MAX),
        };
        break;
      }
      case 'schedule_followup': {
        // Not part of SimState either (docs/10: followups table); journaled for the
        // orchestrator to persist. Never scheduled into a beat at slice (see plan decision #7).
        entries.push({
          type: 'followup_scheduled',
          hint: effect.hint,
          participants: effect.participants,
          earliestDay: effect.earliestDay,
          expiresDay: effect.expiresDay,
        });
        break;
      }
    }
    entries.push({ type: 'effect_applied', effect, effectsVersion: EFFECTS_VERSION });
  }

  return {
    state: { ...state, colonists, relationships, tavern },
    entries,
  };
}

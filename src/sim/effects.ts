// The pure effect reducer (docs/09 step 5 "Apply"). sim/ imports nothing outside src/sim/
// (docs/11) — `SimJournalEntry`/`SimRelationship`/`SimState` are imported type-only from
// ./types.js, which in turn imports `SimEffect` type-only from here (erased at compile time,
// no runtime cycle).
import type {
  SimJournalEntry,
  SimMenuItem,
  SimRelationship,
  SimRelationshipStep,
  SimState,
} from './types.js';
import { effectiveUnitCost } from './tick.js';
import { applyRelationshipStep, recomputeKinds } from './relationships.js';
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
      type: 'relationship_step';
      source: number;
      target: number;
      step: SimRelationshipStep;
    }
  | {
      type: 'schedule_followup';
      hint: string;
      participants: number[];
      earliestDay: number;
      expiresDay: number | null;
    };

// Mirrors src/shared/effects.ts's EFFECTS_VERSION — duplicated because sim/ can't import
// shared/. Bump both together when the vocabulary changes.
const EFFECTS_VERSION = 'effects/v2';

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
  const next = [
    ...relationships,
    {
      source,
      target,
      affinity: 0,
      romance: 0,
      note: null,
      kind: 'neutral' as const,
      kindSinceDay: 0,
    },
  ];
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
  const menu: SimMenuItem[] = state.menu.map((m) => ({ ...m }));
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
          // docs/06: tavern money effects feed other income/expense, never sales revenue.
          tavern = {
            ...tavern,
            cash: tavern.cash + effect.amount,
            otherIncomeToday: tavern.otherIncomeToday + Math.max(0, effect.amount),
            otherExpenseToday: tavern.otherExpenseToday + Math.max(0, -effect.amount),
          };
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
        // docs/06 + docs/09: negative deltas consume only available stock and add actual
        // replacement cost to COGS (no revenue, no cash); positive deltas add units at no cost.
        // An unknown item is a no-op (the narrator drops it earlier when it knows the menu).
        const i = menu.findIndex((m) => m.key === effect.itemKey);
        if (i < 0) break;
        const item = menu[i]!;
        const unitCost = effectiveUnitCost(item, state.economy.supplyCostIndex);
        let applied: number;
        if (effect.amount >= 0) {
          applied = effect.amount;
        } else {
          // null stock is a tolerated legacy row (infinite): the request applies in full.
          applied = 0 - Math.min(-effect.amount, item.stock ?? -effect.amount); // 0 - x avoids -0
        }
        if (item.stock !== null) menu[i] = { ...item, stock: item.stock + applied };
        const costOfGoods = applied < 0 ? -applied * unitCost : 0;
        tavern = { ...tavern, costOfGoodsToday: tavern.costOfGoodsToday + costOfGoods };
        entries.push({
          type: 'inventory_adjusted',
          itemKey: effect.itemKey,
          requested: effect.amount,
          applied,
          unitCost,
          costOfGoods,
          source: effect,
        });
        break;
      }
      case 'reputation_delta': {
        tavern = {
          ...tavern,
          reputation: clamp(tavern.reputation + effect.amount, REPUTATION_MIN, REPUTATION_MAX),
        };
        break;
      }
      case 'relationship_step': {
        // Gated milestone (docs/05): applied only when the sim's gates are met; a refusal is
        // journaled and is not an applied effect. Unknown colonists are ignored (validated earlier).
        const known = (id: number): boolean => id === 0 || colonistIndex(id) >= 0;
        if (effect.source === effect.target || !known(effect.source) || !known(effect.target)) {
          continue;
        }
        const stepped = applyRelationshipStep(
          { day: state.day, relationships },
          effect.source,
          effect.target,
          effect.step,
        );
        relationships = stepped.relationships;
        entries.push(...stepped.entries);
        if (!stepped.accepted) continue;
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

  // Kinds are sim-derived (docs/05): recompute once after the whole batch, journaling changes.
  const kinds = recomputeKinds(relationships, state.day);
  entries.push(...kinds.entries);

  return {
    state: { ...state, colonists, relationships: kinds.relationships, tavern, menu },
    entries,
  };
}

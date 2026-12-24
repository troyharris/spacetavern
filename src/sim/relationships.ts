// Relationship kinds (docs/05, Phase 3 contract 4). Pure: derives `neutral | friends | rivals`
// from affinity with hysteresis. The AI cannot set a kind; the sim recomputes it after
// `applyEffects` (and, from Step 3, after the off-screen step). Richer kinds are Phase 4.
import type { SimJournalEntry, SimRelationship, SimRelationshipKind } from './types.js';
import { KIND_ENTER_THRESHOLD, KIND_KEEP_THRESHOLD } from './tuning.js';

/** The player pseudo-colonist id in relationship edges (mirrors shared PLAYER_ID; sim imports nothing). */
const PLAYER_EDGE_ID = 0;

function enterKind(affinities: number[]): SimRelationshipKind {
  if (affinities.every((a) => a >= KIND_ENTER_THRESHOLD)) return 'friends';
  if (affinities.every((a) => a <= -KIND_ENTER_THRESHOLD)) return 'rivals';
  return 'neutral';
}

/**
 * Derive a kind from the affinities that govern it: both directions for colonist↔colonist,
 * only the colonist's own for colonist→player. An existing `friends` is kept while every
 * affinity stays ≥ 30 (and `rivals` while every one stays ≤ −30); otherwise the kind is
 * re-derived from the entry thresholds (±40), which is `neutral` unless the edge jumped past
 * the opposite threshold.
 */
export function deriveKind(
  current: SimRelationshipKind,
  affinities: number[],
): SimRelationshipKind {
  if (current === 'friends' && affinities.every((a) => a >= KIND_KEEP_THRESHOLD)) return 'friends';
  if (current === 'rivals' && affinities.every((a) => a <= -KIND_KEEP_THRESHOLD)) return 'rivals';
  return enterKind(affinities);
}

export interface KindRecomputeResult {
  relationships: SimRelationship[];
  entries: SimJournalEntry[];
}

/**
 * Recompute every edge's kind. Returns new edges (input untouched) plus one
 * `relationship_kind_changed` bookkeeping entry per changed directed edge, in edge order.
 * Edges from the player and kinds Phase 3 never produces are left as they are.
 */
export function recomputeKinds(relationships: SimRelationship[]): KindRecomputeResult {
  const byKey = new Map<string, SimRelationship>();
  for (const r of relationships) byKey.set(`${r.source}>${r.target}`, r);

  const entries: SimJournalEntry[] = [];
  const next = relationships.map((rel) => {
    if (rel.source === PLAYER_EDGE_ID) return rel;
    if (rel.kind !== 'neutral' && rel.kind !== 'friends' && rel.kind !== 'rivals') return rel;

    let kind: SimRelationshipKind;
    if (rel.target === PLAYER_EDGE_ID) {
      kind = deriveKind(rel.kind, [rel.affinity]);
    } else {
      const reverse = byKey.get(`${rel.target}>${rel.source}`);
      // Symmetric: both edges decide from the same shared state, whichever edge we are on.
      const shared =
        rel.kind !== 'neutral'
          ? rel.kind
          : reverse && reverse.kind !== 'neutral'
            ? reverse.kind
            : 'neutral';
      kind = deriveKind(shared, [rel.affinity, reverse?.affinity ?? 0]);
    }
    if (kind === rel.kind) return rel;
    entries.push({
      type: 'relationship_kind_changed',
      source: rel.source,
      target: rel.target,
      from: rel.kind,
      to: kind,
    });
    return { ...rel, kind };
  });
  return { relationships: next, entries };
}

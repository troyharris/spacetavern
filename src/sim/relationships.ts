// Relationship kinds (docs/05, Phase 3 contract 4 + Phase 4 contract 5). Pure: derives
// `neutral | friends | rivals` from affinity with hysteresis, holds `lovers | partners` while the
// governing edges stay warm, and applies the gated `relationship_step`. The AI cannot set a kind
// directly; the sim recomputes it after `applyEffects` and after the off-screen step.
import type {
  SimJournalEntry,
  SimRelationship,
  SimRelationshipKind,
  SimRelationshipStep,
  SimStepRefusal,
} from './types.js';
import {
  COMMITTED_KEEP_MIN_AFFINITY,
  COMMITTED_KEEP_MIN_ROMANCE,
  KIND_ENTER_THRESHOLD,
  KIND_KEEP_THRESHOLD,
  LOVERS_MIN_AFFINITY,
  LOVERS_MIN_ROMANCE,
  PARTNERS_MIN_AFFINITY,
  PARTNERS_MIN_DAYS_AS_LOVERS,
  PARTNERS_MIN_ROMANCE,
} from './tuning.js';

/** The player pseudo-colonist id in relationship edges (mirrors shared PLAYER_ID; sim imports nothing). */
const PLAYER_EDGE_ID = 0;

/** Every step, in the order briefs list them. */
export const RELATIONSHIP_STEPS: readonly SimRelationshipStep[] = [
  'become_lovers',
  'become_partners',
  'separate',
];

function isCommitted(kind: SimRelationshipKind): boolean {
  return kind === 'lovers' || kind === 'partners';
}

function enterKind(affinities: number[]): SimRelationshipKind {
  if (affinities.every((a) => a >= KIND_ENTER_THRESHOLD)) return 'friends';
  if (affinities.every((a) => a <= -KIND_ENTER_THRESHOLD)) return 'rivals';
  return 'neutral';
}

/**
 * Derive a Phase 3 kind from the affinities that govern it: both directions for colonist↔colonist,
 * only the colonist's own for colonist→player. An existing `friends` is kept while every
 * affinity stays ≥ 30 (and `rivals` while every one stays ≤ −30); otherwise the kind is
 * re-derived from the entry thresholds (±40), which is `neutral` unless the edge jumped past
 * the opposite threshold. Never produces `lovers`, `partners`, or `estranged`.
 */
export function deriveKind(
  current: SimRelationshipKind,
  affinities: number[],
): SimRelationshipKind {
  if (current === 'friends' && affinities.every((a) => a >= KIND_KEEP_THRESHOLD)) return 'friends';
  if (current === 'rivals' && affinities.every((a) => a <= -KIND_KEEP_THRESHOLD)) return 'rivals';
  return enterKind(affinities);
}

interface GoverningValues {
  affinity: number;
  romance: number;
}

/**
 * Derivation v2 (docs/05): `lovers`/`partners` hold while every governing edge has affinity ≥ 0
 * and romance ≥ 30, else they become `estranged`; `estranged` is sticky and only becomes `rivals`
 * (every governing affinity ≤ −40); the Phase 3 kinds follow `deriveKind` unchanged.
 */
export function deriveKindV2(
  current: SimRelationshipKind,
  governing: GoverningValues[],
): SimRelationshipKind {
  if (isCommitted(current)) {
    const held = governing.every(
      (g) => g.affinity >= COMMITTED_KEEP_MIN_AFFINITY && g.romance >= COMMITTED_KEEP_MIN_ROMANCE,
    );
    return held ? current : 'estranged';
  }
  if (current === 'estranged') {
    return governing.every((g) => g.affinity <= -KIND_ENTER_THRESHOLD) ? 'rivals' : 'estranged';
  }
  return deriveKind(
    current,
    governing.map((g) => g.affinity),
  );
}

// ---------------------------------------------------------------------------------------------
// relationship_step (docs/05): gates, availability, and application
// ---------------------------------------------------------------------------------------------

const NO_EDGE: GoverningValues = { affinity: 0, romance: 0 };

function directed(
  relationships: SimRelationship[],
  source: number,
  target: number,
): SimRelationship | undefined {
  return relationships.find((r) => r.source === source && r.target === target);
}

/** Orders a keeper pair as (colonist, player); a colonist pair keeps the order given. */
function normalizePair(a: number, b: number): { first: number; second: number; keeper: boolean } {
  if (a === PLAYER_EDGE_ID) return { first: b, second: a, keeper: true };
  return { first: a, second: b, keeper: b === PLAYER_EDGE_ID };
}

/**
 * The edges whose numbers gate a step: both directions for a colonist pair, only colonist→player
 * for a keeper pair (the keeper's intent is the action itself). A missing edge reads as 0/0.
 */
function governingEdges(
  relationships: SimRelationship[],
  a: number,
  b: number,
): (SimRelationship | undefined)[] {
  const pair = normalizePair(a, b);
  if (pair.keeper) return [directed(relationships, pair.first, PLAYER_EDGE_ID)];
  return [directed(relationships, a, b), directed(relationships, b, a)];
}

/** The pair's current kind: the colonist→player edge, or the first non-neutral colonist edge. */
function pairKind(relationships: SimRelationship[], a: number, b: number): SimRelationshipKind {
  const pair = normalizePair(a, b);
  if (pair.keeper) return directed(relationships, pair.first, PLAYER_EDGE_ID)?.kind ?? 'neutral';
  const forward = directed(relationships, a, b)?.kind ?? 'neutral';
  return forward !== 'neutral' ? forward : (directed(relationships, b, a)?.kind ?? 'neutral');
}

/** True when `person` already has a lovers/partners edge with anyone other than `other`. */
function committedElsewhere(
  relationships: SimRelationship[],
  person: number,
  other: number,
): boolean {
  return relationships.some(
    (r) =>
      isCommitted(r.kind) &&
      ((r.source === person && r.target !== other) || (r.target === person && r.source !== other)),
  );
}

/** Why a step would be refused right now, or null when its gates are met. */
export function relationshipStepRefusal(
  state: { day: number; relationships: SimRelationship[] },
  a: number,
  b: number,
  step: SimRelationshipStep,
): SimStepRefusal | null {
  const { day, relationships } = state;
  const kind = pairKind(relationships, a, b);
  const governing = governingEdges(relationships, a, b).map((e) => e ?? NO_EDGE);

  if (step === 'separate') return isCommitted(kind) ? null : 'wrong_kind';

  if (step === 'become_lovers') {
    if (kind !== 'neutral' && kind !== 'friends' && kind !== 'estranged') return 'wrong_kind';
    if (committedElsewhere(relationships, a, b) || committedElsewhere(relationships, b, a)) {
      return 'already_committed';
    }
    const met = governing.every(
      (g) => g.romance >= LOVERS_MIN_ROMANCE && g.affinity >= LOVERS_MIN_AFFINITY,
    );
    return met ? null : 'thresholds';
  }

  // become_partners
  if (kind !== 'lovers') return 'wrong_kind';
  const met = governing.every(
    (g) => g.romance >= PARTNERS_MIN_ROMANCE && g.affinity >= PARTNERS_MIN_AFFINITY,
  );
  if (!met) return 'thresholds';
  const since = Math.max(...governingEdges(relationships, a, b).map((e) => e?.kindSinceDay ?? 0));
  return day - since >= PARTNERS_MIN_DAYS_AS_LOVERS ? null : 'too_soon';
}

/**
 * The steps whose gates are met right now for a pair, in `RELATIONSHIP_STEPS` order. Briefs list
 * only these, so the narration and the sim agree (docs/05).
 */
export function availableRelationshipSteps(
  state: { day: number; relationships: SimRelationship[] },
  a: number,
  b: number,
): SimRelationshipStep[] {
  if (a === b) return [];
  return RELATIONSHIP_STEPS.filter((step) => relationshipStepRefusal(state, a, b, step) === null);
}

export interface StepResult {
  relationships: SimRelationship[];
  entries: SimJournalEntry[];
}

/**
 * Apply one `relationship_step`: refused (journaling `relationship_step_refused`, state untouched)
 * or accepted (the new kind written to every directed edge of the pair that exists, creating the
 * colonist→player edge for a keeper pair, `kindSinceDay` = today, one `relationship_kind_changed`
 * per changed edge with `cause: 'step'`). Returns `accepted` so the caller knows whether to
 * journal `effect_applied`.
 */
export function applyRelationshipStep(
  state: { day: number; relationships: SimRelationship[] },
  source: number,
  target: number,
  step: SimRelationshipStep,
): StepResult & { accepted: boolean } {
  const refusal = relationshipStepRefusal(state, source, target, step);
  if (refusal !== null) {
    return {
      accepted: false,
      relationships: state.relationships,
      entries: [{ type: 'relationship_step_refused', source, target, step, reason: refusal }],
    };
  }

  const newKind: SimRelationshipKind =
    step === 'become_lovers' ? 'lovers' : step === 'become_partners' ? 'partners' : 'estranged';
  let relationships = state.relationships.map((r) => ({ ...r }));
  const pair = normalizePair(source, target);
  if (pair.keeper && !directed(relationships, pair.first, PLAYER_EDGE_ID)) {
    relationships = [
      ...relationships,
      {
        source: pair.first,
        target: PLAYER_EDGE_ID,
        affinity: 0,
        romance: 0,
        note: null,
        kind: 'neutral',
        kindSinceDay: 0,
      },
    ];
  }

  const pairEdges: [number, number][] = pair.keeper
    ? [
        [pair.first, PLAYER_EDGE_ID],
        [PLAYER_EDGE_ID, pair.first],
      ]
    : [
        [source, target],
        [target, source],
      ];
  const entries: SimJournalEntry[] = [];
  relationships = relationships.map((r) => {
    if (!pairEdges.some(([s, t]) => s === r.source && t === r.target)) return r;
    if (r.kind === newKind) return r;
    entries.push({
      type: 'relationship_kind_changed',
      source: r.source,
      target: r.target,
      from: r.kind,
      to: newKind,
      cause: 'step',
    });
    return { ...r, kind: newKind, kindSinceDay: state.day };
  });
  return { accepted: true, relationships, entries };
}

export interface KindRecomputeResult {
  relationships: SimRelationship[];
  entries: SimJournalEntry[];
}

/**
 * Recompute every edge's kind (derivation v2). Returns new edges (input untouched) plus one
 * `relationship_kind_changed` bookkeeping entry (`cause: 'derived'`) per changed directed edge, in
 * edge order; a changed edge's `kindSinceDay` becomes `day`. Edges from the player are left alone
 * unless they hold a v2 kind, in which case they mirror the colonist→player edge.
 */
export function recomputeKinds(relationships: SimRelationship[], day: number): KindRecomputeResult {
  const byKey = new Map<string, SimRelationship>();
  for (const r of relationships) byKey.set(`${r.source}>${r.target}`, r);

  const nextKind = new Map<SimRelationship, SimRelationshipKind>();
  for (const rel of relationships) {
    if (rel.source === PLAYER_EDGE_ID) continue;
    let kind: SimRelationshipKind;
    if (rel.target === PLAYER_EDGE_ID) {
      kind = deriveKindV2(rel.kind, [rel]);
    } else {
      const reverse = byKey.get(`${rel.target}>${rel.source}`);
      // Symmetric: both edges decide from the same shared state, whichever edge we are on.
      const shared =
        rel.kind !== 'neutral'
          ? rel.kind
          : reverse && reverse.kind !== 'neutral'
            ? reverse.kind
            : 'neutral';
      kind = deriveKindV2(shared, [rel, reverse ?? NO_EDGE]);
    }
    nextKind.set(rel, kind);
  }
  for (const rel of relationships) {
    if (rel.source !== PLAYER_EDGE_ID) continue;
    const reverse = byKey.get(`${rel.target}>${rel.source}`);
    const reverseKind = reverse ? (nextKind.get(reverse) ?? reverse.kind) : null;
    const v2 = isCommitted(rel.kind) || rel.kind === 'estranged';
    nextKind.set(rel, v2 && reverseKind !== null ? reverseKind : rel.kind);
  }

  const entries: SimJournalEntry[] = [];
  const next = relationships.map((rel) => {
    const kind = nextKind.get(rel) ?? rel.kind;
    if (kind === rel.kind) return rel;
    entries.push({
      type: 'relationship_kind_changed',
      source: rel.source,
      target: rel.target,
      from: rel.kind,
      to: kind,
      cause: 'derived',
    });
    return { ...rel, kind, kindSinceDay: day };
  });
  return { relationships: next, entries };
}

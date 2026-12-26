import { describe, expect, it } from 'vitest';
import {
  applyRelationshipStep,
  availableRelationshipSteps,
  deriveKind,
  deriveKindV2,
  recomputeKinds,
} from './relationships.js';
import type { SimRelationship, SimRelationshipKind } from './types.js';

const TODAY = 20;
const derive = (rels: SimRelationship[]) => recomputeKinds(rels, TODAY);

const edge = (
  source: number,
  target: number,
  affinity: number,
  kind: SimRelationshipKind = 'neutral',
): SimRelationship => ({ kindSinceDay: 0, source, target, affinity, romance: 0, note: null, kind });

describe('deriveKind thresholds and hysteresis', () => {
  it('enters friends at 40 and rivals at −40, exactly', () => {
    expect(deriveKind('neutral', [39])).toBe('neutral');
    expect(deriveKind('neutral', [40])).toBe('friends');
    expect(deriveKind('neutral', [-39])).toBe('neutral');
    expect(deriveKind('neutral', [-40])).toBe('rivals');
  });

  it('requires every governing direction to cross the threshold', () => {
    expect(deriveKind('neutral', [60, 39])).toBe('neutral');
    expect(deriveKind('neutral', [60, 40])).toBe('friends');
    expect(deriveKind('neutral', [-60, -39])).toBe('neutral');
    expect(deriveKind('neutral', [-60, 60])).toBe('neutral');
  });

  it('keeps friends/rivals until affinity falls inside ±30', () => {
    expect(deriveKind('friends', [35, 31])).toBe('friends');
    expect(deriveKind('friends', [35, 30])).toBe('friends');
    expect(deriveKind('friends', [35, 29])).toBe('neutral');
    expect(deriveKind('rivals', [-35, -30])).toBe('rivals');
    expect(deriveKind('rivals', [-35, -29])).toBe('neutral');
  });

  it('a held kind that flips to the opposite extreme re-derives instead of lingering', () => {
    expect(deriveKind('friends', [-50, -50])).toBe('rivals');
    expect(deriveKind('friends', [-35, -35])).toBe('neutral');
  });

  it('never produces Phase 4 kinds', () => {
    for (const a of [-100, -40, 0, 40, 100]) {
      expect(['neutral', 'friends', 'rivals']).toContain(deriveKind('neutral', [a, a]));
    }
  });
});

describe('recomputeKinds', () => {
  it('is symmetric: both directed edges get the same kind and each change is journaled', () => {
    const input = [edge(1, 2, 45), edge(2, 1, 50)];
    const { relationships, entries } = derive(input);
    expect(relationships.map((r) => r.kind)).toEqual(['friends', 'friends']);
    expect(entries).toEqual([
      {
        type: 'relationship_kind_changed',
        source: 1,
        target: 2,
        from: 'neutral',
        to: 'friends',
        cause: 'derived',
      },
      {
        type: 'relationship_kind_changed',
        source: 2,
        target: 1,
        from: 'neutral',
        to: 'friends',
        cause: 'derived',
      },
    ]);
  });

  it('does not make friends from a one-sided edge or a missing reverse edge', () => {
    expect(derive([edge(1, 2, 90)]).relationships[0]!.kind).toBe('neutral');
    expect(derive([edge(1, 2, 90), edge(2, 1, 10)]).relationships[0]!.kind).toBe('neutral');
  });

  it('applies hysteresis across the pair and drops both edges together', () => {
    const held = [edge(1, 2, 32, 'friends'), edge(2, 1, 33, 'friends')];
    expect(derive(held).entries).toEqual([]);
    const broken = [edge(1, 2, 32, 'friends'), edge(2, 1, 20, 'friends')];
    const { relationships, entries } = derive(broken);
    expect(relationships.map((r) => r.kind)).toEqual(['neutral', 'neutral']);
    expect(entries).toHaveLength(2);
  });

  it('colonist→player edges use their own affinity only, with the same hysteresis', () => {
    expect(derive([edge(3, 0, 40)]).relationships[0]!.kind).toBe('friends');
    expect(derive([edge(3, 0, 31, 'friends')]).relationships[0]!.kind).toBe('friends');
    expect(derive([edge(3, 0, 29, 'friends')]).relationships[0]!.kind).toBe('neutral');
    expect(derive([edge(3, 0, -40)]).relationships[0]!.kind).toBe('rivals');
    // An unrelated player→colonist edge is never touched.
    expect(derive([edge(0, 3, 90)]).relationships[0]!.kind).toBe('neutral');
  });

  it('does not mutate its input and returns the same objects when nothing changes', () => {
    const input = [edge(1, 2, 45), edge(2, 1, 50), edge(3, 0, 5)];
    const copy = structuredClone(input);
    const { relationships } = derive(input);
    expect(input).toEqual(copy);
    expect(relationships[2]).toBe(input[2]);
  });
});

// ---------------------------------------------------------------------------------------------
// Phase 4 Step 6: romance arcs (docs/05, Contract 5)
// ---------------------------------------------------------------------------------------------

const love = (
  source: number,
  target: number,
  affinity: number,
  romance: number,
  kind: SimRelationshipKind = 'neutral',
  kindSinceDay = 0,
): SimRelationship => ({ source, target, affinity, romance, note: null, kind, kindSinceDay });

const at = (relationships: SimRelationship[], day = TODAY) => ({ day, relationships });

describe('become_lovers gates (every governing edge, at the boundary)', () => {
  it('keeper pair: only the colonist→player edge governs; 50 romance / 30 affinity is enough', () => {
    expect(availableRelationshipSteps(at([love(3, 0, 30, 50)]), 3, 0)).toEqual(['become_lovers']);
    expect(availableRelationshipSteps(at([love(3, 0, 30, 49)]), 3, 0)).toEqual([]);
    expect(availableRelationshipSteps(at([love(3, 0, 29, 50)]), 3, 0)).toEqual([]);
    // The player→colonist edge never counts, and the pair argument order does not matter.
    expect(availableRelationshipSteps(at([love(3, 0, 30, 50), love(0, 3, -90, 0)]), 0, 3)).toEqual([
      'become_lovers',
    ]);
  });

  it('colonist pair: both directed edges must pass; a missing edge reads as 0/0', () => {
    const both = [love(1, 2, 30, 50), love(2, 1, 30, 50)];
    expect(availableRelationshipSteps(at(both), 1, 2)).toEqual(['become_lovers']);
    expect(availableRelationshipSteps(at([love(1, 2, 30, 50), love(2, 1, 30, 49)]), 1, 2)).toEqual(
      [],
    );
    expect(availableRelationshipSteps(at([love(1, 2, 30, 50), love(2, 1, 29, 50)]), 1, 2)).toEqual(
      [],
    );
    expect(availableRelationshipSteps(at([love(1, 2, 90, 90)]), 1, 2)).toEqual([]);
  });

  it('is allowed from neutral, friends, and estranged, but not from rivals', () => {
    for (const kind of ['neutral', 'friends', 'estranged'] as const) {
      expect(availableRelationshipSteps(at([love(3, 0, 40, 60, kind)]), 3, 0)).toContain(
        'become_lovers',
      );
    }
    const refused = applyRelationshipStep(
      at([love(3, 0, 40, 60, 'rivals')]),
      3,
      0,
      'become_lovers',
    );
    expect(refused.accepted).toBe(false);
    expect(refused.entries).toEqual([
      {
        type: 'relationship_step_refused',
        source: 3,
        target: 0,
        step: 'become_lovers',
        reason: 'wrong_kind',
      },
    ]);
  });

  it('one partner at a time, for colonists and for the keeper', () => {
    const rels = [
      love(1, 2, 60, 80, 'lovers', 3),
      love(2, 1, 60, 80, 'lovers', 3),
      love(3, 1, 60, 80),
      love(1, 3, 60, 80),
    ];
    const refused = applyRelationshipStep(at(rels), 1, 3, 'become_lovers');
    expect(refused.accepted).toBe(false);
    expect(refused.entries[0]).toMatchObject({ reason: 'already_committed' });
    // Either side being taken is enough.
    expect(availableRelationshipSteps(at(rels), 3, 1)).toEqual([]);

    // The keeper has a lover already: another colonist cannot become the keeper's lover.
    const keeper = [love(4, 0, 60, 80, 'lovers', 3), love(5, 0, 60, 80)];
    const second = applyRelationshipStep(at(keeper), 5, 0, 'become_lovers');
    expect(second.entries[0]).toMatchObject({ reason: 'already_committed' });
    // ...and a colonist who is the keeper's partner cannot take up with another colonist.
    const withColonist = [...keeper, love(5, 4, 60, 80), love(4, 5, 60, 80)];
    expect(availableRelationshipSteps(at(withColonist), 4, 5)).toEqual([]);
  });

  it('a lover may re-propose the same partner only as become_partners, not become_lovers again', () => {
    const rels = [love(3, 0, 60, 80, 'lovers', 3)];
    const again = applyRelationshipStep(at(rels), 3, 0, 'become_lovers');
    expect(again.entries[0]).toMatchObject({ reason: 'wrong_kind' });
  });
});

describe('become_partners gates', () => {
  const lovers = (since: number, affinity = 50, romance = 70) => [
    love(3, 0, affinity, romance, 'lovers', since),
  ];

  it('needs 7 days as lovers: day − kindSinceDay ≥ 7', () => {
    // Day 20: lovers since 14 is 6 days (too soon); since 13 is exactly 7 (available).
    const early = applyRelationshipStep(at(lovers(14), 20), 3, 0, 'become_partners');
    expect(early.accepted).toBe(false);
    expect(early.entries[0]).toMatchObject({ reason: 'too_soon' });
    expect(availableRelationshipSteps(at(lovers(14), 20), 3, 0)).toEqual(['separate']);
    expect(availableRelationshipSteps(at(lovers(13), 20), 3, 0)).toEqual([
      'become_partners',
      'separate',
    ]);
  });

  it('is available at exactly the thresholds: romance 70 and affinity 50', () => {
    expect(availableRelationshipSteps(at(lovers(1, 50, 70), 20), 3, 0)).toContain(
      'become_partners',
    );
  });

  it('refuses below romance 70 or affinity 50 with thresholds (before too_soon)', () => {
    expect(availableRelationshipSteps(at(lovers(1, 50, 69), 20), 3, 0)).toEqual(['separate']);
    expect(availableRelationshipSteps(at(lovers(1, 49, 70), 20), 3, 0)).toEqual(['separate']);
    const low = applyRelationshipStep(at(lovers(19, 49, 70), 20), 3, 0, 'become_partners');
    expect(low.entries[0]).toMatchObject({ reason: 'thresholds' });
  });

  it('is wrong_kind from anything but lovers', () => {
    for (const kind of ['neutral', 'friends', 'partners', 'estranged'] as const) {
      const r = applyRelationshipStep(at([love(3, 0, 90, 90, kind, 0)]), 3, 0, 'become_partners');
      expect(r.entries[0]).toMatchObject({ reason: 'wrong_kind' });
    }
  });

  it('a colonist pair measures the days from the later edge', () => {
    const rels = [love(1, 2, 60, 80, 'lovers', 5), love(2, 1, 60, 80, 'lovers', 14)];
    const r = applyRelationshipStep(at(rels, 20), 1, 2, 'become_partners');
    expect(r.entries[0]).toMatchObject({ reason: 'too_soon' });
  });
});

describe('separate', () => {
  it('has no gate from lovers or partners and is wrong_kind otherwise', () => {
    for (const kind of ['lovers', 'partners'] as const) {
      expect(availableRelationshipSteps(at([love(3, 0, -10, 0, kind)]), 3, 0)).toContain(
        'separate',
      );
    }
    for (const kind of ['neutral', 'friends', 'rivals', 'estranged'] as const) {
      const r = applyRelationshipStep(at([love(3, 0, 50, 50, kind)]), 3, 0, 'separate');
      expect(r.accepted).toBe(false);
      expect(r.entries[0]).toMatchObject({ reason: 'wrong_kind' });
    }
  });
});

describe('applyRelationshipStep', () => {
  it('writes the kind to every existing directed edge of a colonist pair, stamps kindSinceDay, journals each', () => {
    const input = [love(1, 2, 40, 60), love(2, 1, 35, 55), love(1, 9, 5, 5)];
    const copy = structuredClone(input);
    const r = applyRelationshipStep(at(input, 12), 1, 2, 'become_lovers');
    expect(input).toEqual(copy);
    expect(r.accepted).toBe(true);
    expect(r.relationships.map((e) => [e.kind, e.kindSinceDay])).toEqual([
      ['lovers', 12],
      ['lovers', 12],
      ['neutral', 0],
    ]);
    expect(r.entries).toEqual([
      {
        type: 'relationship_kind_changed',
        source: 1,
        target: 2,
        from: 'neutral',
        to: 'lovers',
        cause: 'step',
      },
      {
        type: 'relationship_kind_changed',
        source: 2,
        target: 1,
        from: 'neutral',
        to: 'lovers',
        cause: 'step',
      },
    ]);
  });

  it('a keeper pair writes colonist→player and an existing player→colonist edge, creating nothing else', () => {
    const r = applyRelationshipStep(
      at([love(3, 0, 40, 60), love(0, 3, 0, 0)], 9),
      0,
      3,
      'become_lovers',
    );
    expect(r.relationships.map((e) => e.kind)).toEqual(['lovers', 'lovers']);
    expect(r.relationships.every((e) => e.kindSinceDay === 9)).toBe(true);
  });

  it('separate lands on estranged for every edge', () => {
    const r = applyRelationshipStep(
      at([love(1, 2, 60, 80, 'partners', 3), love(2, 1, 60, 80, 'partners', 3)], 15),
      2,
      1,
      'separate',
    );
    expect(r.relationships.map((e) => e.kind)).toEqual(['estranged', 'estranged']);
    expect(
      r.entries.every((e) => e.type === 'relationship_kind_changed' && e.to === 'estranged'),
    ).toBe(true);
  });

  it('a refused step leaves the relationships untouched and journals only the refusal', () => {
    const input = [love(3, 0, 10, 10)];
    const r = applyRelationshipStep(at(input), 3, 0, 'become_lovers');
    expect(r.relationships).toBe(input);
    expect(r.entries).toEqual([
      {
        type: 'relationship_step_refused',
        source: 3,
        target: 0,
        step: 'become_lovers',
        reason: 'thresholds',
      },
    ]);
  });
});

describe('derivation v2: lovers/partners hold, estranged is sticky', () => {
  it('lovers and partners hold at affinity 0 and romance 30, and fall to estranged just below', () => {
    for (const kind of ['lovers', 'partners'] as const) {
      expect(deriveKindV2(kind, [{ affinity: 0, romance: 30 }])).toBe(kind);
      expect(deriveKindV2(kind, [{ affinity: -1, romance: 30 }])).toBe('estranged');
      expect(deriveKindV2(kind, [{ affinity: 0, romance: 29 }])).toBe('estranged');
      // Every governing edge must hold.
      expect(
        deriveKindV2(kind, [
          { affinity: 50, romance: 80 },
          { affinity: 50, romance: 29 },
        ]),
      ).toBe('estranged');
    }
  });

  it('estranged stays estranged, and becomes rivals only when every governing affinity ≤ −40', () => {
    expect(deriveKindV2('estranged', [{ affinity: 90, romance: 90 }])).toBe('estranged');
    expect(deriveKindV2('estranged', [{ affinity: -39, romance: 0 }])).toBe('estranged');
    expect(deriveKindV2('estranged', [{ affinity: -40, romance: 0 }])).toBe('rivals');
    expect(
      deriveKindV2('estranged', [
        { affinity: -40, romance: 0 },
        { affinity: -39, romance: 0 },
      ]),
    ).toBe('estranged');
  });

  it('recomputeKinds estranges a cooled colonist→player romance and stamps kindSinceDay + cause', () => {
    const { relationships, entries } = derive([love(3, 0, -5, 60, 'lovers', 2)]);
    expect(relationships[0]).toMatchObject({ kind: 'estranged', kindSinceDay: TODAY });
    expect(entries).toEqual([
      {
        type: 'relationship_kind_changed',
        source: 3,
        target: 0,
        from: 'lovers',
        to: 'estranged',
        cause: 'derived',
      },
    ]);
  });

  it('a colonist pair estranges together when either direction cools', () => {
    const { relationships } = derive([
      love(1, 2, 60, 80, 'partners', 2),
      love(2, 1, 60, 20, 'partners', 2),
    ]);
    expect(relationships.map((e) => e.kind)).toEqual(['estranged', 'estranged']);
  });

  it('estranged is sticky through recomputation even when the pair warms back up', () => {
    const rels = [love(3, 0, 90, 90, 'estranged', 4)];
    const { relationships, entries } = derive(rels);
    expect(relationships[0]).toBe(rels[0]);
    expect(entries).toEqual([]);
    // ...and only become_lovers leaves it.
    expect(availableRelationshipSteps(at(rels), 3, 0)).toEqual(['become_lovers']);
  });

  it('estranged → rivals journals a derived change', () => {
    const { relationships, entries } = derive([love(3, 0, -45, 0, 'estranged', 4)]);
    expect(relationships[0]).toMatchObject({ kind: 'rivals', kindSinceDay: TODAY });
    expect(entries[0]).toMatchObject({ from: 'estranged', to: 'rivals', cause: 'derived' });
  });

  it('a player→colonist edge holding a romance kind mirrors the colonist→player edge', () => {
    const { relationships } = derive([
      love(3, 0, -5, 60, 'lovers', 2),
      love(0, 3, 0, 0, 'lovers', 2),
    ]);
    expect(relationships.map((e) => e.kind)).toEqual(['estranged', 'estranged']);
  });

  it('Phase 3 kinds still follow the Phase 3 rules, and kindSinceDay stamps a derived friends', () => {
    const { relationships } = derive([edge(3, 0, 40)]);
    expect(relationships[0]).toMatchObject({ kind: 'friends', kindSinceDay: TODAY });
  });
});

describe('scripted arc: neutral → lovers → partners → estranged', () => {
  it('walks the whole arc with gates and journals at each transition', () => {
    let rels: SimRelationship[] = [love(3, 0, 35, 55)];
    // Day 10: lovers.
    expect(availableRelationshipSteps(at(rels, 10), 3, 0)).toEqual(['become_lovers']);
    let step = applyRelationshipStep(at(rels, 10), 3, 0, 'become_lovers');
    rels = step.relationships;
    expect(rels[0]).toMatchObject({ kind: 'lovers', kindSinceDay: 10 });

    // Day 12: too soon (and the stats are still short of the partner gates).
    rels = [{ ...rels[0]!, affinity: 55, romance: 75 }];
    step = applyRelationshipStep(at(rels, 12), 3, 0, 'become_partners');
    expect(step.entries[0]).toMatchObject({ reason: 'too_soon' });
    expect(availableRelationshipSteps(at(rels, 12), 3, 0)).toEqual(['separate']);

    // Day 17: partners.
    expect(availableRelationshipSteps(at(rels, 17), 3, 0)).toEqual(['become_partners', 'separate']);
    step = applyRelationshipStep(at(rels, 17), 3, 0, 'become_partners');
    rels = step.relationships;
    expect(rels[0]).toMatchObject({ kind: 'partners', kindSinceDay: 17 });

    // Day 25: separate.
    step = applyRelationshipStep(at(rels, 25), 3, 0, 'separate');
    rels = step.relationships;
    expect(rels[0]).toMatchObject({ kind: 'estranged', kindSinceDay: 25 });
    // A derivation pass leaves it estranged.
    expect(recomputeKinds(rels, 26).entries).toEqual([]);
  });
});

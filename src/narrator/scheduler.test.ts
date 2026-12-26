import { describe, expect, it } from 'vitest';
import { BEAT_SEEDS } from '../content/beat-seeds.js';
import { PLAYER_ID } from '../shared/constants.js';
import type { SimColonist, SimRelationship } from '../sim/types.js';
import {
  budgetForRoll,
  COLONY_NEWS_SEED_ID,
  CONTINUING_THREAD_SEED_ID,
  continuingThreadSituation,
  eligibleFollowups,
  fireProbability,
  planTickBeat,
  type FiredBeatInfo,
  type SchedulerFollowup,
  type SchedulerInput,
} from './scheduler.js';

function col(id: number, overrides: Partial<SimColonist> = {}): SimColonist {
  return {
    id,
    name: `C${id}`,
    sociability: 50,
    present: true,
    departsAfterTick: 8,
    job: 'tech',
    traits: ['stoic'],
    mood: 0,
    cash: 40,
    intoxication: 0,
    bioFacts: [],
    status: 'active',
    presentTicksToday: [],
    ...overrides,
  };
}

const room = [1, 2, 3, 4].map((id) => col(id));

function input(overrides: Partial<SchedulerInput> = {}): SchedulerInput {
  return {
    day: 1,
    tick: 4,
    windowClosing: false,
    budget: 3,
    firedToday: [],
    recentSeedIds: new Set(),
    followups: [],
    colonyEvent: null,
    presentColonists: room,
    relationships: [],
    isPayday: false,
    featured: new Map(),
    ...overrides,
  };
}

/** A roll source that records how many draws a path takes. */
function rolls(...values: number[]) {
  let n = 0;
  return {
    draw: () => values[n++] ?? 0.5,
    get count() {
      return n;
    },
  };
}

const fired = (over: Partial<FiredBeatInfo> = {}): FiredBeatInfo => ({
  seedId: 'price-complaint',
  class: 'colonist_player',
  mode: 'decision',
  tick: 2,
  ...over,
});

const followup = (over: Partial<SchedulerFollowup> = {}): SchedulerFollowup => ({
  id: 1,
  hint: 'The missing crate.',
  participants: [2],
  earliestDay: 1,
  expiresDay: 5,
  ...over,
});

describe('budgetForRoll', () => {
  it('maps 0.25 and 0.75 to the upper bucket (strict less-than)', () => {
    expect(budgetForRoll(0)).toBe(2);
    expect(budgetForRoll(0.2499)).toBe(2);
    expect(budgetForRoll(0.25)).toBe(3);
    expect(budgetForRoll(0.7499)).toBe(3);
    expect(budgetForRoll(0.75)).toBe(4);
    expect(budgetForRoll(0.9999)).toBe(4);
  });
});

describe('fireProbability', () => {
  it('is remaining / ticks left, capped at 1, and always 1 at tick 8', () => {
    expect(fireProbability(1, 2)).toBeCloseTo(1 / 7);
    expect(fireProbability(2, 4)).toBeCloseTo(2 / 5);
    expect(fireProbability(1, 8)).toBe(1);
    expect(fireProbability(4, 7)).toBe(1);
  });
});

describe('planTickBeat guards, in order, with their draw counts', () => {
  it('a closing window: no beat, no draw', () => {
    const r = rolls(0);
    expect(planTickBeat(input({ windowClosing: true }), r.draw)).toEqual({ kind: 'none' });
    expect(r.count).toBe(0);
  });

  it('before FIRST_BEAT_TICK: no beat, no draw', () => {
    const r = rolls(0);
    expect(planTickBeat(input({ tick: 1 }), r.draw).kind).toBe('none');
    expect(r.count).toBe(0);
    expect(planTickBeat(input({ tick: 2 }), rolls(0).draw).kind).toBe('fire');
  });

  it('budget spent: no beat, no draw', () => {
    const r = rolls(0);
    const spent = [fired({ tick: 2 }), fired({ tick: 3, mode: 'autonomous' }), fired({ tick: 4 })];
    expect(planTickBeat(input({ budget: 3, firedToday: spent, tick: 6 }), r.draw).kind).toBe(
      'none',
    );
    expect(r.count).toBe(0);
  });

  it('cooldown: a decision beat at tick - 1 blocks with no draw; autonomous/window do not', () => {
    const r = rolls(0);
    expect(planTickBeat(input({ firedToday: [fired({ tick: 3 })] }), r.draw).kind).toBe('none');
    expect(r.count).toBe(0);
    for (const mode of ['autonomous', 'window'] as const) {
      const out = planTickBeat(input({ firedToday: [fired({ tick: 3, mode })] }), rolls(0).draw);
      expect(out.kind).toBe('fire');
    }
    // A decision beat two ticks back is past the cooldown.
    expect(planTickBeat(input({ firedToday: [fired({ tick: 2 })] }), rolls(0).draw).kind).toBe(
      'fire',
    );
  });

  it('no candidates (empty room): no beat, no draw', () => {
    const r = rolls(0);
    expect(planTickBeat(input({ presentColonists: [] }), r.draw).kind).toBe('none');
    expect(r.count).toBe(0);
  });

  it('a failed fire roll takes exactly one draw', () => {
    const r = rolls(0.99);
    // remaining 3 at tick 2 -> p = 3/7; 0.99 does not fire.
    expect(planTickBeat(input({ tick: 2 }), r.draw).kind).toBe('none');
    expect(r.count).toBe(1);
  });

  it('fires iff fireRoll < p (strict) and always at tick 8', () => {
    const p = fireProbability(3, 4);
    expect(planTickBeat(input({ tick: 4 }), rolls(p).draw).kind).toBe('none');
    expect(planTickBeat(input({ tick: 4 }), rolls(p - 1e-9).draw).kind).toBe('fire');
    expect(planTickBeat(input({ tick: 8, budget: 1 }), rolls(0.9999).draw).kind).toBe('fire');
  });

  it('draw counts on a fire: fire + candidate (+ one cast draw unless the seed casts nobody)', () => {
    // Force a 'none'-cast seed by leaving only health-inspector-like candidates is brittle, so
    // check every fired plan against its seed's cast kind.
    for (let i = 0; i < 40; i++) {
      const r = rolls(0, i / 40);
      const out = planTickBeat(input({ day: 5 }), r.draw);
      expect(out.kind).toBe('fire');
      if (out.kind !== 'fire') continue;
      const seed = BEAT_SEEDS.find((s) => s.id === out.seedId)!;
      expect(r.count).toBe(seed.cast === 'none' ? 2 : 3);
      expect(out.participants).toHaveLength(
        seed.cast === 'none' ? 0 : seed.cast === 'pair' ? 2 : 1,
      );
    }
  });
});

describe('candidate weights', () => {
  const distribution = (over: Partial<SchedulerInput>, n = 400) => {
    const counts = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      const out = planTickBeat(input(over), rolls(0, (i + 0.5) / n, 0).draw);
      if (out.kind === 'fire') counts.set(out.seedId, (counts.get(out.seedId) ?? 0) + 1);
    }
    return counts;
  };

  it('weights a seed by its authored weight', () => {
    const counts = distribution({ day: 5, isPayday: true });
    // payday-round (2) is chosen about twice as often as price-complaint (1).
    expect(counts.get('payday-round')! / counts.get('price-complaint')!).toBeCloseTo(2, 0);
  });

  it('quarters the weight of the class that just fired (class repeat)', () => {
    const base = distribution({ day: 5 });
    const repeat = distribution({
      day: 5,
      firedToday: [fired({ seedId: 'x', class: 'tavern_decision', mode: 'autonomous', tick: 2 })],
    });
    expect(repeat.get('cooler-failure')! / base.get('cooler-failure')!).toBeLessThan(0.7);
    expect(repeat.get('price-complaint')!).toBeGreaterThan(base.get('price-complaint')!);
  });

  it('halves a seed fired on any of the recent days (seed recency)', () => {
    const base = distribution({ day: 5 });
    const recent = distribution({ day: 5, recentSeedIds: new Set(['lost-comm-unit']) });
    expect(recent.get('lost-comm-unit')! / base.get('lost-comm-unit')!).toBeLessThan(0.65);
  });

  it('never repeats a seed within the evening', () => {
    const out = distribution({
      day: 5,
      firedToday: [
        fired({ seedId: 'lost-comm-unit', class: 'tavern_decision', mode: 'autonomous' }),
      ],
    });
    expect(out.has('lost-comm-unit')).toBe(false);
  });

  it('a follow-up competes with weight 3, cooled by a follow-up that just fired', () => {
    const plain = distribution({ followups: [followup()] });
    expect(plain.get(CONTINUING_THREAD_SEED_ID)!).toBeGreaterThan(plain.get('price-complaint')!);
    const cooled = distribution({
      followups: [followup()],
      firedToday: [fired({ class: 'followup', mode: 'autonomous', seedId: 'x', tick: 2 })],
    });
    expect(cooled.get(CONTINUING_THREAD_SEED_ID)!).toBeLessThan(
      plain.get(CONTINUING_THREAD_SEED_ID)!,
    );
  });

  it('boosts a seed while its colony event is today’s event', () => {
    const base = distribution({ day: 5 });
    const boosted = distribution({
      day: 5,
      colonyEvent: { id: 'company-inspection', eveningSituation: 'x' },
    });
    expect(boosted.get('health-inspector')!).toBeGreaterThan(base.get('health-inspector')! * 1.5);
  });
});

describe('follow-up eligibility', () => {
  const present = new Set([2, 3]);
  it('requires the window day and a present colonist participant', () => {
    const f = followup({ earliestDay: 3, expiresDay: 5 });
    expect(eligibleFollowups([f], 2, present)).toEqual([]);
    expect(eligibleFollowups([f], 3, present)).toEqual([f]);
    expect(eligibleFollowups([f], 5, present)).toEqual([f]);
    expect(eligibleFollowups([f], 6, present)).toEqual([]);
    expect(eligibleFollowups([followup({ participants: [9] })], 3, present)).toEqual([]);
    // The keeper alone is not a colonist participant.
    expect(eligibleFollowups([followup({ participants: [PLAYER_ID] })], 3, present)).toEqual([]);
    expect(
      eligibleFollowups([followup({ participants: [PLAYER_ID, 2] })], 3, present),
    ).toHaveLength(1);
  });

  it('orders by id', () => {
    const out = eligibleFollowups([followup({ id: 7 }), followup({ id: 3 })], 1, present);
    expect(out.map((f) => f.id)).toEqual([3, 7]);
  });
});

describe('follow-up beats', () => {
  /** fireRoll 0, candidateRoll ~0: follow-ups precede seeds in candidate order, so one is picked. */
  const firstCandidate = () => {
    const seq = [0, 0.0001];
    let i = 0;
    return () => seq[i++] ?? 0.5;
  };

  it('takes no casting draw and keeps only present colonist participants', () => {
    const out = planTickBeat(
      input({ followups: [followup({ participants: [PLAYER_ID, 2, 9] })] }),
      firstCandidate(),
    );
    expect(out).toMatchObject({
      kind: 'fire',
      seedId: CONTINUING_THREAD_SEED_ID,
      class: 'followup',
      mode: 'decision', // includes the keeper
      participants: [2],
      followupId: 1,
    });
  });

  it('is a decision with exactly one colonist, autonomous with several and no keeper', () => {
    const pick = (participants: number[]) =>
      planTickBeat(
        input({ followups: [followup({ participants })] }),
        (() => {
          const seq = [0, 0.0001];
          let i = 0;
          return () => seq[i++] ?? 0.5;
        })(),
      );
    expect(pick([2])).toMatchObject({ mode: 'decision', participants: [2] });
    expect(pick([2, 3])).toMatchObject({ mode: 'autonomous', participants: [2, 3] });
    expect(pick([PLAYER_ID, 2, 3])).toMatchObject({ mode: 'decision', participants: [2, 3] });
  });

  it('draws exactly twice (fire, candidate) for a follow-up', () => {
    const seq = [0, 0.0001];
    let n = 0;
    planTickBeat(input({ followups: [followup()] }), () => seq[n++] ?? 0.5);
    expect(n).toBe(2);
  });

  it('wraps the hint in the authored situation for its mode', () => {
    expect(continuingThreadSituation('h', 'decision')).toContain('awaiting their response');
    expect(continuingThreadSituation('h', 'autonomous')).toContain('settles');
    expect(continuingThreadSituation('h', 'decision')).toContain('"h"');
  });
});

describe('colony-news candidate', () => {
  const event = { id: 'e', eveningSituation: 'The news lands in the bar.' };

  it('is inert without an event and picked first with one (weight 4, one cast draw)', () => {
    expect(planTickBeat(input(), rolls(0, 0).draw)).not.toMatchObject({
      seedId: COLONY_NEWS_SEED_ID,
    });
    const r = rolls(0, 0, 0);
    const out = planTickBeat(input({ colonyEvent: event }), r.draw);
    expect(out).toMatchObject({
      kind: 'fire',
      seedId: COLONY_NEWS_SEED_ID,
      class: 'colony_event',
      mode: 'autonomous',
      situation: event.eveningSituation,
    });
    expect(r.count).toBe(3);
  });

  it('fires at most once a day', () => {
    const out = planTickBeat(
      input({
        colonyEvent: event,
        firedToday: [
          fired({ seedId: COLONY_NEWS_SEED_ID, class: 'colony_event', mode: 'autonomous' }),
        ],
      }),
      rolls(0, 0, 0).draw,
    );
    expect(out).not.toMatchObject({ seedId: COLONY_NEWS_SEED_ID });
  });
});

describe('modes', () => {
  const windowSeedInput = (tick: number): SchedulerInput => {
    const relationships: SimRelationship[] = [
      {
        source: 1,
        target: 2,
        affinity: -20,
        romance: 0,
        note: null,
        kind: 'neutral',
        kindSinceDay: 0,
      },
      {
        source: 2,
        target: 1,
        affinity: -20,
        romance: 0,
        note: null,
        kind: 'neutral',
        kindSinceDay: 0,
      },
    ];
    // Only argument-flares (window) and quiet-reconciliation (autonomous) apply to this pair; fire
    // every seed already fired today except the window one to isolate it.
    const others = BEAT_SEEDS.filter((s) => s.id !== 'argument-flares').map((s) =>
      fired({ seedId: s.id, class: 'colonist_player', mode: 'autonomous', tick: 1 }),
    );
    return input({
      tick,
      budget: 99,
      presentColonists: [col(1), col(2)],
      relationships,
      firedToday: others,
    });
  };

  it('a window seed stays a window before tick 8 and downgrades to autonomous at tick 8', () => {
    expect(planTickBeat(windowSeedInput(5), rolls(0, 0, 0).draw)).toMatchObject({
      seedId: 'argument-flares',
      mode: 'window',
      participants: [1, 2],
    });
    expect(planTickBeat(windowSeedInput(8), rolls(0, 0, 0).draw)).toMatchObject({
      seedId: 'argument-flares',
      mode: 'autonomous',
    });
  });
});

describe('determinism', () => {
  it('the same input and rolls give the same plan', () => {
    const a = planTickBeat(input({ day: 5 }), rolls(0.1, 0.6, 0.3).draw);
    const b = planTickBeat(input({ day: 5 }), rolls(0.1, 0.6, 0.3).draw);
    expect(a).toEqual(b);
  });
});

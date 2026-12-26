import { describe, expect, it } from 'vitest';
import { validateAiResponse, type ValidationContext } from './validate.js';

const ctx: ValidationContext = {
  task: 'narrate_beat',
  presentColonistIds: [1, 2],
  allColonistIds: [1, 2, 3],
  participants: [1],
  currentDay: 5,
  liveFollowupCount: 0,
};

function expectOk(raw: string, context = ctx) {
  const result = validateAiResponse(raw, context);
  if (result.outcome !== 'ok')
    throw new Error(`expected ok, got failed: ${result.report.failReason}`);
  return result;
}

function expectFailed(raw: string, context = ctx) {
  const result = validateAiResponse(raw, context);
  if (result.outcome !== 'failed') throw new Error('expected failed, got ok');
  return result;
}

describe('validateAiResponse — happy path', () => {
  it('accepts a fully valid response with no drops or clamps', () => {
    const raw = JSON.stringify({
      narration: 'Okafor nods slowly.',
      stance: 'played',
      effects: [
        { type: 'mood_delta', colonistId: 1, amount: 5 },
        { type: 'relationship_delta', source: 0, target: 1, dimension: 'affinity', amount: 3 },
      ],
    });
    const result = expectOk(raw);
    expect(result.narration).toBe('Okafor nods slowly.');
    expect(result.stance).toBe('played');
    expect(result.effects).toEqual([
      { type: 'mood_delta', colonistId: 1, amount: 5 },
      { type: 'relationship_delta', source: 0, target: 1, dimension: 'affinity', amount: 3 },
    ]);
    expect(result.report.clamps).toEqual([]);
    expect(result.report.drops).toEqual([]);
  });

  it('accepts PLAYER_ID (0) as a relationship source without requiring it in allColonistIds', () => {
    const raw = JSON.stringify({
      narration: 'You feel the room warm to you.',
      effects: [
        { type: 'relationship_delta', source: 1, target: 0, dimension: 'affinity', amount: 4 },
      ],
    });
    const result = expectOk(raw);
    expect(result.effects).toHaveLength(1);
  });

  it('parses JSON wrapped in markdown code fences', () => {
    const raw = '```json\n' + JSON.stringify({ narration: 'Fenced.', effects: [] }) + '\n```';
    const result = expectOk(raw);
    expect(result.narration).toBe('Fenced.');
  });
});

describe('validateAiResponse — clamping (step 4)', () => {
  it('clamps an out-of-range mood_delta amount and records the clamp', () => {
    const raw = JSON.stringify({
      narration: 'The room reacts.',
      effects: [{ type: 'mood_delta', colonistId: 1, amount: 999 }],
    });
    const result = expectOk(raw);
    expect(result.effects).toEqual([{ type: 'mood_delta', colonistId: 1, amount: 30 }]);
    expect(result.report.clamps).toEqual([{ effectIndex: 0, field: 'amount', from: 999, to: 30 }]);
  });

  it('clamps a negative out-of-range relationship_delta amount symmetrically', () => {
    const raw = JSON.stringify({
      narration: 'The punch lands.',
      effects: [
        { type: 'relationship_delta', source: 1, target: 0, dimension: 'affinity', amount: -80 },
      ],
    });
    const result = expectOk(raw);
    expect(result.effects).toEqual([
      { type: 'relationship_delta', source: 1, target: 0, dimension: 'affinity', amount: -20 },
    ]);
  });

  it('clamps money_delta against the tavern cap, distinct from the colonist cap', () => {
    const raw = JSON.stringify({
      narration: 'Drinks on the house.',
      effects: [{ type: 'money_delta', entity: 'tavern', colonistId: null, amount: 500 }],
    });
    const result = expectOk(raw);
    expect(result.effects).toEqual([
      { type: 'money_delta', entity: 'tavern', colonistId: null, amount: 50 },
    ]);
  });
});

describe('validateAiResponse — inventory_delta', () => {
  const menuCtx: ValidationContext = { ...ctx, menuItemKeys: ['swill', 'stout'] };
  const raw = (amount: number, itemKey = 'swill') =>
    JSON.stringify({
      narration: 'A case cracks.',
      effects: [{ type: 'inventory_delta', itemKey, amount }],
    });

  it('accepts a known item', () => {
    expect(expectOk(raw(-1), menuCtx).effects).toEqual([
      { type: 'inventory_delta', itemKey: 'swill', amount: -1 },
    ]);
  });

  it('clamps an oversized delta', () => {
    const result = expectOk(raw(-500), menuCtx);
    expect(result.effects[0]).toMatchObject({ type: 'inventory_delta', itemKey: 'swill' });
    expect(result.report.clamps).toHaveLength(1);
  });

  it('drops an unknown item when the menu is known', () => {
    const mixed = JSON.stringify({
      narration: 'x',
      effects: [
        { type: 'inventory_delta', itemKey: 'moonshine', amount: -1 },
        { type: 'reputation_delta', amount: 1 },
      ],
    });
    const result = expectOk(mixed, menuCtx);
    expect(result.effects).toEqual([{ type: 'reputation_delta', amount: 1 }]);
    expect(result.report.drops[0]?.reason).toMatch(/unknown item/);
  });

  it('drops a structurally invalid delta (non-integer / missing item)', () => {
    const bad = JSON.stringify({
      narration: 'x',
      effects: [
        { type: 'inventory_delta', itemKey: 'swill', amount: 1.5 },
        { type: 'inventory_delta', amount: -1 },
        { type: 'reputation_delta', amount: 1 },
        { type: 'reputation_delta', amount: 1 },
        { type: 'reputation_delta', amount: 1 },
      ],
    });
    expect(expectOk(bad, menuCtx).effects).toHaveLength(3);
  });

  it('drops hostile item keys', () => {
    const hostile = JSON.stringify({
      narration: 'x',
      effects: [
        { type: 'inventory_delta', itemKey: "swill'; DROP TABLE menu_items;--", amount: -1 },
        { type: 'reputation_delta', amount: 1 },
      ],
    });
    const result = expectOk(hostile, menuCtx);
    expect(result.effects).toEqual([{ type: 'reputation_delta', amount: 1 }]);
  });
});

describe('validateAiResponse — structural drops (step 2/3)', () => {
  it('drops an unknown effect type', () => {
    const raw = JSON.stringify({
      narration: 'Something happens.',
      effects: [{ type: 'nuke_colony', amount: 1 }],
    });
    const result = expectOk(raw);
    expect(result.effects).toEqual([]);
    expect(result.report.drops).toHaveLength(1);
    expect(result.report.drops[0]?.reason).toMatch(/schema/);
  });

  it('drops an effect referencing a known but absent, non-participant colonist', () => {
    const raw = JSON.stringify({
      narration: 'Fine.',
      effects: [{ type: 'mood_delta', colonistId: 3, amount: 5 }],
    });
    const result = expectOk(raw);
    expect(result.effects).toEqual([]);
    expect(result.report.drops[0]?.reason).toMatch(/not present/);
  });

  it('accepts a colonist referenced via participants even if not currently present', () => {
    // colonist 1 is a participant (ctx.participants) but not listed in presentColonistIds here.
    const localCtx: ValidationContext = { ...ctx, presentColonistIds: [2] };
    const raw = JSON.stringify({
      narration: 'Fine.',
      effects: [{ type: 'mood_delta', colonistId: 1, amount: 5 }],
    });
    const result = expectOk(raw, localCtx);
    expect(result.effects).toEqual([{ type: 'mood_delta', colonistId: 1, amount: 5 }]);
  });

  it('drops an effect referencing a wholly unknown colonist id', () => {
    const raw = JSON.stringify({
      narration: 'Fine.',
      effects: [{ type: 'mood_delta', colonistId: 999, amount: 5 }],
    });
    const result = expectOk(raw);
    expect(result.effects).toEqual([]);
    expect(result.report.drops[0]?.reason).toMatch(/unknown colonist/);
  });

  it('drops an oversized add_memory text', () => {
    const raw = JSON.stringify({
      narration: 'A memory forms.',
      effects: [
        { type: 'add_memory', colonistId: 1, text: 'x'.repeat(500), importance: 3, tags: [] },
      ],
    });
    const result = expectOk(raw);
    expect(result.effects).toEqual([]);
    expect(result.report.drops[0]?.reason).toMatch(/schema/);
  });

  it('drops money_delta on a colonist with no colonistId', () => {
    const raw = JSON.stringify({
      narration: 'Someone pays.',
      effects: [{ type: 'money_delta', entity: 'colonist', colonistId: null, amount: 5 }],
    });
    const result = expectOk(raw);
    expect(result.effects).toEqual([]);
    expect(result.report.drops[0]?.reason).toMatch(/requires colonistId/);
  });

  it('does not require presence for update_bio_fact (docs/09 rule scope)', () => {
    const raw = JSON.stringify({
      narration: 'Word travels.',
      effects: [{ type: 'update_bio_fact', colonistId: 3, op: 'add', text: 'heard something' }],
    });
    const result = expectOk(raw);
    expect(result.effects).toEqual([
      { type: 'update_bio_fact', colonistId: 3, op: 'add', text: 'heard something' },
    ]);
  });
});

describe('validateAiResponse — response-level caps', () => {
  it('truncates more than 12 effects to 12, dropping the rest', () => {
    const effects = Array.from({ length: 20 }, () => ({ type: 'reputation_delta', amount: 1 }));
    const raw = JSON.stringify({ narration: 'Busy night.', effects });
    const result = expectOk(raw);
    expect(result.effects).toHaveLength(12);
    expect(result.report.drops.filter((d) => d.reason.includes('effect cap'))).toHaveLength(8);
  });

  it('keeps only the first 3 add_memory effects for a single colonist per response', () => {
    const effects = Array.from({ length: 4 }, (_, i) => ({
      type: 'add_memory',
      colonistId: 1,
      text: `memory ${i}`,
      importance: 3,
      tags: [],
    }));
    const raw = JSON.stringify({ narration: 'Busy night.', effects });
    const result = expectOk(raw);
    expect(result.effects).toHaveLength(3);
    expect(result.report.drops.filter((d) => d.reason.includes('memory cap'))).toHaveLength(1);
  });

  it('daily_summary drops every proposed effect regardless of validity', () => {
    const summaryCtx: ValidationContext = { ...ctx, task: 'daily_summary' };
    const raw = JSON.stringify({
      narration: 'A quiet day at the Outpost Tavern.',
      effects: [{ type: 'mood_delta', colonistId: 1, amount: 5 }],
    });
    const result = expectOk(raw, summaryCtx);
    expect(result.effects).toEqual([]);
    expect(result.report.drops[0]?.reason).toMatch(/daily_summary/);
  });
});

describe('validateAiResponse — whole-response failures', () => {
  it('fails resolve_player_action when stance is omitted', () => {
    const result = expectFailed(JSON.stringify({ narration: 'Something happens.', effects: [] }), {
      ...ctx,
      task: 'resolve_player_action',
    });
    expect(result.report.failReason).toMatch(/stance is required/);
  });

  it.each([
    'Chen awaits your response.',
    'Dmitri waits to see what you do.',
    'The room quiets. What do you say?',
  ])('fails a one-shot resolution that invites another response: %s', (narration) => {
    const result = expectFailed(JSON.stringify({ narration, stance: 'played', effects: [] }), {
      ...ctx,
      task: 'resolve_player_action',
    });
    expect(result.report.failReason).toMatch(/invites another player response/);
  });

  it('allows a closed resolution containing ordinary colonist dialogue', () => {
    const result = expectOk(
      JSON.stringify({
        narration: 'Chen asks, "You call that clean?" Then she takes the towel and gets to work.',
        stance: 'played',
        effects: [],
      }),
      { ...ctx, task: 'resolve_player_action' },
    );
    expect(result.narration).toContain('gets to work');
  });

  it('turns every supplied deflection effect into an audited drop', () => {
    const result = expectOk(
      JSON.stringify({
        narration: 'Nobody in the room can make that happen.',
        stance: 'deflected',
        effects: [
          { type: 'mood_delta', colonistId: 1, amount: 5 },
          { type: 'reputation_delta', amount: -2 },
        ],
      }),
      { ...ctx, task: 'resolve_player_action' },
    );
    expect(result.effects).toEqual([]);
    expect(result.report.drops).toEqual([
      { effectIndex: 0, reason: 'deflected responses cannot apply effects' },
      { effectIndex: 1, reason: 'deflected responses cannot apply effects' },
    ]);
  });

  it('fails when the response is not valid JSON', () => {
    const result = expectFailed('not json at all {{{');
    expect(result.report.failReason).toMatch(/JSON/);
  });

  it('fails when narration exceeds the cap', () => {
    const raw = JSON.stringify({ narration: 'x'.repeat(2000), effects: [] });
    expectFailed(raw);
  });

  it('fails when narration is empty after trim', () => {
    const raw = JSON.stringify({ narration: '   ', effects: [] });
    expectFailed(raw);
  });

  it('fails when more than half the proposed effects are illegal', () => {
    const effects = [
      { type: 'mood_delta', colonistId: 1, amount: 5 }, // valid
      { type: 'mood_delta', colonistId: 999, amount: 5 }, // unknown colonist
      { type: 'nuke_colony' }, // unknown type
      { type: 'colonist_leaves_tavern', colonistId: 888 }, // unknown colonist
    ];
    const raw = JSON.stringify({ narration: 'Chaos.', effects });
    const result = expectFailed(raw);
    expect(result.report.failReason).toMatch(/mostly illegal/);
  });
});

describe('validateAiResponse — schedule_followup rules (docs/09)', () => {
  const fu = (over: Record<string, unknown> = {}) => ({
    type: 'schedule_followup',
    hint: 'she comes back',
    participants: [1],
    earliestDay: 7,
    expiresDay: 10,
    ...over,
  });
  const run = (effects: unknown[], context = ctx) =>
    expectOk(JSON.stringify({ narration: 'ok', effects }), context);

  it('passes an in-range follow-up unchanged with no clamps', () => {
    const r = run([fu()]);
    expect(r.effects).toEqual([fu()]);
    expect(r.report.clamps).toEqual([]);
  });

  it.each([
    ['earliest below range', { earliestDay: 5, expiresDay: 9 }, 6, 9, ['earliestDay']],
    ['earliest at lower bound', { earliestDay: 6, expiresDay: 9 }, 6, 9, []],
    ['earliest at upper bound', { earliestDay: 19, expiresDay: 25 }, 19, 25, []],
    ['earliest above range', { earliestDay: 20, expiresDay: 22 }, 19, 22, ['earliestDay']],
    ['expires below earliest', { earliestDay: 8, expiresDay: 7 }, 8, 8, ['expiresDay']],
    ['expires at earliest', { earliestDay: 8, expiresDay: 8 }, 8, 8, []],
    ['expires at +14', { earliestDay: 8, expiresDay: 22 }, 8, 22, []],
    ['expires above +14', { earliestDay: 8, expiresDay: 23 }, 8, 22, ['expiresDay']],
  ])('%s', (_name, over, earliest, expires, fields) => {
    const r = run([fu(over)]);
    expect(r.effects[0]).toMatchObject({ earliestDay: earliest, expiresDay: expires });
    expect(r.report.clamps.map((c) => c.field)).toEqual(fields);
  });

  it('defaults a null expiry to earliest + 7 without recording a clamp', () => {
    const r = run([fu({ earliestDay: 8, expiresDay: null })]);
    expect(r.effects[0]).toMatchObject({ earliestDay: 8, expiresDay: 15 });
    expect(r.report.clamps).toEqual([]);
  });

  it('applies the default after clamping earliest', () => {
    const r = run([fu({ earliestDay: 99, expiresDay: null })]);
    expect(r.effects[0]).toMatchObject({ earliestDay: 19, expiresDay: 26 });
  });

  it.each([
    ['zero participants', []],
    ['four participants', [1, 2, 3, 1]],
    ['four unique', [1, 2, 3, 4]],
    ['duplicates', [1, 1]],
    ['player only', [0]],
    ['unknown colonist', [1, 99]],
  ])('drops a follow-up with %s', (_name, participants) => {
    const r = run([fu({ participants }), { type: 'mood_delta', colonistId: 1, amount: 1 }]);
    expect(r.effects.map((e) => e.type)).toEqual(['mood_delta']);
    expect(r.report.drops).toHaveLength(1);
  });

  it('accepts three participants including the keeper', () => {
    const r = run([fu({ participants: [0, 1, 2] })]);
    expect(r.effects).toHaveLength(1);
  });

  it('keeps one follow-up per response', () => {
    const r = run([fu(), fu({ hint: 'again' }), { type: 'mood_delta', colonistId: 1, amount: 1 }]);
    expect(r.effects.filter((e) => e.type === 'schedule_followup')).toHaveLength(1);
    expect(r.report.drops).toEqual([{ effectIndex: 1, reason: 'followup_per_response_cap' }]);
  });

  it.each([
    [4, true],
    [5, false],
    [6, false],
  ])('live cap with %i live follow-ups: accepted=%s', (liveFollowupCount, accepted) => {
    const r = run([fu(), { type: 'mood_delta', colonistId: 1, amount: 1 }], {
      ...ctx,
      liveFollowupCount,
    });
    expect(r.effects.some((e) => e.type === 'schedule_followup')).toBe(accepted);
    if (!accepted)
      expect(r.report.drops).toEqual([{ effectIndex: 0, reason: 'followup_live_cap' }]);
  });

  it('never applies the envelope followupHint', () => {
    const r = expectOk(JSON.stringify({ narration: 'ok', effects: [], followupHint: 'later' }));
    expect(r.effects).toEqual([]);
  });
});

describe('narrate_beat variants reject open invitations (docs/09 Contract 1)', () => {
  const ctx: ValidationContext = {
    task: 'narrate_beat',
    presentColonistIds: [1],
    allColonistIds: [1],
    participants: [1],
    currentDay: 1,
    liveFollowupCount: 0,
  };
  const raw = JSON.stringify({ narration: 'The room waits. What do you do?', effects: [] });

  it('accepts it for a decision opening (the default)', () => {
    expect(validateAiResponse(raw, ctx).outcome).toBe('ok');
    expect(validateAiResponse(raw, { ...ctx, mode: 'decision', phase: 'opening' }).outcome).toBe(
      'ok',
    );
  });

  it.each([
    ['autonomous', 'opening'],
    ['window', 'opening'],
    ['window', 'closing'],
  ] as const)('rejects it for %s %s', (mode, phase) => {
    const result = validateAiResponse(raw, { ...ctx, mode, phase });
    expect(result.outcome).toBe('failed');
  });
});

describe('validateAiResponse — relationship_step rules (docs/05, docs/09)', () => {
  const keeperCtx: ValidationContext = { ...ctx, task: 'resolve_player_action', participants: [1] };
  const step = (source: number, target: number, s = 'become_lovers') => ({
    type: 'relationship_step',
    source,
    target,
    step: s,
  });
  const resolution = (effects: unknown[]) =>
    JSON.stringify({ narration: 'It lands.', stance: 'played', effects });
  const opening = (effects: unknown[]) => JSON.stringify({ narration: 'It lands.', effects });

  it('keeps a keeper edge from resolve_player_action, in either direction', () => {
    expect(expectOk(resolution([step(1, 0)]), keeperCtx).effects).toEqual([step(1, 0)]);
    expect(expectOk(resolution([step(0, 1)]), keeperCtx).effects).toEqual([step(0, 1)]);
  });

  it('drops a keeper edge outside resolve_player_action with step_requires_keeper_action', () => {
    for (const task of ['narrate_beat'] as const) {
      const r = expectOk(opening([step(1, 0), { type: 'mood_delta', colonistId: 1, amount: 1 }]), {
        ...ctx,
        task,
      });
      expect(r.effects.map((e) => e.type)).toEqual(['mood_delta']);
      expect(r.report.drops).toEqual([{ effectIndex: 0, reason: 'step_requires_keeper_action' }]);
    }
  });

  it('accepts a colonist pair in a narrate_beat when both are participants', () => {
    const pairCtx = { ...ctx, participants: [1, 2] };
    expect(expectOk(opening([step(1, 2, 'become_partners')]), pairCtx).effects).toEqual([
      step(1, 2, 'become_partners'),
    ]);
  });

  it('drops a self step, a non-participant, and an unknown colonist', () => {
    const pairCtx = { ...ctx, participants: [1, 2] };
    const self = expectOk(
      opening([step(1, 1), { type: 'mood_delta', colonistId: 1, amount: 1 }]),
      pairCtx,
    );
    expect(self.report.drops[0]).toMatchObject({ effectIndex: 0 });
    expect(self.effects.map((e) => e.type)).toEqual(['mood_delta']);

    // Colonist 2 is present but not a participant of this beat.
    const outsider = expectOk(
      opening([step(1, 2), { type: 'mood_delta', colonistId: 1, amount: 1 }]),
      ctx,
    );
    expect(outsider.report.drops[0]!.reason).toContain('not a beat participant');

    // Colonist 9 does not exist.
    const unknown = expectOk(
      opening([step(1, 9), { type: 'mood_delta', colonistId: 1, amount: 1 }]),
      { ...ctx, participants: [1, 9] },
    );
    expect(unknown.report.drops[0]!.reason).toContain('unknown colonist id 9');
  });

  it('a keeper step needs its colonist to be a participant too', () => {
    const r = expectOk(
      resolution([step(2, 0), { type: 'mood_delta', colonistId: 1, amount: 1 }]),
      keeperCtx,
    );
    expect(r.report.drops[0]!.reason).toContain('not a beat participant');
  });

  it('allows at most one relationship_step per response', () => {
    const pairCtx = { ...ctx, task: 'resolve_player_action', participants: [1, 2] };
    const r = expectOk(
      resolution([
        step(1, 2),
        step(1, 0, 'separate'),
        { type: 'mood_delta', colonistId: 1, amount: 1 },
        { type: 'mood_delta', colonistId: 2, amount: 1 },
      ]),
      pairCtx,
    );
    expect(r.effects.filter((e) => e.type === 'relationship_step')).toEqual([step(1, 2)]);
    expect(r.report.drops).toEqual([
      { effectIndex: 1, reason: 'relationship_step_per_response_cap' },
    ]);
  });

  it('a deflected response drops the step with every other effect', () => {
    const raw = JSON.stringify({
      narration: 'He laughs it off.',
      stance: 'deflected',
      effects: [step(1, 0)],
    });
    const r = expectOk(raw, keeperCtx);
    expect(r.effects).toEqual([]);
    expect(r.report.drops).toHaveLength(1);
  });

  it('rejects an unknown step name and an extra key at the schema step', () => {
    const r = expectOk(
      resolution([
        { ...step(1, 0), step: 'marry' },
        { ...step(1, 0), extra: true },
        { type: 'mood_delta', colonistId: 1, amount: 1 },
        { type: 'reputation_delta', amount: 1 },
      ]),
      keeperCtx,
    );
    expect(r.effects.map((e) => e.type)).toEqual(['mood_delta', 'reputation_delta']);
    expect(r.report.drops.map((d) => d.effectIndex)).toEqual([0, 1]);
  });

  it('daily_summary never applies a step', () => {
    const r = expectOk(opening([step(1, 0)]), { ...ctx, task: 'daily_summary' });
    expect(r.effects).toEqual([]);
  });
});

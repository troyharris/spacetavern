import { describe, expect, it } from 'vitest';
import {
  EFFECT_JSON_SCHEMA,
  EFFECT_TYPES,
  EFFECTS_VERSION,
  GENERATE_COLONIST_JSON_SCHEMA,
  generateColonistResponse,
  MAX_EFFECTS_PER_RESPONSE,
  RESOLVE_PLAYER_ACTION_JSON_SCHEMA,
  effectSchema,
} from './effects.js';
import { journalPayload } from './journal.js';

const samples: Record<(typeof EFFECT_TYPES)[number], Record<string, unknown>> = {
  relationship_delta: {
    type: 'relationship_delta',
    source: 1,
    target: 0,
    dimension: 'affinity',
    amount: 2,
  },
  mood_delta: { type: 'mood_delta', colonistId: 1, amount: 2 },
  add_memory: {
    type: 'add_memory',
    colonistId: 1,
    text: 'A memory.',
    importance: 3,
    tags: ['beat'],
  },
  update_bio_fact: { type: 'update_bio_fact', colonistId: 1, op: 'add', text: 'A fact.' },
  update_relationship_note: {
    type: 'update_relationship_note',
    source: 1,
    target: 0,
    text: 'Wary.',
  },
  colonist_leaves_tavern: { type: 'colonist_leaves_tavern', colonistId: 1 },
  money_delta: { type: 'money_delta', entity: 'tavern', colonistId: null, amount: -2 },
  inventory_delta: { type: 'inventory_delta', itemKey: 'swill', amount: -1 },
  reputation_delta: { type: 'reputation_delta', amount: 1 },
  relationship_step: { type: 'relationship_step', source: 1, target: 0, step: 'become_lovers' },
  schedule_followup: {
    type: 'schedule_followup',
    hint: 'Talk tomorrow.',
    participants: [1],
    earliestDay: 2,
    expiresDay: null,
  },
};

describe('effect JSON Schema parity', () => {
  it('covers exactly the canonical Zod discriminators and required fields', () => {
    const schemaTypes = EFFECT_JSON_SCHEMA.oneOf.map((branch) => branch.properties.type.const);
    expect(schemaTypes).toEqual(EFFECT_TYPES);

    for (const branch of EFFECT_JSON_SCHEMA.oneOf) {
      const type = branch.properties.type.const as (typeof EFFECT_TYPES)[number];
      const sample = samples[type];
      expect(effectSchema.safeParse(sample).success).toBe(true);
      expect(new Set(branch.required)).toEqual(new Set(Object.keys(sample)));
      for (const field of branch.required) {
        const missing = { ...sample };
        delete missing[field];
        expect(effectSchema.safeParse(missing).success, `${type}.${field} should be required`).toBe(
          false,
        );
      }
    }
  });

  it('requires stance and carries the total effect cap in the resolution schema', () => {
    expect(RESOLVE_PLAYER_ACTION_JSON_SCHEMA.required).toContain('stance');
    expect(RESOLVE_PLAYER_ACTION_JSON_SCHEMA.properties.effects.maxItems).toBe(
      MAX_EFFECTS_PER_RESPONSE,
    );
    expect(RESOLVE_PLAYER_ACTION_JSON_SCHEMA.properties.effects.items).toBe(EFFECT_JSON_SCHEMA);
  });
});

describe('effects/v2 vocabulary', () => {
  it('is versioned effects/v2 and keeps the v1 effects parseable', () => {
    expect(EFFECTS_VERSION).toBe('effects/v2');
    for (const type of EFFECT_TYPES)
      expect(effectSchema.safeParse(samples[type]).success).toBe(true);
  });

  it('relationship_step accepts only the three closed steps and no extra keys', () => {
    const base = samples.relationship_step!;
    for (const step of ['become_lovers', 'become_partners', 'separate']) {
      expect(effectSchema.safeParse({ ...base, step }).success).toBe(true);
    }
    expect(effectSchema.safeParse({ ...base, step: 'marry' }).success).toBe(false);
    expect(effectSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
    const branch = EFFECT_JSON_SCHEMA.oneOf.find(
      (b) => b.properties.type.const === 'relationship_step',
    )!;
    expect(branch.properties).toHaveProperty('step.enum', [
      'become_lovers',
      'become_partners',
      'separate',
    ]);
  });
});

describe('generate_colonist schema', () => {
  it('is strict-mode friendly: every property required, no additional properties', () => {
    const item = GENERATE_COLONIST_JSON_SCHEMA.properties.colonists.items;
    expect(GENERATE_COLONIST_JSON_SCHEMA.additionalProperties).toBe(false);
    expect(item.additionalProperties).toBe(false);
    expect([...item.required].sort()).toEqual(Object.keys(item.properties).sort());
  });

  it('the zod schema rejects stat fields and wrong batch sizes', () => {
    const colonist = (slot: number) => ({
      slot,
      nameCandidates: ['Ada'],
      backstory: 'x',
      bioFacts: ['a', 'b'],
    });
    const five = [1, 2, 3, 4, 5].map(colonist);
    expect(generateColonistResponse.safeParse({ colonists: five }).success).toBe(true);
    expect(generateColonistResponse.safeParse({ colonists: five.slice(1) }).success).toBe(false);
    expect(
      generateColonistResponse.safeParse({ colonists: [{ ...five[0], cash: 5 }, ...five.slice(1)] })
        .success,
    ).toBe(false);
  });
});

describe('journal readability across effects/v1 → v2', () => {
  it('an old effects/v1 effect_applied row and an old kind_changed row (no cause) still parse', () => {
    expect(
      journalPayload.parse({
        type: 'effect_applied',
        beatId: 1,
        effect: samples.mood_delta,
        effectsVersion: 'effects/v1',
      }),
    ).toMatchObject({ effectsVersion: 'effects/v1' });
    expect(
      journalPayload.parse({
        type: 'relationship_kind_changed',
        source: 1,
        target: 0,
        from: 'neutral',
        to: 'friends',
      }),
    ).toMatchObject({ to: 'friends' });
  });

  it('new rows parse: a step effect_applied, a step kind change, and a refusal', () => {
    expect(
      journalPayload.parse({
        type: 'effect_applied',
        beatId: 1,
        effect: samples.relationship_step,
        effectsVersion: 'effects/v2',
      }).type,
    ).toBe('effect_applied');
    expect(
      journalPayload.parse({
        type: 'relationship_kind_changed',
        source: 1,
        target: 0,
        from: 'neutral',
        to: 'lovers',
        cause: 'step',
      }).type,
    ).toBe('relationship_kind_changed');
    expect(
      journalPayload.parse({
        type: 'relationship_step_refused',
        source: 1,
        target: 0,
        step: 'become_partners',
        reason: 'too_soon',
      }).type,
    ).toBe('relationship_step_refused');
    expect(
      journalPayload.safeParse({
        type: 'relationship_step_refused',
        source: 1,
        target: 0,
        step: 'become_lovers',
        reason: 'because',
      }).success,
    ).toBe(false);
  });
});

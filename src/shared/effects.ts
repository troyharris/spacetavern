import { z } from 'zod';

// The effect vocabulary (docs/09 "effects/v2"), slice scope: the full table minus
// `push_economy_index` and `set_flag` (docs/09 "Scope tiers: Slice"). This is the load-bearing
// contract between AI responses and the sim reducer (src/sim/effects.ts).
//
// Design note on caps: fields here are typed for *structural* correctness only (right shape,
// right enum, right length) — a violation here means the individual effect is dropped by the
// validator (src/narrator/validate.ts step 2/3). The *magnitude* caps from the docs/09 table
// (|amount| <= 20 for relationship_delta, etc.) are deliberately NOT expressed as zod .max() on
// numbers: out-of-range numbers are clamped, not rejected (docs/09 step 4) — see
// EFFECT_AMOUNT_CAPS below, applied by the validator, not by this schema.

// v2 (Phase 4 Step 6) adds the gated `relationship_step`; v1 journal rows stay readable.
export const EFFECTS_VERSION = 'effects/v2';

// docs/09 magnitude caps, keyed by effect type. Applied by the validator's clamp step, not by
// zod parsing. `entity` for money_delta has two different caps (tavern vs colonist) — handled
// specially in the validator rather than through this table.
export const RELATIONSHIP_DELTA_CAP = 20;
export const MOOD_DELTA_CAP = 30;
export const MONEY_DELTA_TAVERN_CAP = 50;
export const MONEY_DELTA_COLONIST_CAP = 20;
export const INVENTORY_DELTA_CAP = 3;
export const REPUTATION_DELTA_CAP = 10;

export const MEMORY_TEXT_MAX_CHARS = 200;
export const BIO_FACT_TEXT_MAX_CHARS = 120;
export const RELATIONSHIP_NOTE_MAX_CHARS = 160;
export const FOLLOWUP_HINT_MAX_CHARS = 200;
export const MAX_MEMORIES_PER_COLONIST_PER_RESPONSE = 3;
export const MAX_EFFECTS_PER_RESPONSE = 12;
export const NARRATION_MAX_CHARS = 1600; // ~250-400 words (docs/09 assumption), generous slack

export const EFFECT_TYPES = [
  'relationship_delta',
  'mood_delta',
  'add_memory',
  'update_bio_fact',
  'update_relationship_note',
  'colonist_leaves_tavern',
  'money_delta',
  'inventory_delta',
  'reputation_delta',
  'relationship_step',
  'schedule_followup',
] as const;

export const RELATIONSHIP_STEPS = ['become_lovers', 'become_partners', 'separate'] as const;

const objectSchema = <
  const Properties extends Record<string, unknown>,
  const Required extends readonly (keyof Properties & string)[],
>(
  properties: Properties,
  required: Required,
) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required,
});

/** Provider-facing JSON Schema kept beside the canonical Zod vocabulary. */
export const EFFECT_JSON_SCHEMA = {
  oneOf: [
    objectSchema(
      {
        type: { const: 'relationship_delta' },
        source: { type: 'integer' },
        target: { type: 'integer' },
        dimension: { type: 'string', enum: ['affinity', 'romance'] },
        amount: { type: 'integer' },
      },
      ['type', 'source', 'target', 'dimension', 'amount'],
    ),
    objectSchema(
      {
        type: { const: 'mood_delta' },
        colonistId: { type: 'integer' },
        amount: { type: 'integer' },
      },
      ['type', 'colonistId', 'amount'],
    ),
    objectSchema(
      {
        type: { const: 'add_memory' },
        colonistId: { type: 'integer' },
        text: { type: 'string', minLength: 1, maxLength: MEMORY_TEXT_MAX_CHARS },
        importance: { type: 'integer', minimum: 1, maximum: 5 },
        tags: {
          type: 'array',
          items: { type: 'string', minLength: 1, maxLength: 40 },
          maxItems: 5,
        },
      },
      ['type', 'colonistId', 'text', 'importance', 'tags'],
    ),
    objectSchema(
      {
        type: { const: 'update_bio_fact' },
        colonistId: { type: 'integer' },
        op: { type: 'string', enum: ['add', 'remove'] },
        text: { type: 'string', minLength: 1, maxLength: BIO_FACT_TEXT_MAX_CHARS },
      },
      ['type', 'colonistId', 'op', 'text'],
    ),
    objectSchema(
      {
        type: { const: 'update_relationship_note' },
        source: { type: 'integer' },
        target: { type: 'integer' },
        text: { type: 'string', minLength: 1, maxLength: RELATIONSHIP_NOTE_MAX_CHARS },
      },
      ['type', 'source', 'target', 'text'],
    ),
    objectSchema({ type: { const: 'colonist_leaves_tavern' }, colonistId: { type: 'integer' } }, [
      'type',
      'colonistId',
    ]),
    objectSchema(
      {
        type: { const: 'money_delta' },
        entity: { type: 'string', enum: ['tavern', 'colonist'] },
        colonistId: { type: ['integer', 'null'] },
        amount: { type: 'integer' },
      },
      ['type', 'entity', 'colonistId', 'amount'],
    ),
    objectSchema(
      {
        type: { const: 'inventory_delta' },
        itemKey: { type: 'string', minLength: 1 },
        amount: { type: 'integer' },
      },
      ['type', 'itemKey', 'amount'],
    ),
    objectSchema({ type: { const: 'reputation_delta' }, amount: { type: 'integer' } }, [
      'type',
      'amount',
    ]),
    objectSchema(
      {
        type: { const: 'relationship_step' },
        source: { type: 'integer' },
        target: { type: 'integer' },
        step: { type: 'string', enum: RELATIONSHIP_STEPS },
      },
      ['type', 'source', 'target', 'step'],
    ),
    objectSchema(
      {
        type: { const: 'schedule_followup' },
        hint: { type: 'string', minLength: 1, maxLength: FOLLOWUP_HINT_MAX_CHARS },
        participants: { type: 'array', items: { type: 'integer' } },
        earliestDay: { type: 'integer', minimum: 1 },
        expiresDay: { type: ['integer', 'null'], minimum: 1 },
      },
      ['type', 'hint', 'participants', 'earliestDay', 'expiresDay'],
    ),
  ],
} as const;

function responseSchema<
  const Properties extends Record<string, unknown>,
  const Required extends readonly (keyof Properties & string)[],
>(properties: Properties, required: Required) {
  return { type: 'object', additionalProperties: false, properties, required } as const;
}

const narrationJsonSchema = {
  type: 'string',
  minLength: 1,
  maxLength: NARRATION_MAX_CHARS,
  description: 'Present-tense in-fiction narration.',
};
const effectsJsonSchema = {
  type: 'array',
  items: EFFECT_JSON_SCHEMA,
  maxItems: MAX_EFFECTS_PER_RESPONSE,
};

export const NARRATE_BEAT_JSON_SCHEMA = responseSchema(
  { narration: narrationJsonSchema, effects: effectsJsonSchema },
  ['narration', 'effects'],
);

export const RESOLVE_PLAYER_ACTION_JSON_SCHEMA = responseSchema(
  {
    narration: narrationJsonSchema,
    stance: { type: 'string', enum: ['played', 'reframed', 'deflected'] },
    effects: effectsJsonSchema,
  },
  ['narration', 'stance', 'effects'],
);

// daily_summary (docs/09 Contract 6): narration plus at most one private diary line per eligible
// colonist. This task has its own parser (narrator/diary.ts); it does not use the shared envelope,
// which would silently strip `diaryLines`.
export const DIARY_LINE_MAX_CHARS = 280;
export const DIARY_OPENING_MAX_CHARS = 900;

export const DAILY_SUMMARY_JSON_SCHEMA = responseSchema(
  {
    narration: narrationJsonSchema,
    effects: { type: 'array', maxItems: 0 },
    diaryLines: {
      type: 'array',
      items: responseSchema(
        {
          colonistId: { type: 'integer' },
          text: { type: 'string', minLength: 1, maxLength: DIARY_LINE_MAX_CHARS },
        },
        ['colonistId', 'text'],
      ),
    },
  },
  ['narration', 'effects', 'diaryLines'],
);

// compress_diary (docs/09 Contract 6): one colonist's older diary span folded into an opening.
export const COMPRESS_DIARY_JSON_SCHEMA = responseSchema(
  { opening: { type: 'string', minLength: 1, maxLength: DIARY_OPENING_MAX_CHARS } },
  ['opening'],
);

// generate_colonist (docs/09, Phase 3 Contract 8): one batch of 5 colonists. The AI supplies only
// names, a backstory, and bio facts — never stats, jobs, traits, wages, or cash. Structural bounds
// live here; word-count, charset, and name-uniqueness rules live in narrator/castBatch.ts.
export const CAST_BATCH_SIZE = 5;
export const CAST_NAME_CANDIDATE_PATTERN = "^[A-Za-zÀ-ÿ' -]{2,24}$";
export const CAST_BACKSTORY_MIN_WORDS = 80;
export const CAST_BACKSTORY_MAX_WORDS = 180;
// Generous hard cap on characters so hostile or runaway text is bounded before word counting.
export const CAST_BACKSTORY_MAX_CHARS = 1600;

export const GENERATE_COLONIST_JSON_SCHEMA = responseSchema(
  {
    colonists: {
      type: 'array',
      minItems: CAST_BATCH_SIZE,
      maxItems: CAST_BATCH_SIZE,
      items: responseSchema(
        {
          slot: { type: 'integer', minimum: 1, maximum: CAST_BATCH_SIZE },
          nameCandidates: {
            type: 'array',
            minItems: 1,
            maxItems: 3,
            items: { type: 'string', minLength: 2, maxLength: 24 },
          },
          backstory: { type: 'string', minLength: 1, maxLength: CAST_BACKSTORY_MAX_CHARS },
          bioFacts: {
            type: 'array',
            minItems: 2,
            maxItems: 4,
            items: { type: 'string', minLength: 1, maxLength: BIO_FACT_TEXT_MAX_CHARS },
          },
        },
        ['slot', 'nameCandidates', 'backstory', 'bioFacts'],
      ),
    },
  },
  ['colonists'],
);

export const generateColonistResponse = z
  .object({
    colonists: z
      .array(
        z
          .object({
            slot: z.number().int().min(1).max(CAST_BATCH_SIZE),
            nameCandidates: z.array(z.string()).min(1).max(3),
            backstory: z.string().max(CAST_BACKSTORY_MAX_CHARS),
            bioFacts: z.array(z.string().max(BIO_FACT_TEXT_MAX_CHARS)).min(2).max(4),
          })
          .strict(),
      )
      .length(CAST_BATCH_SIZE),
  })
  .strict();
export type GenerateColonistResponse = z.infer<typeof generateColonistResponse>;

const relationshipDelta = z
  .object({
    type: z.literal('relationship_delta'),
    source: z.number().int(),
    target: z.number().int(),
    dimension: z.enum(['affinity', 'romance']),
    amount: z.number().int().finite(),
  })
  .strict();

const moodDelta = z
  .object({
    type: z.literal('mood_delta'),
    colonistId: z.number().int(),
    amount: z.number().int().finite(),
  })
  .strict();

const addMemory = z
  .object({
    type: z.literal('add_memory'),
    colonistId: z.number().int(),
    text: z.string().trim().min(1).max(MEMORY_TEXT_MAX_CHARS),
    importance: z.number().int().min(1).max(5),
    tags: z.array(z.string().trim().min(1).max(40)).max(5),
  })
  .strict();

const updateBioFact = z
  .object({
    type: z.literal('update_bio_fact'),
    colonistId: z.number().int(),
    op: z.enum(['add', 'remove']),
    text: z.string().trim().min(1).max(BIO_FACT_TEXT_MAX_CHARS),
  })
  .strict();

const updateRelationshipNote = z
  .object({
    type: z.literal('update_relationship_note'),
    source: z.number().int(),
    target: z.number().int(),
    text: z.string().trim().min(1).max(RELATIONSHIP_NOTE_MAX_CHARS),
  })
  .strict();

const colonistLeavesTavern = z
  .object({
    type: z.literal('colonist_leaves_tavern'),
    colonistId: z.number().int(),
  })
  .strict();

const moneyDelta = z
  .object({
    type: z.literal('money_delta'),
    entity: z.enum(['tavern', 'colonist']),
    colonistId: z.number().int().nullable(),
    amount: z.number().int().finite(),
  })
  .strict();

const inventoryDelta = z
  .object({
    type: z.literal('inventory_delta'),
    itemKey: z.string().trim().min(1),
    amount: z.number().int().finite(),
  })
  .strict();

const reputationDelta = z
  .object({
    type: z.literal('reputation_delta'),
    amount: z.number().int().finite(),
  })
  .strict();

const relationshipStep = z
  .object({
    type: z.literal('relationship_step'),
    source: z.number().int(),
    target: z.number().int(),
    step: z.enum(RELATIONSHIP_STEPS),
  })
  .strict();

const scheduleFollowup = z
  .object({
    type: z.literal('schedule_followup'),
    hint: z.string().trim().min(1).max(FOLLOWUP_HINT_MAX_CHARS),
    participants: z.array(z.number().int()),
    earliestDay: z.number().int().positive(),
    expiresDay: z.number().int().positive().nullable(),
  })
  .strict();

export const effectSchema = z.discriminatedUnion('type', [
  relationshipDelta,
  moodDelta,
  addMemory,
  updateBioFact,
  updateRelationshipNote,
  colonistLeavesTavern,
  moneyDelta,
  inventoryDelta,
  reputationDelta,
  relationshipStep,
  scheduleFollowup,
]);

export type Effect = z.infer<typeof effectSchema>;
export type RelationshipDeltaEffect = z.infer<typeof relationshipDelta>;
export type MoodDeltaEffect = z.infer<typeof moodDelta>;
export type AddMemoryEffect = z.infer<typeof addMemory>;
export type UpdateBioFactEffect = z.infer<typeof updateBioFact>;
export type UpdateRelationshipNoteEffect = z.infer<typeof updateRelationshipNote>;
export type ColonistLeavesTavernEffect = z.infer<typeof colonistLeavesTavern>;
export type MoneyDeltaEffect = z.infer<typeof moneyDelta>;
export type InventoryDeltaEffect = z.infer<typeof inventoryDelta>;
export type ReputationDeltaEffect = z.infer<typeof reputationDelta>;
export type RelationshipStepEffect = z.infer<typeof relationshipStep>;
export type ScheduleFollowupEffect = z.infer<typeof scheduleFollowup>;

// The shared response shape (docs/09 "Response envelope"). `stance` is only meaningful for
// resolve_player_action (docs/09 task table); other tasks simply omit it. Effects are typed
// loosely here (unknown[]) — the validator parses each element individually so one malformed
// effect drops alone rather than failing the whole envelope (docs/09 step 2/3).
export const aiResponseEnvelopeShape = z.object({
  narration: z
    .string()
    .trim()
    .min(1, 'narration is required')
    .max(NARRATION_MAX_CHARS, 'narration exceeds cap'),
  stance: z.enum(['played', 'reframed', 'deflected']).optional(),
  effects: z.array(z.unknown()).default([]),
  followupHint: z.string().trim().max(FOLLOWUP_HINT_MAX_CHARS).nullable().optional(),
});

export type AiResponseEnvelopeShape = z.infer<typeof aiResponseEnvelopeShape>;
export type Stance = 'played' | 'reframed' | 'deflected';

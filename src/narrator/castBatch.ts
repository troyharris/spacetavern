import { WORLD_BIBLE } from '../content/world-bible.js';
import {
  BIO_FACT_TEXT_MAX_CHARS,
  CAST_BACKSTORY_MAX_WORDS,
  CAST_BACKSTORY_MIN_WORDS,
  CAST_BATCH_SIZE,
  CAST_NAME_CANDIDATE_PATTERN,
  generateColonistResponse,
} from '../shared/effects.js';

// generate_colonist (docs/09 Contract 8): prompt assembly and validation for one batch of 5
// colonists. The model supplies names, a backstory, and bio facts only — every stat, job, trait,
// wage, and cash value comes from the rolled archetype and never leaves the sim's authority.

/** The archetype fields the model is allowed to see (docs/09: id, job, age, pronouns, traits, hint). */
export interface CastPromptArchetype {
  id: number;
  job: string;
  age: number;
  pronouns: string;
  traits: readonly string[];
  archetypeHint: string;
}

export interface CastBatchRequest {
  /** Exactly CAST_BATCH_SIZE archetypes; position + 1 is the response `slot`. */
  archetypes: readonly CastPromptArchetype[];
  playerName: string;
  /** Names already chosen in earlier batches. */
  takenNames: readonly string[];
}

export interface ValidatedBatchColonist {
  slot: number;
  name: string;
  backstory: string;
  bioFacts: string[];
}

export type CastBatchValidation =
  { outcome: 'ok'; colonists: ValidatedBatchColonist[] } | { outcome: 'failed'; reason: string };

const NAME_PATTERN = new RegExp(CAST_NAME_CANDIDATE_PATTERN);
const HAS_LETTER = /[A-Za-zÀ-ÿ]/;

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
  return fenceMatch ? fenceMatch[1]!.trim() : trimmed;
}

function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed === '' ? 0 : trimmed.split(/\s+/).length;
}

/** Validates one batch response against the Contract 8 ladder. Pure; no I/O. */
export function validateCastBatch(
  raw: string,
  ctx: { playerName: string; takenNames: readonly string[] },
): CastBatchValidation {
  let json: unknown;
  try {
    json = JSON.parse(stripCodeFences(raw));
  } catch {
    return { outcome: 'failed', reason: 'response was not valid JSON' };
  }
  const parsed = generateColonistResponse.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      outcome: 'failed',
      reason: `response shape invalid: ${issue ? `${issue.path.join('.')} ${issue.message}` : 'unknown'}`,
    };
  }

  const entries = [...parsed.data.colonists].sort((a, b) => a.slot - b.slot);
  if (entries.some((entry, index) => entry.slot !== index + 1)) {
    return {
      outcome: 'failed',
      reason: `slots must be exactly 1..${CAST_BATCH_SIZE}, one entry each`,
    };
  }

  const taken = new Set<string>([
    ...ctx.takenNames.map(normalizeName),
    normalizeName(ctx.playerName),
  ]);
  const colonists: ValidatedBatchColonist[] = [];

  for (const entry of entries) {
    for (const candidate of entry.nameCandidates) {
      if (!NAME_PATTERN.test(candidate) || !HAS_LETTER.test(candidate)) {
        return {
          outcome: 'failed',
          reason: `slot ${entry.slot}: name candidate "${candidate.slice(0, 40)}" must be 2-24 letters, spaces, hyphens, or apostrophes`,
        };
      }
    }
    const chosen = entry.nameCandidates.find((candidate) => !taken.has(normalizeName(candidate)));
    if (chosen === undefined) {
      return {
        outcome: 'failed',
        reason: `slot ${entry.slot}: every name candidate is already taken; offer distinct names`,
      };
    }
    const name = chosen.trim().replace(/\s+/g, ' ');
    taken.add(normalizeName(name));

    const words = wordCount(entry.backstory);
    if (words < CAST_BACKSTORY_MIN_WORDS || words > CAST_BACKSTORY_MAX_WORDS) {
      return {
        outcome: 'failed',
        reason: `slot ${entry.slot}: backstory is ${words} words; it must be ${CAST_BACKSTORY_MIN_WORDS}-${CAST_BACKSTORY_MAX_WORDS}`,
      };
    }

    const bioFacts = entry.bioFacts.map((fact) => fact.trim());
    if (bioFacts.some((fact) => fact === '' || fact.length > BIO_FACT_TEXT_MAX_CHARS)) {
      return {
        outcome: 'failed',
        reason: `slot ${entry.slot}: each bio fact must be 1-${BIO_FACT_TEXT_MAX_CHARS} characters`,
      };
    }

    colonists.push({ slot: entry.slot, name, backstory: entry.backstory.trim(), bioFacts });
  }

  return { outcome: 'ok', colonists };
}

export function castBatchSystemPrompt(): string {
  return `${WORLD_BIBLE}

Task: generate_colonist — register five new colonists of the outpost. For each slot you are given a fixed archetype (job, age, pronouns, traits, and a seed of tension). Invent who that person is. Rules:
- Return exactly one entry per slot 1..${CAST_BATCH_SIZE}.
- "nameCandidates": 1-3 distinct names, best first, 2-24 characters of letters, spaces, hyphens, or apostrophes only. They must differ from every name already taken and from the keeper's name. A mix of heritages befits a company colony.
- "backstory": ${CAST_BACKSTORY_MIN_WORDS}-${CAST_BACKSTORY_MAX_WORDS} words, in the third person, grounded in the archetype and its seed of tension. Honor the tone constraints above: restraint over spectacle, nothing explicit, nothing gratuitous.
- "bioFacts": 2-4 short, concrete facts of at most ${BIO_FACT_TEXT_MAX_CHARS} characters each (habits, belongings, history).
- Do not contradict the archetype, and never invent wages, cash, mood, jobs, or traits. Colonists are working people, not heroes or villains.`;
}

export function castBatchUserPrompt(request: CastBatchRequest): string {
  const lines = request.archetypes.map(
    (a, index) =>
      `Slot ${index + 1} (colonist #${a.id}): ${a.job}, age ${a.age}, ${a.pronouns}; traits: ${a.traits.join(', ')}; seed: ${a.archetypeHint}`,
  );
  const taken = request.takenNames.length > 0 ? request.takenNames.join(', ') : '(none yet)';
  return [
    `The keeper's name: ${request.playerName}`,
    `Names already taken: ${taken}`,
    '',
    'Archetypes for this batch:',
    ...lines,
  ].join('\n');
}

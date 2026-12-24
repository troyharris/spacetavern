import { describe, expect, it } from 'vitest';
import { createFixtureAiClient } from '../ai/index.js';
import { PROMPT_BUDGET_CHARS } from './budget.js';
import {
  castBatchSystemPrompt,
  castBatchUserPrompt,
  validateCastBatch,
  type CastPromptArchetype,
} from './castBatch.js';
import { fixtureBackstory, fixtureCastBatchResponse } from './castFixture.js';
import { generateColonistBatch } from './tasks.js';

const ARCHETYPES: CastPromptArchetype[] = [1, 2, 3, 4, 5].map((id) => ({
  id,
  job: 'hauler',
  age: 30 + id,
  pronouns: 'they/them',
  traits: ['stoic', 'generous'],
  archetypeHint: `hint ${id}`,
}));

const CTX = { playerName: 'Riley', takenNames: [] as string[] };

interface Entry {
  slot: number;
  nameCandidates: string[];
  backstory: string;
  bioFacts: string[];
}

function entry(slot: number, overrides: Partial<Entry> = {}): Entry {
  return {
    slot,
    nameCandidates: [`Person ${String.fromCharCode(64 + slot)}`],
    backstory: fixtureBackstory(),
    bioFacts: ['A fact.', 'Another fact.'],
    ...overrides,
  };
}

function batch(mutate?: (entries: Entry[]) => Entry[]): string {
  const entries = [1, 2, 3, 4, 5].map((slot) => entry(slot));
  return JSON.stringify({ colonists: mutate ? mutate(entries) : entries });
}

function failure(raw: string, ctx = CTX): string {
  const result = validateCastBatch(raw, ctx);
  if (result.outcome !== 'failed') throw new Error('expected validation to fail');
  return result.reason;
}

describe('validateCastBatch', () => {
  it('accepts a valid batch and keeps the first unique candidate as the name', () => {
    const result = validateCastBatch(batch(), CTX);
    expect(result.outcome).toBe('ok');
    if (result.outcome !== 'ok') return;
    expect(result.colonists.map((c) => c.slot)).toEqual([1, 2, 3, 4, 5]);
    expect(result.colonists[0]!.name).toBe('Person A');
  });

  it('accepts a fenced response and out-of-order slots', () => {
    const raw = '```json\n' + batch((e) => [...e].reverse()) + '\n```';
    const result = validateCastBatch(raw, CTX);
    expect(result.outcome).toBe('ok');
    if (result.outcome === 'ok')
      expect(result.colonists.map((c) => c.slot)).toEqual([1, 2, 3, 4, 5]);
  });

  it('rejects non-JSON and wrong shapes', () => {
    expect(failure('nope')).toMatch(/not valid JSON/);
    expect(failure(JSON.stringify({ colonists: [] }))).toMatch(/shape invalid/);
    expect(failure(JSON.stringify({ colonists: [], extra: 1 }))).toMatch(/shape invalid/);
  });

  it('rejects a wrong slot set (duplicate, missing, out of range)', () => {
    expect(failure(batch((e) => e.map((x, i) => (i === 4 ? { ...x, slot: 1 } : x))))).toMatch(
      /slots must be exactly/,
    );
    expect(failure(batch((e) => e.map((x, i) => (i === 4 ? { ...x, slot: 6 } : x))))).toMatch(
      /shape invalid/,
    );
  });

  it('chooses the first candidate that is unique, case-insensitively', () => {
    const raw = batch((e) =>
      e.map((x) =>
        x.slot === 1 ? { ...x, nameCandidates: ['TAKEN ONE', 'riley', 'Fresh Name'] } : x,
      ),
    );
    const result = validateCastBatch(raw, { ...CTX, takenNames: ['taken one'] });
    expect(result.outcome === 'ok' && result.colonists[0]!.name).toBe('Fresh Name');
  });

  it('fails when no candidate is unique (taken, earlier in batch, or the player)', () => {
    const allTaken = batch((e) =>
      e.map((x) => (x.slot === 1 ? { ...x, nameCandidates: ['Riley', 'RILEY'] } : x)),
    );
    expect(failure(allTaken)).toMatch(/slot 1: every name candidate is already taken/);

    const dupInBatch = batch((e) =>
      e.map((x) => (x.slot === 2 ? { ...x, nameCandidates: ['person a'] } : x)),
    );
    expect(failure(dupInBatch)).toMatch(/slot 2: every name candidate is already taken/);
  });

  it('rejects bad charset and length in any candidate', () => {
    for (const bad of ['R2D2', 'Bad<script>', 'A', 'x'.repeat(25), '  ', '--', 'Name\nBreak']) {
      const raw = batch((e) => e.map((x) => (x.slot === 3 ? { ...x, nameCandidates: [bad] } : x)));
      expect(failure(raw), bad).toMatch(/slot 3: name candidate|shape invalid/);
    }
    const ok = batch((e) =>
      e.map((x) => (x.slot === 3 ? { ...x, nameCandidates: ["D'Arcy-Núñez Åke"] } : x)),
    );
    expect(validateCastBatch(ok, CTX).outcome).toBe('ok');
  });

  it('enforces backstory word bounds (79 fails, 80 and 180 pass, 181 fails)', () => {
    const withWords = (n: number) =>
      batch((e) => e.map((x) => (x.slot === 1 ? { ...x, backstory: fixtureBackstory(n) } : x)));
    expect(failure(withWords(79))).toMatch(/slot 1: backstory is 79 words/);
    expect(validateCastBatch(withWords(80), CTX).outcome).toBe('ok');
    expect(validateCastBatch(withWords(180), CTX).outcome).toBe('ok');
    expect(failure(withWords(181))).toMatch(/slot 1: backstory is 181 words/);
  });

  it('enforces bio fact count and length', () => {
    const facts = (bioFacts: string[]) =>
      batch((e) => e.map((x) => (x.slot === 1 ? { ...x, bioFacts } : x)));
    expect(failure(facts(['one']))).toMatch(/shape invalid/);
    expect(failure(facts(['a', 'b', 'c', 'd', 'e']))).toMatch(/shape invalid/);
    expect(failure(facts(['a', 'x'.repeat(121)]))).toMatch(/shape invalid/);
    expect(failure(facts(['a', '   ']))).toMatch(/bio fact/);
    expect(validateCastBatch(facts(['a', 'x'.repeat(120)]), CTX).outcome).toBe('ok');
  });

  it('bounds hostile oversized text without throwing', () => {
    const huge = 'x'.repeat(200_000);
    expect(
      failure(batch((e) => e.map((x) => (x.slot === 1 ? { ...x, backstory: huge } : x)))),
    ).toMatch(/shape invalid/);
    const hugeName = batch((e) =>
      e.map((x) => (x.slot === 1 ? { ...x, nameCandidates: [huge] } : x)),
    );
    const reason = failure(hugeName);
    expect(reason.length).toBeLessThan(200); // the offending text is truncated in the report
  });

  it('ignores model-supplied stats: extra keys fail the strict schema', () => {
    const raw = batch((e) => e.map((x) => (x.slot === 1 ? ({ ...x, wageRate: 99 } as Entry) : x)));
    expect(failure(raw)).toMatch(/shape invalid/);
  });
});

describe('generate_colonist prompt', () => {
  it('carries the world bible tone, archetypes, taken names, and the player — never stats', () => {
    const system = castBatchSystemPrompt();
    expect(system).toContain('Explicit sexual content and gratuitous gore are out');
    const user = castBatchUserPrompt({
      archetypes: ARCHETYPES,
      playerName: 'Riley',
      takenNames: ['Ada Okafor'],
    });
    expect(user).toContain("The keeper's name: Riley");
    expect(user).toContain('Names already taken: Ada Okafor');
    expect(user).toContain(
      'Slot 1 (colonist #1): hauler, age 31, they/them; traits: stoic, generous',
    );
    expect(user).toContain('seed: hint 5');
    expect(user).not.toMatch(/wage|cash|mood|sociab/i);
  });

  it('stays inside the generate_colonist prompt budget with 20 taken names', () => {
    const user = castBatchUserPrompt({
      archetypes: ARCHETYPES.map((a) => ({ ...a, archetypeHint: 'x'.repeat(200) })),
      playerName: 'P'.repeat(60),
      takenNames: Array.from({ length: 20 }, () => 'N'.repeat(24)),
    });
    expect(user.length).toBeLessThan(PROMPT_BUDGET_CHARS.generate_colonist);
  });
});

describe('generateColonistBatch', () => {
  const request = { archetypes: ARCHETYPES, playerName: 'Riley', takenNames: [] };

  it('returns validated colonists from the fixture client', async () => {
    const client = createFixtureAiClient({ generate_colonist: fixtureCastBatchResponse });
    const result = await generateColonistBatch(client, request);
    expect(result.outcome).toBe('ok');
    if (result.outcome === 'ok') {
      expect(result.colonists.map((c) => c.name)).toEqual([
        'Colonist A',
        'Colonist B',
        'Colonist C',
        'Colonist D',
        'Colonist E',
      ]);
      expect(result.requestUser.length).toBeLessThan(PROMPT_BUDGET_CHARS.generate_colonist);
    }
  });

  it('fails (for the caller to persist) on an invalid response', async () => {
    const client = createFixtureAiClient({ generate_colonist: 'garbage' });
    const result = await generateColonistBatch(client, request);
    expect(result.outcome).toBe('failed');
    expect(result.attempts[0]?.outcome).toBe('validate_failed');
  });
});

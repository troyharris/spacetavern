import { describe, expect, it } from 'vitest';
import { createFixtureAiClient } from '../ai/index.js';
import { BEAT_SEEDS, UNPROMPTED_SEED } from '../content/beat-seeds.js';
import { STARTER_CAST } from '../content/starter-cast.js';
import type { SimColonist, SimState } from '../sim/types.js';
import { buildBeatBrief } from './brief.js';
import { continuingThreadSituation, CONTINUING_THREAD_SEED_ID } from './scheduler.js';
import { dailySummary, narrateBeat, resolvePlayerAction } from './tasks.js';

function presentColonist(id: number, overrides: Partial<SimColonist> = {}): SimColonist {
  const seed = STARTER_CAST.find((s) => s.id === id);
  if (!seed) throw new Error(`no starter cast seed for id ${id}`);
  return {
    id: seed.id,
    name: seed.name,
    age: seed.age,
    pronouns: seed.pronouns,
    sociability: seed.sociability,
    present: true,
    departsAfterTick: 8,
    job: seed.job,
    wageRate: seed.wageRate,
    portraitRef: null,
    traits: seed.traits,
    mood: seed.mood,
    cash: seed.cash,
    intoxication: 0,
    status: 'active' as const,
    presentTicksToday: [],
    bioFacts: seed.bioFacts,
    ...overrides,
  };
}

function fixtureState(): SimState {
  return {
    day: 2,
    tick: 4,
    phase: 'evening',
    colonists: [presentColonist(1), presentColonist(2, { present: false })],
    relationships: [
      {
        kindSinceDay: 0,
        source: 1,
        target: 0,
        affinity: 15,
        romance: 0,
        note: 'still tense from the card game',
        kind: 'neutral' as const,
      },
    ],
    tavern: {
      beatBudgetToday: 3,
      cash: 220,
      reputation: 3,
      revenueToday: 8,
      drinksToday: 2,
      openingCash: 0,
      costOfGoodsToday: 0,
      restockSpendToday: 0,
      otherIncomeToday: 0,
      otherExpenseToday: 0,
      upkeep: 18,
      insolvencySinceDay: null,
      unpromptedActionsToday: 0,
    },
    menu: [
      {
        key: 'swill',
        name: 'cheap swill',
        displayOrder: 0,
        unitCost: 2,
        referencePrice: 4,
        price: 4,
        stock: 24,
        pendingRestock: 0,
      },
      {
        key: 'lager',
        name: 'standard lager',
        displayOrder: 1,
        unitCost: 3,
        referencePrice: 6,
        price: 6,
        stock: 16,
        pendingRestock: 0,
      },
      {
        key: 'imported_spirit',
        name: 'imported spirit',
        displayOrder: 2,
        unitCost: 6,
        referencePrice: 10,
        price: 10,
        stock: 8,
        pendingRestock: 0,
      },
    ],
    economy: { colonyEventHistory: [], wageIndex: 1, supplyCostIndex: 1, activeShoves: [] },
  };
}

const seedById = (id: string) => {
  const seed = BEAT_SEEDS.find((s) => s.id === id);
  if (!seed) throw new Error(`no beat seed ${id}`);
  return seed;
};

const FOLLOWUPS = { currentDay: 1, liveFollowupCount: 0 };

describe('narrateBeat — prompt assembly (golden; review diffs before re-blessing)', () => {
  it('produces a stable system and user prompt', async () => {
    const state = fixtureState();
    const seed = seedById('confides-in-you');
    const brief = buildBeatBrief({
      beatId: 1,
      seed,
      state,
      participantIds: [1],
      memoriesByColonist: { 1: [{ text: 'Won big at cards last week.', importance: 4, day: 1 }] },
      playerName: 'Riley',
    });

    let capturedSystem = '';
    let capturedUser = '';
    const client = createFixtureAiClient({
      narrate_beat: (request) => {
        capturedSystem = request.system;
        capturedUser = request.user;
        return JSON.stringify({ narration: 'Okafor leans in.', effects: [] });
      },
    });

    const result = await narrateBeat(client, brief, [1], [1, 2], FOLLOWUPS);
    expect(result.outcome).toBe('ok');
    expect(capturedUser).toContain(
      'cheap swill (swill) costs exactly 4 scrip per pour and has exactly 24 units in stock.',
    );
    expect(capturedUser).toContain(
      'imported spirit (imported_spirit) costs exactly 10 scrip per pour and has exactly 8 units in stock.',
    );
    expect(capturedSystem).toMatchSnapshot();
    expect(capturedUser).toMatchSnapshot();
  });
});

describe('narrateBeat — scheduler briefs (golden; review diffs before re-blessing)', () => {
  async function capture(
    brief: ReturnType<typeof buildBeatBrief>,
    mode: 'decision' | 'autonomous' | 'window',
    present: number[],
  ) {
    let system = '';
    let user = '';
    const client = createFixtureAiClient({
      narrate_beat: (request) => {
        system = request.system;
        user = request.user;
        return JSON.stringify({ narration: 'The moment arrives.', effects: [] });
      },
    });
    const result = await narrateBeat(client, brief, present, [1, 2], FOLLOWUPS, undefined, {
      mode,
      phase: 'opening',
    });
    expect(result.outcome).toBe('ok');
    return { system, user };
  }

  const bothPresent = (): SimState => ({
    ...fixtureState(),
    colonists: [presentColonist(1), presentColonist(2)],
  });

  it('a tavern decision names no participant and lists no hot context', async () => {
    const brief = buildBeatBrief({
      beatId: 4,
      seed: seedById('company-rep-cut'),
      state: bothPresent(),
      participantIds: [],
      memoriesByColonist: {},
      playerName: 'Riley',
    });
    expect(brief).toMatchObject({ class: 'tavern_decision', participants: [] });
    const { system, user } = await capture(brief, 'decision', [1, 2]);
    expect(system).toMatchSnapshot();
    expect(user).toMatchSnapshot();
  });

  it('a pair brief carries both participants’ hot context', async () => {
    const brief = buildBeatBrief({
      beatId: 5,
      seed: seedById('argument-flares'),
      state: bothPresent(),
      participantIds: [1, 2],
      memoriesByColonist: { 2: [{ text: 'Was shorted on a shift.', importance: 3, day: 1 }] },
      playerName: 'Riley',
    });
    expect(brief.participants).toEqual([1, 2]);
    const { system, user } = await capture(brief, 'window', [1, 2]);
    expect(system).toMatchSnapshot();
    expect(user).toMatchSnapshot();
  });

  it('a follow-up brief wraps the stored hint in the authored situation', async () => {
    const brief = buildBeatBrief({
      beatId: 6,
      seed: {
        id: CONTINUING_THREAD_SEED_ID,
        class: 'followup',
        situation: continuingThreadSituation('The missing crate comes up again.', 'decision'),
      },
      state: bothPresent(),
      participantIds: [2],
      memoriesByColonist: {},
      playerName: 'Riley',
    });
    const { system, user } = await capture(brief, 'decision', [1, 2]);
    expect(system).toMatchSnapshot();
    expect(user).toMatchSnapshot();
  });
});

describe('narrateBeat — mode variants (golden; review diffs before re-blessing)', () => {
  async function capture(
    variant: { mode: 'decision' | 'autonomous' | 'window'; phase: 'opening' | 'closing' },
    opening?: string,
  ) {
    const brief = buildBeatBrief({
      beatId: 3,
      seed: seedById('confides-in-you'),
      state: fixtureState(),
      participantIds: [1, 2],
      memoriesByColonist: {},
      playerName: 'Riley',
    });
    let system = '';
    let user = '';
    const client = createFixtureAiClient({
      narrate_beat: (request) => {
        system = request.system;
        user = request.user;
        return JSON.stringify({ narration: 'The moment plays out.', effects: [] });
      },
    });
    const result = await narrateBeat(client, brief, [1, 2], [1, 2], FOLLOWUPS, undefined, {
      ...variant,
      openingNarration: opening ?? null,
    });
    expect(result.outcome).toBe('ok');
    return { system, user };
  }

  it('autonomous plays the whole beat through', async () => {
    const { system, user } = await capture({ mode: 'autonomous', phase: 'opening' });
    expect(system).toMatchSnapshot();
    expect(user).not.toContain('What already happened:');
    expect(user).toMatchSnapshot();
  });

  it('window opening stops at the brink', async () => {
    const { system, user } = await capture({ mode: 'window', phase: 'opening' });
    expect(system).toMatchSnapshot();
    expect(user).not.toContain('What already happened:');
  });

  it('window closing carries the stored opening', async () => {
    const { system, user } = await capture(
      { mode: 'window', phase: 'closing' },
      'Voices rise at the bar.',
    );
    expect(system).toMatchSnapshot();
    expect(user).toMatchSnapshot();
    expect(user).toContain('What already happened:\nVoices rise at the bar.');
  });

  it('a decision opening is unchanged by the variant parameter', async () => {
    const withDefault = await capture({ mode: 'decision', phase: 'opening' });
    expect(withDefault.system).toContain(
      'end mid-moment, awaiting their response. Do not resolve it.',
    );
  });
});

describe('narrateBeat — terminal failure', () => {
  it('returns failure without manufacturing substitute narration', async () => {
    const state = fixtureState();
    const seed = seedById('price-complaint');
    const brief = buildBeatBrief({
      beatId: 1,
      seed,
      state,
      participantIds: [1],
      memoriesByColonist: {},
      playerName: 'Riley',
    });
    const client = createFixtureAiClient({});
    const result = await narrateBeat(client, brief, [1], [1, 2], FOLLOWUPS);
    expect(result.outcome).toBe('failed');
    expect('narration' in result).toBe(false);
  });
});

describe('resolvePlayerAction — unprompted brief (golden; review diffs before re-blessing)', () => {
  it('produces a stable system and user prompt for a named participant', async () => {
    const brief = buildBeatBrief({
      beatId: 7,
      seed: UNPROMPTED_SEED,
      state: fixtureState(),
      participantIds: [1],
      memoriesByColonist: { 1: [{ text: 'Won big at cards last week.', importance: 4, day: 1 }] },
      playerName: 'Riley',
    });
    expect(brief.class).toBe('unprompted');
    expect(brief.situation).toBe('The keeper does something unprompted while the room carries on.');

    let capturedSystem = '';
    let capturedUser = '';
    const client = createFixtureAiClient({
      resolve_player_action: (request) => {
        capturedSystem = request.system;
        capturedUser = request.user;
        return JSON.stringify({ narration: 'Okafor notices.', stance: 'played', effects: [] });
      },
    });
    const text = 'I set the good bottle where Okafor can see it.';
    const result = await resolvePlayerAction(client, brief, text, [1, 2], [1, 2], FOLLOWUPS);
    expect(result.outcome).toBe('ok');
    expect(capturedUser).toContain(text);
    expect(capturedUser).toContain('Room occupants and valid witness IDs');
    expect(capturedUser).toContain('costs exactly 4 scrip per pour');
    expect(capturedSystem).toMatchSnapshot();
    expect(capturedUser).toMatchSnapshot();
  });

  it('works with no named participants (empty hot context)', () => {
    const brief = buildBeatBrief({
      beatId: 8,
      seed: UNPROMPTED_SEED,
      state: fixtureState(),
      participantIds: [],
      memoriesByColonist: {},
      playerName: 'Riley',
    });
    expect(brief.participants).toEqual([]);
    expect(brief.roomOccupants.length).toBeGreaterThan(0);
  });
});

describe('resolvePlayerAction', () => {
  const state = fixtureState();
  const seed = seedById('price-complaint');
  const brief = buildBeatBrief({
    beatId: 1,
    seed,
    state,
    participantIds: [1],
    memoriesByColonist: {},
    playerName: 'Riley',
  });

  it('succeeds and preserves stance on a valid response', async () => {
    let systemPrompt = '';
    const client = createFixtureAiClient({
      resolve_player_action: (request) => {
        systemPrompt = request.system;
        return JSON.stringify({
          narration: 'You wave off the complaint.',
          stance: 'played',
          effects: [],
        });
      },
    });
    const result = await resolvePlayerAction(client, brief, 'I shrug.', [1], [1, 2], FOLLOWUPS);
    expect(result.outcome).toBe('ok');
    if (result.outcome !== 'ok') throw new Error('expected ok');
    expect(result.stance).toBe('played');
    expect(result.narration).toBe('You wave off the complaint.');
    expect(systemPrompt).toContain('only response turn for this beat');
    expect(systemPrompt).toContain('invite a second response');
  });

  it('fails when the response is not valid JSON', async () => {
    const client = createFixtureAiClient({ resolve_player_action: 'not even json' });
    const result = await resolvePlayerAction(
      client,
      brief,
      'I buy a round.',
      [1],
      [1, 2],
      FOLLOWUPS,
    );
    expect(result.outcome).toBe('failed');
    expect('effects' in result).toBe(false);
  });

  it('fails when the response omits stance', async () => {
    const client = createFixtureAiClient({
      resolve_player_action: JSON.stringify({ narration: 'Fine.', effects: [] }),
    });
    const result = await resolvePlayerAction(
      client,
      brief,
      'I buy a round.',
      [1],
      [1, 2],
      FOLLOWUPS,
    );
    expect(result.outcome).toBe('failed');
    expect(result.attempts[0]?.outcome).toBe('validate_failed');
    expect(result.attempts[0]?.errorMessage).toMatch(/stance is required/);
  });
});

describe('dailySummary', () => {
  it('succeeds on a valid response with empty effects', async () => {
    const client = createFixtureAiClient({
      daily_summary: JSON.stringify({ narration: 'A quiet page in the log.' }),
    });
    const result = await dailySummary(client, 'the day journal');
    expect(result.outcome).toBe('ok');
    if (result.outcome !== 'ok') throw new Error('expected ok');
    expect(result.effects).toEqual([]);
  });

  it('drops any effects a daily_summary response tries to propose', async () => {
    const client = createFixtureAiClient({
      daily_summary: JSON.stringify({
        narration: 'Quiet.',
        effects: [{ type: 'mood_delta', colonistId: 1, amount: 5 }],
      }),
    });
    const result = await dailySummary(client, 'the day journal');
    expect(result.outcome).toBe('ok');
    if (result.outcome !== 'ok') throw new Error('expected ok');
    expect(result.effects).toEqual([]);
  });

  it('returns validated diary lines and reports the rejected ones', async () => {
    const client = createFixtureAiClient({
      daily_summary: JSON.stringify({
        narration: 'Quiet.',
        effects: [],
        diaryLines: [
          { colonistId: 1, text: 'I poured until close.' },
          { colonistId: 2, text: 'I stayed late.' },
          { colonistId: 9, text: 'Not on the list.' },
        ],
      }),
    });
    const result = await dailySummary(client, 'the day journal', [
      { id: 1, name: 'Ana' },
      { id: 2, name: 'Bo' },
    ]);
    if (result.outcome !== 'ok') throw new Error('expected ok');
    expect(result.diaryLines.map((l) => l.colonistId)).toEqual([1, 2]);
    expect(result.rejectedDiaryLines).toEqual([{ colonistId: 9, reason: 'unknown_colonist' }]);
  });

  it('sends the eligible colonists in the prompt and the diary-line schema to the model', async () => {
    let seen: { user: string; schema: object } | undefined;
    const client = createFixtureAiClient({
      daily_summary: (request) => {
        seen = { user: request.user, schema: request.jsonSchema ?? {} };
        return JSON.stringify({ narration: 'Quiet.', effects: [], diaryLines: [] });
      },
    });
    await dailySummary(client, 'the day journal', [{ id: 4, name: 'Dee' }]);
    expect(seen!.user).toContain('- id 4: Dee');
    expect(JSON.stringify(seen!.schema)).toContain('diaryLines');
  });

  it('fails when most diary lines are invalid, so the ladder retries', async () => {
    const client = createFixtureAiClient({
      daily_summary: JSON.stringify({
        narration: 'Quiet.',
        effects: [],
        diaryLines: [{ colonistId: 9, text: 'x' }],
      }),
    });
    const result = await dailySummary(client, 'the day journal', [{ id: 1, name: 'Ana' }]);
    expect(result.outcome).toBe('failed');
    expect(result.attempts[0]?.errorMessage).toMatch(/mostly invalid/);
  });

  it('fails without emitting a deterministic ledger substitute', async () => {
    const client = createFixtureAiClient({});
    const result = await dailySummary(client, 'the day journal');
    expect(result.outcome).toBe('failed');
    expect('narration' in result).toBe(false);
  });
});

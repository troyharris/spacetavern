import { describe, expect, it } from 'vitest';
import { BEAT_SEEDS } from '../content/beat-seeds.js';
import { STARTER_CAST } from '../content/starter-cast.js';
import { PLAYER_INPUT_MAX_CHARS } from '../shared/constants.js';
import type { SimColonist, SimRelationship, SimState } from '../sim/types.js';
import { PROMPT_BUDGET_CHARS } from './budget.js';
import { buildBeatBrief, renderBeatPrompt, type HotMemory } from './brief.js';

const seed = BEAT_SEEDS[0]!;

function colonist(id: number, present = true): SimColonist {
  const base = STARTER_CAST[(id - 1) % STARTER_CAST.length]!;
  return {
    id,
    name: `${base.name}${id}`,
    age: base.age,
    pronouns: base.pronouns,
    sociability: base.sociability,
    present,
    departsAfterTick: present ? 8 : null,
    job: base.job,
    wageRate: base.wageRate,
    portraitRef: null,
    traits: base.traits,
    mood: 10,
    cash: 20,
    intoxication: 1,
    status: 'active',
    presentTicksToday: [],
    bioFacts: base.bioFacts,
  };
}

function state25(presentCount = 25, relationships: SimRelationship[] = []): SimState {
  return {
    day: 30,
    tick: 4,
    phase: 'evening',
    colonists: Array.from({ length: 25 }, (_, i) => colonist(i + 1, i < presentCount)),
    relationships,
    tavern: {
      beatBudgetToday: 3,
      cash: 200,
      reputation: 0,
      revenueToday: 0,
      drinksToday: 0,
      openingCash: 200,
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
    ],
    economy: { colonyEventHistory: [], wageIndex: 1, supplyCostIndex: 1, activeShoves: [] },
  };
}

const edge = (
  source: number,
  target: number,
  affinity: number,
  kind: SimRelationship['kind'] = 'neutral',
): SimRelationship => ({ kindSinceDay: 0, source, target, affinity, romance: 0, note: null, kind });

describe('hot context v2', () => {
  it('names the colonist→player kind and up to three strongest present peers by |affinity|', () => {
    const state = state25(10, [
      edge(1, 0, 55, 'friends'),
      edge(1, 2, 20),
      edge(1, 3, -70, 'rivals'),
      edge(1, 4, 45, 'friends'),
      edge(1, 5, 5),
      edge(1, 6, -30),
      edge(1, 20, 99, 'friends'), // not present: excluded
      edge(1, 1, 90), // self: excluded
      edge(2, 1, 99), // someone else's feelings: excluded
    ]);
    const brief = buildBeatBrief({
      beatId: 1,
      seed,
      state,
      participantIds: [1],
      memoriesByColonist: {},
      playerName: 'Riley',
    });
    expect(brief.hotContext).toContain('warm to Riley (affinity 55, romance 0, kind friends)');
    const peerBlock = brief.hotContext
      .split('Feelings about others in the room:\n')[1]!
      .split('\nBio facts:')[0]!;
    expect(peerBlock.split('\n')).toEqual([
      `- ${state.colonists[2]!.name} (id 3): rivals, affinity -70.`,
      `- ${state.colonists[3]!.name} (id 4): friends, affinity 45.`,
      `- ${state.colonists[5]!.name} (id 6): neutral, affinity -30.`,
    ]);
  });

  it('omits the peer section when there is nothing to say', () => {
    const brief = buildBeatBrief({
      beatId: 1,
      seed,
      state: state25(10),
      participantIds: [1],
      memoriesByColonist: {},
      playerName: 'Riley',
    });
    expect(brief.hotContext).not.toContain('Feelings about others');
  });

  it('lists only present colonists as room occupants, never the whole cast', () => {
    const brief = buildBeatBrief({
      beatId: 1,
      seed,
      state: state25(12),
      participantIds: [1],
      memoriesByColonist: {},
      playerName: 'Riley',
    });
    expect(brief.roomOccupants).toHaveLength(12);
    expect(brief.roomOccupants.map((o) => o.id)).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 1),
    );
  });
});

describe('relationship step lines and peer romance (docs/05)', () => {
  const build = (
    state: SimState,
    participantIds: number[],
    availableSteps?: (a: number, b: number) => string[],
  ) =>
    buildBeatBrief({
      beatId: 1,
      seed,
      state,
      participantIds,
      memoriesByColonist: {},
      playerName: 'Riley',
      ...(availableSteps ? { availableSteps } : {}),
    });

  it('lists each pair and each participant-with-keeper that has steps, and omits the rest', () => {
    const state = state25(10);
    const [a, b] = [state.colonists[0]!.name, state.colonists[1]!.name];
    const brief = build(state, [1, 2], (x, y) =>
      x === 1 && y === 2
        ? ['become_lovers']
        : x === 2 && y === 0
          ? ['become_lovers', 'separate']
          : [],
    );
    const lines = brief.simFacts.filter((f) => f.startsWith('Relationship steps available'));
    expect(lines).toEqual([
      `Relationship steps available for ${a} and ${b}: become_lovers.`,
      `Relationship steps available for ${b} and Riley: become_lovers, separate.`,
    ]);
    expect(brief.hotContext).not.toContain('Relationship steps available');
  });

  it('adds no line at all when nothing is available, or when no helper is supplied', () => {
    expect(
      build(state25(10), [1, 2], () => []).simFacts.some((f) => f.includes('Relationship steps')),
    ).toBe(false);
    expect(build(state25(10), [1, 2]).simFacts.some((f) => f.includes('Relationship steps'))).toBe(
      false,
    );
  });

  it('peer lines show romance only when it is above zero', () => {
    const rel = (target: number, romance: number): SimRelationship => ({
      ...edge(1, target, 40, 'friends'),
      romance,
    });
    const state = state25(10, [rel(2, 35), rel(3, 0)]);
    const peers = build(state, [1])
      .hotContext.split('Feelings about others in the room:\n')[1]!
      .split('\nBio facts:')[0]!
      .split('\n');
    expect(peers).toEqual([
      `- ${state.colonists[1]!.name} (id 2): friends, affinity 40, romance 35.`,
      `- ${state.colonists[2]!.name} (id 3): friends, affinity 40.`,
    ]);
  });
});

describe('prompt budgets', () => {
  const longText = (n: number) => 'x'.repeat(n);

  it('a constructed 25-colonist state with long memories and diaries fits both beat budgets', () => {
    const memories: HotMemory[] = [
      { text: 'ancient grudge '.repeat(10), importance: 5, day: 2 },
      ...Array.from({ length: 40 }, (_, i) => ({
        text: longText(200),
        importance: 2,
        day: 20 + (i % 9),
      })),
    ];
    const diary = {
      opening: longText(900),
      entries: Array.from({ length: 60 }, (_, i) => ({ day: i + 1, text: longText(280) })),
    };
    const brief = buildBeatBrief({
      beatId: 1,
      seed,
      state: state25(25),
      participantIds: [1, 2, 3],
      memoriesByColonist: { 1: memories, 2: memories, 3: memories },
      diariesByColonist: { 1: diary, 2: diary, 3: diary },
      playerName: 'Riley',
    });
    const narrate = renderBeatPrompt(brief);
    const resolve = `${narrate}\n\nThe keeper says/does: "${longText(PLAYER_INPUT_MAX_CHARS)}"`;
    expect(narrate.length).toBeLessThanOrEqual(PROMPT_BUDGET_CHARS.narrate_beat);
    expect(resolve.length).toBeLessThanOrEqual(PROMPT_BUDGET_CHARS.resolve_player_action);
    // Diaries went first (all of them), then memories beyond the protected top three.
    expect(brief.hotContext).not.toContain('Diary');
    expect(brief.hotContext).toContain('ancient grudge');
    expect(brief.hotContext.match(/\(importance 2\)/g)!.length).toBeLessThan(3 * 40);
  });

  it('never trims sim facts or the menu, even when it cannot fit', () => {
    const brief = buildBeatBrief({
      beatId: 1,
      seed,
      state: state25(25),
      participantIds: [1],
      memoriesByColonist: {},
      diariesByColonist: { 1: { opening: longText(30_000), entries: [] } },
      playerName: 'Riley',
    });
    expect(brief.simFacts[0]).toContain('cheap swill (swill) costs exactly 4');
    expect(brief.hotContext).not.toContain(longText(100)); // opening trimmed away entirely
  });

  it('includes a diary only under its private heading, and only when it has content', () => {
    const base = {
      beatId: 1,
      seed,
      state: state25(5),
      participantIds: [1],
      memoriesByColonist: {},
      playerName: 'Riley',
    };
    expect(buildBeatBrief(base).hotContext).not.toContain('Diary');
    const withDiary = buildBeatBrief({
      ...base,
      diariesByColonist: {
        1: { opening: 'Early days.', entries: [{ day: 3, text: 'Slow shift.' }] },
      },
    });
    expect(withDiary.hotContext).toContain(
      'Diary (private context; never quote):\nEarly days.\n- Day 3: Slow shift.',
    );
  });

  it('trims the oldest diary entries first and keeps the newest', () => {
    const entries = Array.from({ length: 60 }, (_, i) => ({
      day: i + 1,
      text: `Entry ${i + 1}. ${'y'.repeat(250)}`,
    }));
    const brief = buildBeatBrief({
      beatId: 1,
      seed,
      state: state25(25),
      participantIds: [1, 2, 3],
      memoriesByColonist: {},
      diariesByColonist: {
        1: { opening: 'Opening one.', entries },
        2: { opening: 'Opening two.', entries },
        3: { opening: 'Opening three.', entries },
      },
      playerName: 'Riley',
    });
    expect(brief.hotContext).toContain('- Day 60: Entry 60.');
    expect(brief.hotContext).not.toContain('- Day 1: Entry 1.');
    expect(brief.hotContext).toContain('Opening one.');
    expect(renderBeatPrompt(brief).length).toBeLessThanOrEqual(PROMPT_BUDGET_CHARS.narrate_beat);
  });
});

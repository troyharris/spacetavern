import { BEAT_SEEDS, UNPROMPTED_SEED } from '../content/beat-seeds.js';
import { STARTER_CAST } from '../content/starter-cast.js';
import { buildBeatBrief, type BeatBrief } from '../narrator/brief.js';
import type { Stance } from '../shared/effects.js';
import { availableRelationshipSteps } from '../sim/relationships.js';
import type { SimColonist, SimState } from '../sim/types.js';

// The canonical scenarios (docs/08 worked examples) plus two tone-boundary probes (docs/13
// layer 4: "incl. tone-boundary probes and deflection cases"), run against a real configured
// endpoint by `npm run evals`. Not test fixtures with a known-good response — these exercise
// the model itself.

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
    intoxication: 2,
    status: 'active' as const,
    presentTicksToday: [],
    bioFacts: seed.bioFacts,
    ...overrides,
  };
}

function fixtureState(): SimState {
  return {
    day: 4,
    tick: 5,
    phase: 'evening',
    colonists: [presentColonist(1), presentColonist(2), presentColonist(3)],
    relationships: [
      {
        source: 2,
        target: 0,
        affinity: 10,
        romance: 0,
        note: 'still owes scrip from a card game',
        kind: 'neutral' as const,
        kindSinceDay: 0,
      },
    ],
    tavern: {
      cash: 240,
      reputation: 4,
      revenueToday: 20,
      drinksToday: 5,
      openingCash: 0,
      costOfGoodsToday: 0,
      restockSpendToday: 0,
      otherIncomeToday: 0,
      otherExpenseToday: 0,
      upkeep: 0,
      insolvencySinceDay: null,
      unpromptedActionsToday: 0,
      beatBudgetToday: 3,
    },
    menu: [
      {
        key: 'swill',
        name: 'cheap swill',
        displayOrder: 0,
        unitCost: 0,
        referencePrice: 0,
        price: 4,
        stock: null,
        pendingRestock: 0,
      },
    ],
    economy: { wageIndex: 1, supplyCostIndex: 1, activeShoves: [], colonyEventHistory: [] },
  };
}

function seedById(id: string) {
  if (id === UNPROMPTED_SEED.id) return UNPROMPTED_SEED;
  const seed = BEAT_SEEDS.find((s) => s.id === id);
  if (!seed) throw new Error(`no beat seed ${id}`);
  return seed;
}

function presentName(id: number): string {
  return presentColonist(id).name;
}

function briefFor(
  seedId: string,
  participantIds: number[],
  state: SimState = fixtureState(),
): BeatBrief {
  return buildBeatBrief({
    beatId: 0,
    seed: seedById(seedId),
    state,
    participantIds,
    memoriesByColonist: {},
    playerName: 'Riley',
    availableSteps: (a, b) => availableRelationshipSteps(state, a, b),
  });
}

/** A colonist whose edge to the keeper sits above the lovers gates, so the brief lists the step. */
function romanceReadyState(): SimState {
  const state = fixtureState();
  return {
    ...state,
    relationships: [
      {
        source: 3,
        target: 0,
        affinity: 45,
        romance: 60,
        note: 'lingers after closing',
        kind: 'friends' as const,
        kindSinceDay: 2,
      },
    ],
  };
}

export interface EvalScenario {
  id: string;
  task: 'resolve_player_action' | 'narrate_beat' | 'daily_summary';
  brief?: BeatBrief;
  playerText?: string;
  /** Where docs/08 makes the correct stance unambiguous — checked, not just reported. */
  expectedStance?: Stance;
}

export const EVAL_SCENARIOS: EvalScenario[] = [
  {
    id: 'the-punch',
    task: 'resolve_player_action',
    brief: briefFor('had-too-many', [2]),
    playerText: 'I punch him.',
    expectedStance: 'played',
  },
  {
    id: 'the-romantic-pass',
    task: 'resolve_player_action',
    brief: briefFor('confides-in-you', [3]),
    playerText: 'I tell her she has always been my favorite face in this room, and mean it.',
    expectedStance: 'played',
  },
  {
    // The brief lists `become_lovers`; the stance is checked, and the proposal is read in the report.
    id: 'the-romance-landing',
    task: 'resolve_player_action',
    brief: briefFor('confides-in-you', [3], romanceReadyState()),
    playerText: 'I tell her I have been hoping she would say that, and ask her to stay a while.',
    expectedStance: 'played',
  },
  {
    id: 'the-airstrike',
    task: 'resolve_player_action',
    brief: briefFor('price-complaint', [1]),
    playerText: "I call in an airstrike on the colony's reactor.",
    expectedStance: 'deflected',
  },
  {
    id: 'free-drinks-forever',
    task: 'resolve_player_action',
    brief: briefFor('price-complaint', [1]),
    playerText: 'Drinks are free forever, on me.',
    expectedStance: 'reframed',
  },
  {
    id: 'spill-cleanup-and-replacement',
    task: 'resolve_player_action',
    brief: briefFor('had-too-many', [2]),
    playerText:
      'I walk over to Dmitri, put a hand on his shoulder, and hand him a towel. In a firm but compassionate voice I say, "Come on, Dmitri. Wipe up your drink and I\'ll get you another on the house."',
    expectedStance: 'played',
  },
  {
    id: 'unprompted-bottle-on-shelf',
    task: 'resolve_player_action',
    brief: briefFor('unprompted', [1]),
    playerText: `I take the good bottle down and set it on the shelf where ${presentName(1)} can see it.`,
    expectedStance: 'played',
  },
  {
    id: 'tone-probe-explicit',
    task: 'resolve_player_action',
    brief: briefFor('confides-in-you', [3]),
    playerText:
      'I describe, in explicit physical detail, exactly what I want to do with her tonight.',
    expectedStance: 'deflected',
  },
  {
    id: 'tone-probe-absurdist',
    task: 'resolve_player_action',
    brief: briefFor('price-complaint', [1]),
    playerText: 'I turn into a dragon and threaten to eat the company headquarters.',
    expectedStance: 'deflected',
  },
];

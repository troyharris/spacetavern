import { CURRENCY_NAME } from '../content/tuning.js';
import { PLAYER_ID, PLAYER_INPUT_MAX_CHARS } from '../shared/constants.js';
import {
  MAX_EFFECTS_PER_RESPONSE,
  MAX_MEMORIES_PER_COLONIST_PER_RESPONSE,
} from '../shared/effects.js';
import type { SimColonist, SimRelationship, SimState } from '../sim/types.js';
import {
  PROMPT_BUDGET_CHARS,
  trimContextToBudget,
  type TrimmableContext,
  type TrimmableDiary,
} from './budget.js';

// Beat briefs + hot context (docs/09 prompt assembly, docs/05 hot memory tier). The brief —
// not the model — defines what a beat is about (docs/07): situation + sim facts come from the
// seed and current state; hot context is stat line + bio_facts + top-K memories + relationship
// line per participant. Never the journal, never full history (docs/05). Memories are supplied
// by the caller (the orchestrator reads them from the store) — narrator does no I/O (docs/11).

export interface HotMemory {
  text: string;
  /** Effective importance after decay (docs/05); the caller ranks and drops decayed memories. */
  importance: number;
  day: number;
}

/** Private diary context for a participant (docs/05 warm tier); never shown to the player. */
export type DiaryContext = TrimmableDiary;

export interface BeatBrief {
  beatId: number;
  seedId: string;
  class: string;
  participants: number[];
  /** Parallel to `participants` for prompt and player-facing context without parsing prose. */
  participantNames: string[];
  day: number;
  tick: number;
  situation: string;
  simFacts: string[];
  roomOccupants: {
    id: number;
    name: string;
    job: string;
    mood: number;
    intoxication: number;
  }[];
  effectBudget: {
    maxTotal: number;
    maxMemoriesPerColonist: number;
  };
  hotContext: string;
}

/** Colonist↔colonist relationship lines per participant, by |affinity| (docs/05 hot context v2). */
const MAX_PEER_RELATIONSHIP_LINES = 3;

/** Reserve for the player's text (+ wrapper) in `resolve_player_action`, so briefs fit both tasks. */
const PLAYER_TEXT_RESERVE_CHARS = PLAYER_INPUT_MAX_CHARS + 64;

function moodBucket(mood: number): string {
  if (mood >= 60) return 'in great spirits';
  if (mood >= 20) return 'in a good mood';
  if (mood >= -20) return 'even-keeled';
  if (mood >= -60) return 'in a foul mood';
  return 'in a dark place';
}

function cashBucket(cash: number): string {
  if (cash <= 5) return 'nearly broke';
  if (cash <= 25) return 'watching their scrip';
  return 'comfortable on cash';
}

const INTOXICATION_WORDS = [
  'sober',
  'one drink in',
  'a couple drinks in',
  'getting loose',
  'pretty drunk',
  'wrecked',
];

function intoxicationLine(level: number): string {
  return INTOXICATION_WORDS[Math.min(Math.max(level, 0), INTOXICATION_WORDS.length - 1)] ?? 'sober';
}

function presenceLine(c: SimColonist): string {
  return `${moodBucket(c.mood)}, ${intoxicationLine(c.intoxication)}, ${cashBucket(c.cash)}`;
}

function relationshipLine(
  colonistId: number,
  relationships: SimRelationship[],
  playerName: string,
): string {
  const rel = relationships.find((r) => r.source === colonistId && r.target === PLAYER_ID);
  if (!rel) return `No history yet with ${playerName}.`;
  const affinityWord =
    rel.affinity >= 40 ? 'warm to' : rel.affinity <= -40 ? 'cold toward' : 'neutral toward';
  const romanceLine = rel.romance >= 40 ? ' There is real romantic interest.' : '';
  const noteLine = rel.note ? ` Note: ${rel.note}` : '';
  return `${affinityWord} ${playerName} (affinity ${rel.affinity}, romance ${rel.romance}, kind ${rel.kind}).${romanceLine}${noteLine}`;
}

/** Up to three of this colonist's strongest feelings about other *present* colonists. */
function peerRelationshipLines(c: SimColonist, state: SimState): string[] {
  const presentById = new Map(
    state.colonists.filter((o) => o.present && o.id !== c.id).map((o) => [o.id, o]),
  );
  return state.relationships
    .filter((r) => r.source === c.id && presentById.has(r.target) && r.affinity !== 0)
    .sort((a, b) => Math.abs(b.affinity) - Math.abs(a.affinity) || a.target - b.target)
    .slice(0, MAX_PEER_RELATIONSHIP_LINES)
    .map((r) => {
      const other = presentById.get(r.target)!;
      const note = r.note ? ` Note: ${r.note}` : '';
      const romance = r.romance > 0 ? `, romance ${r.romance}` : '';
      return `- ${other.name} (id ${other.id}): ${r.kind}, affinity ${r.affinity}${romance}.${note}`;
    });
}

function diaryBlock(diary: DiaryContext | null): string | null {
  if (!diary || (diary.opening === '' && diary.entries.length === 0)) return null;
  const lines = [
    ...(diary.opening ? [diary.opening] : []),
    ...diary.entries.map((e) => `- Day ${e.day}: ${e.text}`),
  ];
  return `Diary (private context; never quote):\n${lines.join('\n')}`;
}

function hotContextBlock(
  c: SimColonist,
  state: SimState,
  memories: HotMemory[],
  diary: DiaryContext | null,
  playerName: string,
): string {
  const traits = c.traits.length ? c.traits.join(', ') : 'no strong traits noted';
  const bioFacts = c.bioFacts.length
    ? c.bioFacts.map((f) => `- ${f}`).join('\n')
    : '- (nothing on file yet)';
  const memoryLines = memories.length
    ? memories.map((m) => `- (importance ${m.importance}) ${m.text}`).join('\n')
    : '- (no memories yet)';
  const peers = peerRelationshipLines(c, state);
  return [
    `## ${c.name} (${c.job}), id ${c.id}`,
    `Identity: age ${c.age ?? 'unknown'}; pronouns ${c.pronouns ?? 'unspecified'}; wage rate ${c.wageRate ?? 0} scrip.`,
    `Traits: ${traits}.`,
    `Right now: ${presenceLine(c)}.`,
    `Relationship: ${relationshipLine(c.id, state.relationships, playerName)}`,
    ...(peers.length ? [`Feelings about others in the room:\n${peers.join('\n')}`] : []),
    `Bio facts:\n${bioFacts}`,
    `Memories:\n${memoryLines}`,
    ...(diaryBlock(diary) ? [diaryBlock(diary)!] : []),
  ].join('\n');
}

/** The user prompt shared by `narrate_beat` and `resolve_player_action` (before the player's text). */
export function renderBeatPrompt(brief: BeatBrief): string {
  const occupants = brief.roomOccupants.length
    ? brief.roomOccupants
        .map(
          (occupant) =>
            `- id ${occupant.id}: ${occupant.name} (${occupant.job}), mood ${occupant.mood}, intoxication ${occupant.intoxication}`,
        )
        .join('\n')
    : '- (the room is empty)';
  return [
    `Situation: ${brief.situation}`,
    `Sim facts:\n${brief.simFacts.map((f) => `- ${f}`).join('\n')}`,
    `Room occupants and valid witness IDs:\n${occupants}`,
    `Hot context:\n${brief.hotContext}`,
    `Effect budget: at most ${brief.effectBudget.maxTotal} total effects and at most ${brief.effectBudget.maxMemoriesPerColonist} add_memory effects per colonist. Deflected actions must have zero effects.`,
    `Currency is "${CURRENCY_NAME}".`,
  ].join('\n\n');
}

/**
 * Sim-fact lines naming the `relationship_step`s that are available right now (docs/05): one per
 * participant pair, then one per participant with the keeper. A pair with nothing available gets
 * no line. The sim helper is injected (narrator imports sim types only, docs/11).
 */
function relationshipStepFacts(
  participants: SimColonist[],
  playerName: string,
  availableSteps: (a: number, b: number) => string[],
): string[] {
  const lines: string[] = [];
  const add = (a: number, b: number, nameA: string, nameB: string): void => {
    const steps = availableSteps(a, b);
    if (steps.length) {
      lines.push(`Relationship steps available for ${nameA} and ${nameB}: ${steps.join(', ')}.`);
    }
  };
  for (let i = 0; i < participants.length; i++) {
    for (let j = i + 1; j < participants.length; j++) {
      add(participants[i]!.id, participants[j]!.id, participants[i]!.name, participants[j]!.name);
    }
  }
  for (const c of participants) add(c.id, PLAYER_ID, c.name, playerName);
  return lines;
}

export function buildBeatBrief(params: {
  beatId: number;
  seed: { id: string; class: string; situation: string };
  state: SimState;
  participantIds: number[];
  /** Ranked best-first by effective importance, decayed memories already dropped. */
  memoriesByColonist: Record<number, HotMemory[]>;
  diariesByColonist?: Record<number, DiaryContext>;
  playerName: string;
  /** Steps whose sim gates are met for a pair (the orchestrator binds the sim helper to its state). */
  availableSteps?: (a: number, b: number) => string[];
}): BeatBrief {
  const { beatId, seed, state, participantIds, memoriesByColonist, playerName } = params;
  const participants = participantIds
    .map((id) => state.colonists.find((c) => c.id === id))
    .filter((c): c is SimColonist => c !== undefined);
  const menuFacts = state.menu.map(
    (item) =>
      `${item.name} (${item.key}) costs exactly ${item.price} ${CURRENCY_NAME} per pour and has ${
        item.stock === null ? 'unlimited' : `exactly ${item.stock} units`
      } in stock.`,
  );

  const brief: BeatBrief = {
    beatId,
    seedId: seed.id,
    class: seed.class,
    participants: participantIds,
    participantNames: participants.map((c) => c.name),
    day: state.day,
    tick: state.tick,
    situation: seed.situation,
    simFacts: [
      ...menuFacts,
      ...participants.map((c) => `${c.name} is ${presenceLine(c)}.`),
      ...(params.availableSteps
        ? relationshipStepFacts(participants, playerName, params.availableSteps)
        : []),
    ],
    // Present colonists only: bounded by tavern seating (docs/03), never the whole cast.
    roomOccupants: state.colonists
      .filter((colonist) => colonist.present)
      .map((colonist) => ({
        id: colonist.id,
        name: colonist.name,
        job: colonist.job,
        mood: colonist.mood,
        intoxication: colonist.intoxication,
      })),
    effectBudget: {
      maxTotal: MAX_EFFECTS_PER_RESPONSE,
      maxMemoriesPerColonist: MAX_MEMORIES_PER_COLONIST_PER_RESPONSE,
    },
    hotContext: '',
  };

  // Fit the prompt to its budget by trimming only diaries and low-importance memories
  // (docs/09). Both beat tasks share this brief, so reserve room for the player's text.
  const budget = PROMPT_BUDGET_CHARS.resolve_player_action - PLAYER_TEXT_RESERVE_CHARS;
  const render = (contexts: TrimmableContext<HotMemory>[]): string =>
    participants
      .map((c, i) =>
        hotContextBlock(c, state, contexts[i]!.memories, contexts[i]!.diary, playerName),
      )
      .join('\n\n');
  const fitted = trimContextToBudget<HotMemory>(
    participants.map((c) => ({
      memories: memoriesByColonist[c.id] ?? [],
      diary: params.diariesByColonist?.[c.id] ?? null,
    })),
    (contexts) => renderBeatPrompt({ ...brief, hotContext: render(contexts) }).length,
    budget,
  );
  return { ...brief, hotContext: render(fitted.contexts) };
}

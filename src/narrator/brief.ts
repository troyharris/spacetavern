import type { BeatSeed } from '../content/beat-seeds.js';
import { CURRENCY_NAME } from '../content/tuning.js';
import { PLAYER_ID } from '../shared/constants.js';
import {
  MAX_EFFECTS_PER_RESPONSE,
  MAX_MEMORIES_PER_COLONIST_PER_RESPONSE,
} from '../shared/effects.js';
import type { SimColonist, SimRelationship, SimState } from '../sim/types.js';

// Beat briefs + hot context (docs/09 prompt assembly, docs/05 hot memory tier). The brief —
// not the model — defines what a beat is about (docs/07): situation + sim facts come from the
// seed and current state; hot context is stat line + bio_facts + top-K memories + relationship
// line per participant. Never the journal, never full history (docs/05). Memories are supplied
// by the caller (the orchestrator reads them from the store) — narrator does no I/O (docs/11).

export interface HotMemory {
  text: string;
  importance: number;
  day: number;
}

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

const TOP_MEMORIES_PER_COLONIST = 5; // docs/05 assumption: K=5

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
  return `${affinityWord} ${playerName} (affinity ${rel.affinity}, romance ${rel.romance}).${romanceLine}${noteLine}`;
}

function hotContextBlock(
  c: SimColonist,
  relationships: SimRelationship[],
  memories: HotMemory[],
  playerName: string,
): string {
  const traits = c.traits.length ? c.traits.join(', ') : 'no strong traits noted';
  const bioFacts = c.bioFacts.length
    ? c.bioFacts.map((f) => `- ${f}`).join('\n')
    : '- (nothing on file yet)';
  const topMemories = [...memories]
    .sort((a, b) => b.importance - a.importance || b.day - a.day)
    .slice(0, TOP_MEMORIES_PER_COLONIST);
  const memoryLines = topMemories.length
    ? topMemories.map((m) => `- (importance ${m.importance}) ${m.text}`).join('\n')
    : '- (no memories yet)';
  return [
    `## ${c.name} (${c.job}), id ${c.id}`,
    `Identity: age ${c.age ?? 'unknown'}; pronouns ${c.pronouns ?? 'unspecified'}; wage rate ${c.wageRate ?? 0} scrip.`,
    `Traits: ${traits}.`,
    `Right now: ${presenceLine(c)}.`,
    `Relationship: ${relationshipLine(c.id, relationships, playerName)}`,
    `Bio facts:\n${bioFacts}`,
    `Memories:\n${memoryLines}`,
  ].join('\n');
}

export function buildBeatBrief(params: {
  beatId: number;
  seed: BeatSeed;
  state: SimState;
  participantIds: number[];
  memoriesByColonist: Record<number, HotMemory[]>;
  playerName: string;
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

  return {
    beatId,
    seedId: seed.id,
    class: seed.class,
    participants: participantIds,
    participantNames: participants.map((c) => c.name),
    day: state.day,
    tick: state.tick,
    situation: seed.situation,
    simFacts: [...menuFacts, ...participants.map((c) => `${c.name} is ${presenceLine(c)}.`)],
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
    hotContext: participants
      .map((c) =>
        hotContextBlock(c, state.relationships, memoriesByColonist[c.id] ?? [], playerName),
      )
      .join('\n\n'),
  };
}

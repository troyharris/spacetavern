import { describe, expect, it } from 'vitest';
import { createFixtureAiClient } from '../ai/index.js';
import { BEAT_SEEDS } from '../content/beat-seeds.js';
import { STARTER_CAST } from '../content/starter-cast.js';
import { buildBeatBrief, renderBeatPrompt } from '../narrator/brief.js';
import { PROMPT_BUDGET_CHARS } from '../narrator/budget.js';
import { PLAYER_ID } from '../shared/constants.js';
import * as beatRepo from '../store/beatRepo.js';
import { openDb } from '../store/db.js';
import { listJournal, loadGame, saveSnapshot } from '../store/gameRepo.js';
import { insertMemory, memoryCandidatesByColonist } from '../store/memoryRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { loadHotMemories } from './beats.js';
import { createNewGame } from './orchestrator.js';
import { snapshotToSimState } from './stateMapping.js';
import { resolveBeatAndSettle } from './testHelpers.js';

function setupGame() {
  const db = openDb(':memory:');
  runMigrations(db);
  const gameId = createNewGame(db, { playerName: 'Riley', backstory: '' }, { seed: 1 });
  return { db, gameId };
}

const mem = (colonistId: number, day: number, importance: number, text: string) => ({
  colonistId,
  day,
  importance,
  text,
  tags: [],
});

describe('memoryCandidatesByColonist (bounded store query)', () => {
  it('keeps importance 5 forever, drops stale non-5 rows past 240 days, and caps at 50', () => {
    const { db, gameId } = setupGame();
    insertMemory(db, gameId, mem(1, 2, 5, 'forever'));
    insertMemory(db, gameId, mem(1, 2, 4, 'too old'));
    insertMemory(db, gameId, mem(1, 300 - 240, 4, 'boundary: exactly 240 days old')); // day 60
    insertMemory(db, gameId, mem(1, 61, 1, 'just inside'));
    for (let i = 0; i < 80; i++) insertMemory(db, gameId, mem(2, 290, 2, `filler ${i}`));

    const rows = memoryCandidatesByColonist(db, gameId, [1, 2], 300);
    expect(rows[1]!.map((r) => r.text)).toEqual(['forever', 'just inside']);
    expect(rows[2]).toHaveLength(50);
    // Ordered importance desc, day desc, id desc.
    expect(rows[2]![0]!.text).toBe('filler 79');
  });
});

describe('loadHotMemories (store candidates + sim ranking)', () => {
  it('shows effective importance and drops decayed memories', () => {
    const { db, gameId } = setupGame();
    insertMemory(db, gameId, mem(1, 2, 5, 'the punch'));
    insertMemory(db, gameId, mem(1, 2, 1, 'spilled a drink'));
    insertMemory(db, gameId, mem(1, 2, 3, 'owed a favor'));

    // Day 8: the importance-1 memory is 6 days old and still counts.
    expect(loadHotMemories(db, gameId, [1], 8)[1]!.map((m) => m.text)).toEqual([
      'the punch',
      'owed a favor',
      'spilled a drink',
    ]);
    // Day 9: it is 7 days old → effective 0 → out of hot context (row still exists).
    expect(loadHotMemories(db, gameId, [1], 9)[1]!.map((m) => m.text)).toEqual([
      'the punch',
      'owed a favor',
    ]);
    // Day 32: importance 3 lost one point (30 days) and shows as 2.
    expect(loadHotMemories(db, gameId, [1], 32)[1]).toEqual([
      { text: 'the punch', importance: 5, day: 2 },
      { text: 'owed a favor', importance: 2, day: 2 },
    ]);
    expect(memoryCandidatesByColonist(db, gameId, [1], 9)[1]).toHaveLength(3); // never deleted
  });
});

describe('demo gate: a constructed 25-colonist state', () => {
  it('produces a beat brief under budget with the day-2 importance-5 memory and without a stale low one', () => {
    const { db, gameId } = setupGame();
    insertMemory(db, gameId, mem(1, 2, 5, 'Watched the airlock accident that took her brother.'));
    insertMemory(db, gameId, mem(1, 2, 1, 'Complained about the lager.'));
    for (let i = 0; i < 12; i++)
      insertMemory(db, gameId, mem(1, 20 + i, 3, `Recent chatter ${i}.`));

    const snapshot = loadGame(db, gameId)!;
    const base = snapshotToSimState(snapshot);
    const template = base.colonists[0]!;
    const state = {
      ...base,
      day: 30,
      tick: 4,
      colonists: Array.from({ length: 25 }, (_, i) => ({
        ...template,
        id: i + 1,
        name: i < STARTER_CAST.length ? STARTER_CAST[i]!.name : `Colonist${i + 1}`,
        present: true,
        departsAfterTick: 8,
      })),
      relationships: [
        {
          source: 1,
          target: PLAYER_ID,
          affinity: 55,
          romance: 0,
          note: null,
          kind: 'friends' as const,
          kindSinceDay: 0,
        },
        {
          source: 1,
          target: 2,
          affinity: -60,
          romance: 0,
          note: null,
          kind: 'rivals' as const,
          kindSinceDay: 0,
        },
        {
          source: 2,
          target: 1,
          affinity: -45,
          romance: 0,
          note: null,
          kind: 'rivals' as const,
          kindSinceDay: 0,
        },
      ],
    };

    const brief = buildBeatBrief({
      beatId: 1,
      seed: BEAT_SEEDS[0]!,
      state,
      participantIds: [1],
      memoriesByColonist: loadHotMemories(db, gameId, [1], state.day),
      playerName: 'Riley',
    });

    expect(renderBeatPrompt(brief).length).toBeLessThanOrEqual(PROMPT_BUDGET_CHARS.narrate_beat);
    expect(brief.roomOccupants).toHaveLength(25);
    expect(brief.hotContext).toContain('Watched the airlock accident that took her brother.');
    expect(brief.hotContext).not.toContain('Complained about the lager.');
    expect(brief.hotContext).toContain('kind friends');
    expect(brief.hotContext).toContain('(id 2): rivals, affinity -60.');
    // K = 5 memories at most.
    expect(brief.hotContext.match(/- \(importance \d\)/g)).toHaveLength(5);
  });
});

describe('relationship kinds persist through beat resolution', () => {
  it('recomputes the kind after applyEffects, saves it, and journals the change', async () => {
    const { db, gameId } = setupGame();
    const snapshot = loadGame(db, gameId)!;
    saveSnapshot(db, {
      ...snapshot,
      colonists: snapshot.colonists.map((c) =>
        c.id === 1 ? { ...c, present: true, departsAfterTick: 8 } : c,
      ),
    });
    const fresh = loadGame(db, gameId)!;
    const beatId = beatRepo.createScheduledBeat(db, {
      gameId,
      day: fresh.day,
      tick: fresh.tick,
      seedId: BEAT_SEEDS[0]!.id,
    });
    const brief = buildBeatBrief({
      beatId,
      seed: BEAT_SEEDS[0]!,
      state: snapshotToSimState(fresh),
      participantIds: [1],
      memoriesByColonist: {},
      playerName: 'Riley',
    });
    beatRepo.setBeatCast(db, beatId, [1], brief);
    beatRepo.setBeatOpening(db, beatId, 'The room waits.', 'ai');

    const client = createFixtureAiClient({
      resolve_player_action: JSON.stringify({
        narration: 'She decides you are all right.',
        stance: 'played',
        effects: [
          {
            type: 'relationship_delta',
            source: 1,
            target: PLAYER_ID,
            dimension: 'affinity',
            amount: 20,
          },
          {
            type: 'relationship_delta',
            source: 1,
            target: PLAYER_ID,
            dimension: 'affinity',
            amount: 20,
          },
        ],
      }),
    });
    await resolveBeatAndSettle(db, gameId, 'I buy her a drink.', client);

    const rel = loadGame(db, gameId)!.relationships.find(
      (r) => r.sourceId === 1 && r.targetId === PLAYER_ID,
    )!;
    expect(rel.affinity).toBeGreaterThanOrEqual(40);
    expect(rel.kind).toBe('friends');
    const changed = listJournal(db, gameId).filter(
      (row) => row.type === 'relationship_kind_changed',
    );
    expect(changed).toHaveLength(1);
    expect(changed[0]!.payload).toMatchObject({
      source: 1,
      target: PLAYER_ID,
      from: 'neutral',
      to: 'friends',
    });
  });
});

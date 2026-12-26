import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { personnelResponse } from '../shared/api.js';
import { createApp } from '../server/app.js';
import * as beatRepo from '../store/beatRepo.js';
import { openDb } from '../store/db.js';
import { listJournal, loadGame, saveSnapshot } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { runBeatOpening } from './beats.js';
import { createNewGame } from './orchestrator.js';
import { injectBeat, resolveBeatAndSettle } from './testHelpers.js';

// Phase 4 Step 6 canonical scenario: the romance landing (docs/13 layer 2, docs/05 Contract 5). A
// colonist's edge to the keeper is above the lovers gates; the keeper answers; the AI proposes
// `become_lovers`; the sim applies it. The same proposal below the gates is refused and journaled.

type Db = ReturnType<typeof openDb>;

const COLONIST = 2;

function client(effects: unknown[], prompts: string[] = []): AiClient {
  return createFixtureAiClient({
    narrate_beat: (request) => {
      prompts.push(request.user);
      return JSON.stringify({ narration: 'Dmitri lingers at the end of the bar.', effects: [] });
    },
    resolve_player_action: () =>
      JSON.stringify({
        narration: 'You say it plainly, and he does not look away.',
        stance: 'played',
        effects,
      }),
  });
}

function setKeeperEdge(db: Db, gameId: number, affinity: number, romance: number): void {
  const snap = loadGame(db, gameId)!;
  saveSnapshot(db, {
    ...snap,
    relationships: [
      ...snap.relationships.filter((r) => !(r.sourceId === COLONIST && r.targetId === 0)),
      {
        sourceId: COLONIST,
        targetId: 0,
        affinity,
        romance,
        note: null,
        kind: 'neutral',
        kindSinceDay: 0,
      },
    ],
  });
}

async function playBeat(db: Db, gameId: number, ai: AiClient): Promise<number> {
  const beatId = injectBeat(db, gameId, { mode: 'decision', participants: [COLONIST], tick: 3 });
  // Run the real opening so the stored brief (with its step lines) is what the AI is shown.
  await runBeatOpening(db, gameId, beatId, ai);
  expect(beatRepo.getBeat(db, beatId)!.status).toBe('awaiting_input');
  await resolveBeatAndSettle(db, gameId, 'I tell him I would like that.', ai);
  expect(beatRepo.getBeat(db, beatId)!.status).toBe('resolved');
  return beatId;
}

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

async function personnelWord(db: Db, gameId: number, ai: AiClient) {
  const app = createApp(db, ai);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const address = server!.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const res = await fetch(`http://127.0.0.1:${port}/api/games/${gameId}/personnel`);
  const parsed = personnelResponse.parse(await res.json());
  return parsed.colonists.find((c) => c.id === COLONIST)!.relationshipToKeeper;
}

describe('canonical scenario: the romance landing', () => {
  it('a colonist→keeper edge above the gates lists the step, the proposal lands, and personnel says "your lover"', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createNewGame(db, { playerName: 'Riley', backstory: '' }, { seed: 1 });
    setKeeperEdge(db, gameId, 30, 50);
    const name = loadGame(db, gameId)!.colonists.find((c) => c.id === COLONIST)!.name;
    const prompts: string[] = [];
    const ai = client(
      [{ type: 'relationship_step', source: COLONIST, target: 0, step: 'become_lovers' }],
      prompts,
    );

    const beatId = await playBeat(db, gameId, ai);

    // The brief named the available step for the keeper pair.
    const brief = beatRepo.getBeat(db, beatId)!.brief as { simFacts: string[] };
    expect(brief.simFacts).toContain(
      `Relationship steps available for ${name} and Riley: become_lovers.`,
    );
    expect(prompts.at(-1)).toContain('Relationship steps available for');

    // The sim applied it: kind, kindSinceDay, and the journal.
    const edge = loadGame(db, gameId)!.relationships.find(
      (r) => r.sourceId === COLONIST && r.targetId === 0,
    )!;
    expect(edge).toMatchObject({ kind: 'lovers', kindSinceDay: loadGame(db, gameId)!.day });
    const rows = listJournal(db, gameId);
    expect(rows.find((r) => r.type === 'relationship_kind_changed')?.payload).toMatchObject({
      source: COLONIST,
      target: 0,
      from: 'neutral',
      to: 'lovers',
      cause: 'step',
    });
    const applied = rows.filter(
      (r) =>
        r.type === 'effect_applied' &&
        (r.payload as { effect: { type: string } }).effect.type === 'relationship_step',
    );
    expect(applied).toHaveLength(1);
    expect(applied[0]!.payload).toMatchObject({ effectsVersion: 'effects/v2' });
    expect(rows.some((r) => r.type === 'relationship_step_refused')).toBe(false);

    // Personnel shows words only.
    expect(await personnelWord(db, gameId, ai)).toEqual({ kind: 'lovers', word: 'your lover' });
    db.close();
  });

  it('the same proposal below the gates is refused and journaled; nothing applies and the brief lists no step', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createNewGame(db, { playerName: 'Riley', backstory: '' }, { seed: 1 });
    setKeeperEdge(db, gameId, 30, 49); // one point shy of the romance gate
    const ai = client([
      { type: 'relationship_step', source: COLONIST, target: 0, step: 'become_lovers' },
    ]);

    const beatId = await playBeat(db, gameId, ai);

    const brief = beatRepo.getBeat(db, beatId)!.brief as { simFacts: string[] };
    expect(brief.simFacts.some((f) => f.startsWith('Relationship steps available'))).toBe(false);

    const edge = loadGame(db, gameId)!.relationships.find(
      (r) => r.sourceId === COLONIST && r.targetId === 0,
    )!;
    expect(edge.kind).toBe('neutral');
    const rows = listJournal(db, gameId);
    expect(rows.find((r) => r.type === 'relationship_step_refused')?.payload).toEqual({
      type: 'relationship_step_refused',
      source: COLONIST,
      target: 0,
      step: 'become_lovers',
      reason: 'thresholds',
    });
    expect(
      rows.some(
        (r) =>
          r.type === 'effect_applied' &&
          (r.payload as { effect: { type: string } }).effect.type === 'relationship_step',
      ),
    ).toBe(false);
    expect(rows.some((r) => r.type === 'relationship_kind_changed')).toBe(false);
    expect((await personnelWord(db, gameId, ai)).kind).toBe('neutral');
    db.close();
  });

  it('a later separate estranges the pair and personnel says "estranged from you"', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createNewGame(db, { playerName: 'Riley', backstory: '' }, { seed: 1 });
    setKeeperEdge(db, gameId, 40, 60);
    const snap = loadGame(db, gameId)!;
    saveSnapshot(db, {
      ...snap,
      relationships: snap.relationships.map((r) =>
        r.sourceId === COLONIST && r.targetId === 0 ? { ...r, kind: 'lovers', kindSinceDay: 1 } : r,
      ),
    });
    const ai = client([
      { type: 'relationship_step', source: COLONIST, target: 0, step: 'separate' },
    ]);

    await playBeat(db, gameId, ai);

    expect(await personnelWord(db, gameId, ai)).toEqual({
      kind: 'estranged',
      word: 'estranged from you',
    });
    const kinds = listJournal(db, gameId).filter((r) => r.type === 'relationship_kind_changed');
    expect(kinds).toHaveLength(1);
    expect(kinds[0]!.payload).toMatchObject({ from: 'lovers', to: 'estranged', cause: 'step' });
    db.close();
  });
});

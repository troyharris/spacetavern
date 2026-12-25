import { describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { FATIGUE_LINES } from '../content/fatigue.js';
import { UNPROMPTED_ACTIONS_PER_EVENING } from '../sim/tuning.js';
import * as beatRepo from '../store/beatRepo.js';
import { openDb } from '../store/db.js';
import { listJournal, loadGame, saveSnapshot } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { resumeStuckBeatIfNeeded, withdrawUnprompted } from './beats.js';
import {
  advance,
  closeDay,
  ensureGame,
  getPendingBeat,
  letItPass,
  openDay,
  resolveBeat,
} from './orchestrator.js';
import { actUnpromptedAndSettle, advanceAndSettle, resolveBeatAndSettle } from './testHelpers.js';

interface Counted {
  client: AiClient;
  calls: { resolve: number; texts: string[] };
  failResolve: boolean;
}

function countingClient(): Counted {
  const state: Counted = {
    calls: { resolve: 0, texts: [] },
    failResolve: false,
    client: undefined as unknown as AiClient,
  };
  state.client = createFixtureAiClient({
    narrate_beat: () => JSON.stringify({ narration: 'Something happens.', effects: [] }),
    resolve_player_action: (request) => {
      state.calls.resolve += 1;
      state.calls.texts.push(request.user);
      return state.failResolve
        ? 'invalid response'
        : JSON.stringify({ narration: 'The room carries on.', stance: 'played', effects: [] });
    },
    daily_summary: () => JSON.stringify({ narration: 'A day at the Outpost Tavern.' }),
  });
  return state;
}

function freshGame() {
  const db = openDb(':memory:');
  runMigrations(db);
  return { db, gameId: ensureGame(db) };
}

const types = (db: ReturnType<typeof openDb>, gameId: number) =>
  listJournal(db, gameId).map((e) => e.type);

describe('actUnprompted — gating', () => {
  it('rejects with beat_pending while a beat is live', async () => {
    const { db, gameId } = freshGame();
    const c = countingClient();
    for (let i = 0; i < 8 && !getPendingBeat(db, gameId); i++) {
      await advanceAndSettle(db, gameId, c.client);
    }
    expect(getPendingBeat(db, gameId)).toBeDefined();
    const out = await actUnpromptedAndSettle(db, gameId, 'I wipe the bar.', c.client);
    expect(out).toEqual({ ok: false, reason: 'beat_pending' });
    expect(c.calls.resolve).toBe(0);
  });

  it('rejects with evening_over at tick 8 and when the tavern is closed', async () => {
    const { db, gameId } = freshGame();
    const c = countingClient();
    for (let i = 0; i < 8; i++) {
      await advanceAndSettle(db, gameId, c.client);
      const beat = getPendingBeat(db, gameId);
      if (beat) await resolveBeatAndSettle(db, gameId, 'ok', c.client);
    }
    expect(loadGame(db, gameId)?.tick).toBe(8);
    expect(await actUnpromptedAndSettle(db, gameId, 'hi', c.client)).toEqual({
      ok: false,
      reason: 'evening_over',
    });
    await closeDay(db, gameId, c.client);
    expect(await actUnpromptedAndSettle(db, gameId, 'hi', c.client)).toEqual({
      ok: false,
      reason: 'evening_over',
    });
  });

  it('rejects with game_finished for a finished game', async () => {
    const { db, gameId } = freshGame();
    db.prepare("UPDATE games SET status = 'finished' WHERE id = ?").run(gameId);
    const out = await actUnpromptedAndSettle(db, gameId, 'hi', countingClient().client);
    expect(out).toEqual({ ok: false, reason: 'game_finished' });
  });
});

describe('actUnprompted — within the cap', () => {
  it('creates one beat and one player_acted, resolves it, and advances the counter', async () => {
    const { db, gameId } = freshGame();
    const c = countingClient();
    const out = await actUnpromptedAndSettle(db, gameId, 'I polish a glass.', c.client);
    expect(out.ok && out.outcome).toBe('resolving');

    const beats = db.prepare('SELECT * FROM beats WHERE seed_id = ?').all('unprompted');
    expect(beats).toHaveLength(1);
    const acted = listJournal(db, gameId).filter((e) => e.type === 'player_acted');
    expect(acted).toHaveLength(1);
    const beatId = (acted[0]!.payload as { beatId: number }).beatId;
    expect(beatRepo.getBeat(db, beatId)).toMatchObject({
      status: 'resolved',
      seedId: 'unprompted',
      playerInput: 'I polish a glass.',
      resolutionSource: 'ai',
    });
    expect((beatRepo.getBeat(db, beatId)!.brief as { class: string }).class).toBe('unprompted');
    expect(types(db, gameId)).toContain('beat_resolved');
    expect(loadGame(db, gameId)?.tavern.unpromptedActionsToday).toBe(1);
    expect(getPendingBeat(db, gameId)).toBeUndefined();
    expect(c.calls.resolve).toBe(1);
  });

  it('casts present colonists named as whole words, case-insensitively, max 3', async () => {
    const { db, gameId } = freshGame();
    const c = countingClient();
    const snapshot = loadGame(db, gameId)!;
    // The first three colonists are seated; the fourth is not, so naming them must not cast them.
    saveSnapshot(db, {
      ...snapshot,
      colonists: snapshot.colonists.map((x, i) => ({ ...x, present: i < 3 })),
    });
    const names = snapshot.colonists.map((x) => x.name);
    const text = `I nod to ${names[2]!.toLowerCase()}, ${names[0]}, ${names[1]} and ${names[3]}.`;
    const out = await actUnpromptedAndSettle(db, gameId, text, c.client);
    expect(out.ok).toBe(true);
    const beat = db
      .prepare("SELECT participants_json AS p FROM beats WHERE seed_id = 'unprompted'")
      .get() as { p: string };
    const ids = JSON.parse(beat.p) as number[];
    expect(ids).toHaveLength(3);
    expect(ids[0]).toBe(snapshot.colonists[2]!.id); // first mention first
  });

  it('keeps the text and offers retry after a failed resolution; the same beat then resolves', async () => {
    const { db, gameId } = freshGame();
    const c = countingClient();
    c.failResolve = true;
    await actUnpromptedAndSettle(db, gameId, 'I sing.', c.client);
    const live = getPendingBeat(db, gameId)!;
    expect(live.status).toBe('awaiting_input');
    expect(live.playerInput).toBe('I sing.');
    expect(types(db, gameId)).toContain('beat_resolution_failed');

    c.failResolve = false;
    await resolveBeatAndSettle(db, gameId, live.playerInput!, c.client);
    expect(beatRepo.getBeat(db, live.id)?.status).toBe('resolved');
    // The failed attempt still spent the counter; the retry did not spend another.
    expect(loadGame(db, gameId)?.tavern.unpromptedActionsToday).toBe(1);
  });

  it('refuses let-it-pass on an unprompted beat', async () => {
    const { db, gameId } = freshGame();
    const c = countingClient();
    c.failResolve = true;
    await actUnpromptedAndSettle(db, gameId, 'I sing.', c.client);
    expect(letItPass(db, gameId, c.client)).toEqual({ ok: false, reason: 'use_withdraw' });
  });
});

describe('withdraw', () => {
  it('expires the beat, journals it, makes no AI call, and does not refund the counter', async () => {
    const { db, gameId } = freshGame();
    const c = countingClient();
    c.failResolve = true;
    await actUnpromptedAndSettle(db, gameId, 'I sing.', c.client);
    const callsBefore = c.calls.resolve;
    const beatId = getPendingBeat(db, gameId)!.id;

    expect(withdrawUnprompted(db, gameId)).toEqual({ ok: true, beatId });
    expect(beatRepo.getBeat(db, beatId)?.status).toBe('expired');
    expect(getPendingBeat(db, gameId)).toBeUndefined();
    expect(types(db, gameId)).toContain('unprompted_action_withdrawn');
    expect(c.calls.resolve).toBe(callsBefore);
    expect(loadGame(db, gameId)?.tavern.unpromptedActionsToday).toBe(1);
    // Control returns to the tick loop.
    expect(advance(db, gameId, c.client).ok).toBe(true);
  });

  it('is refused when nothing unprompted awaits retry', async () => {
    const { db, gameId } = freshGame();
    expect(withdrawUnprompted(db, gameId).ok).toBe(false);
  });
});

describe('the soft cap', () => {
  it('resolves six actions, declines the 7th and 8th with no AI call, and resets next evening', async () => {
    const { db, gameId } = freshGame();
    const c = countingClient();
    for (let i = 1; i <= UNPROMPTED_ACTIONS_PER_EVENING; i++) {
      const out = await actUnpromptedAndSettle(db, gameId, `Action ${i}.`, c.client);
      expect(out.ok && out.outcome).toBe('resolving');
    }
    expect(c.calls.resolve).toBe(6);

    const seventh = await actUnpromptedAndSettle(db, gameId, 'Action 7.', c.client);
    const eighth = await actUnpromptedAndSettle(db, gameId, 'Action 8.', c.client);
    for (const out of [seventh, eighth]) {
      expect(out.ok && out.outcome).toBe('declined');
      const payload = out.ok ? (out.entries[0]!.payload as { line: string; text: string }) : null;
      expect(FATIGUE_LINES).toContain(payload!.line);
    }
    expect(c.calls.resolve).toBe(6); // zero AI calls for the declined pair
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM beats WHERE seed_id = ?').get('unprompted'),
    ).toEqual({ n: 6 });
    expect(types(db, gameId).filter((t) => t === 'unprompted_action_declined')).toHaveLength(2);
    expect(loadGame(db, gameId)?.tavern.unpromptedActionsToday).toBe(8);

    // The declined actions keep the tick loop free, and the counter resets with the day.
    for (let i = 0; i < 8; i++) {
      await advanceAndSettle(db, gameId, c.client);
      if (getPendingBeat(db, gameId)) await resolveBeatAndSettle(db, gameId, 'ok', c.client);
    }
    expect((await closeDay(db, gameId, c.client)).ok).toBe(true);
    expect(loadGame(db, gameId)?.tavern.unpromptedActionsToday).toBe(0);
    expect(openDay(db, gameId).ok).toBe(true);
    const next = await actUnpromptedAndSettle(db, gameId, 'A new night.', c.client);
    expect(next.ok && next.outcome).toBe('resolving');
  });

  it('the counter survives a restart (reopen reloads it from the snapshot)', async () => {
    const { db, gameId } = freshGame();
    const c = countingClient();
    c.failResolve = true;
    await actUnpromptedAndSettle(db, gameId, 'one', c.client);
    expect(loadGame(db, gameId)?.tavern.unpromptedActionsToday).toBe(1);
    // A crash mid-resolution: the beat is `resolving` with nothing in flight.
    const live = getPendingBeat(db, gameId)!;
    db.prepare("UPDATE beats SET status = 'resolving' WHERE id = ?").run(live.id);
    resumeStuckBeatIfNeeded(db, gameId, c.client);
    expect(getPendingBeat(db, gameId)?.status).toBe('awaiting_input');
    expect(loadGame(db, gameId)?.tavern.unpromptedActionsToday).toBe(1);
  });
});

describe('one-shot closure', () => {
  it('the resolve prompt still forbids inviting a second response, and a resolved unprompted beat closes', async () => {
    const { db, gameId } = freshGame();
    const c = countingClient();
    await actUnpromptedAndSettle(db, gameId, 'I raise a glass.', c.client);
    expect(getPendingBeat(db, gameId)).toBeUndefined();
    expect(resolveBeat(db, gameId, 'again', c.client)).toEqual({
      ok: false,
      reason: 'no beat is awaiting input',
    });
  });
});

import { describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { TICKS_PER_EVENING } from '../content/tuning.js';
import { pendingBeatView } from '../shared/api.js';
import * as beatRepo from '../store/beatRepo.js';
import { openDb } from '../store/db.js';
import { listJournal, loadGame } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { effectiveBeatMode, retryBeatNarration, runBeatOpening } from './beats.js';
import {
  actUnprompted,
  advance,
  closeDay,
  createNewGame,
  getPendingBeat,
  runStartupIntegrityCheck,
} from './orchestrator.js';
import { forgetInFlightBeatWorkForTests } from './inFlight.js';
import {
  actUnpromptedAndSettle,
  injectBeat,
  letItPassAndSettle,
  resolveBeatAndSettle,
  settleBeatWork,
} from './testHelpers.js';

// Phase 4 Step 3 (docs/07/08/09, PHASE_4 Contract 1): beat modes, intervention windows, closing.
// Beats of non-decision modes are injected through the beat-repo helper; the scheduler that
// produces them is Step 5.

const OPENING_EFFECTS = [
  { type: 'relationship_delta', source: 2, target: 3, dimension: 'affinity', amount: -4 },
];
const CLOSING_EFFECTS = [
  { type: 'relationship_delta', source: 2, target: 3, dimension: 'affinity', amount: -6 },
  { type: 'relationship_delta', source: 3, target: 2, dimension: 'affinity', amount: -6 },
  { type: 'add_memory', colonistId: 2, text: 'Traded blows at the bar.', importance: 3, tags: [] },
  { type: 'add_memory', colonistId: 3, text: 'Traded blows at the bar.', importance: 3, tags: [] },
];

interface Calls {
  narrate: { system: string; user: string }[];
  resolve: number;
}

function clientFor(
  calls: Calls,
  overrides: { narrate?: (n: number, system: string) => string } = {},
): AiClient {
  return createFixtureAiClient({
    narrate_beat: (request) => {
      calls.narrate.push({ system: request.system, user: request.user });
      if (overrides.narrate) return overrides.narrate(calls.narrate.length, request.system);
      const closing = request.system.includes('did not step in');
      return JSON.stringify({
        narration: closing ? 'The shove lands and the room settles.' : 'Voices rise at the bar.',
        effects: closing ? CLOSING_EFFECTS : [],
      });
    },
    resolve_player_action: () => {
      calls.resolve++;
      return JSON.stringify({
        narration: 'You step between them and the heat goes out of it.',
        stance: 'played',
        effects: [
          { type: 'relationship_delta', source: 2, target: 0, dimension: 'affinity', amount: 3 },
        ],
      });
    },
    daily_summary: JSON.stringify({ narration: 'A day at the Outpost Tavern.' }),
  });
}

function setup(tick = 3) {
  const db = openDb(':memory:');
  runMigrations(db);
  const gameId = createNewGame(db, { playerName: 'Riley', backstory: '' }, { seed: 1 });
  // Park the legacy scheduled beat: the new modes are injected, not scheduled.
  const scheduled = beatRepo.findScheduledBeatForDay(db, gameId, 1);
  if (scheduled) beatRepo.expireBeat(db, scheduled.id);
  const calls: Calls = { narrate: [], resolve: 0 };
  const injected = (mode: beatRepo.BeatMode, at = tick) =>
    injectBeat(db, gameId, { mode, participants: [2, 3], tick: at });
  return { db, gameId, calls, injected };
}

const statusOf = (db: ReturnType<typeof openDb>, id: number) => beatRepo.getBeat(db, id)!.status;
const journalTypes = (db: ReturnType<typeof openDb>, gameId: number) =>
  listJournal(db, gameId).map((e) => e.type);
const affinity = (db: ReturnType<typeof openDb>, gameId: number, source: number, target: number) =>
  loadGame(db, gameId)!.relationships.find((r) => r.sourceId === source && r.targetId === target)
    ?.affinity;

describe('beat mode lifecycles', () => {
  it('decision: narrating → awaiting_input → resolving → resolved (two calls)', async () => {
    const { db, gameId, calls, injected } = setup();
    const client = clientFor(calls);
    const id = injected('decision');
    expect(statusOf(db, id)).toBe('narrating');
    await runBeatOpening(db, gameId, id, client);
    expect(statusOf(db, id)).toBe('awaiting_input');
    await resolveBeatAndSettle(db, gameId, 'I nod.', client);
    expect(statusOf(db, id)).toBe('resolved');
    expect(calls.narrate).toHaveLength(1);
    expect(calls.resolve).toBe(1);
  });

  it('autonomous: narrating → resolved in one call, journaled as beat_opened', async () => {
    const { db, gameId, calls, injected } = setup();
    const client = clientFor(calls, {
      narrate: () =>
        JSON.stringify({ narration: 'They toast and it is done.', effects: OPENING_EFFECTS }),
    });
    const id = injected('autonomous');
    await runBeatOpening(db, gameId, id, client);

    const beat = beatRepo.getBeat(db, id)!;
    expect(beat.status).toBe('resolved');
    expect(beat.openingNarration).toBe('They toast and it is done.');
    expect(beat.resolutionNarration).toBeNull();
    expect(calls.narrate).toHaveLength(1);
    expect(calls.narrate[0]!.system).toContain('Write the whole beat as it plays out');
    expect(calls.resolve).toBe(0);
    expect(journalTypes(db, gameId)).toContain('beat_opened');
    expect(journalTypes(db, gameId)).not.toContain('beat_resolved');
    expect(affinity(db, gameId, 2, 3)).toBeLessThan(0); // effects landed with the opening
    expect(getPendingBeat(db, gameId)).toBeUndefined(); // never blocks anything
  });

  it('window: opens without blocking, then closes on advance (the brawl window)', async () => {
    const { db, gameId, calls, injected } = setup();
    const client = clientFor(calls);
    const id = injected('window');
    await runBeatOpening(db, gameId, id, client);

    expect(statusOf(db, id)).toBe('window_open');
    expect(calls.narrate[0]!.system).toContain('stop at the brink');
    expect(beatRepo.findLiveBeat(db, gameId)).toBeUndefined();
    expect(beatRepo.findOpenWindow(db, gameId)?.id).toBe(id);
    expect(getPendingBeat(db, gameId)?.id).toBe(id);

    const tickBefore = loadGame(db, gameId)!.tick;
    const result = advance(db, gameId, client);
    expect(result.ok && result.beatPending).toBe(true);
    expect(loadGame(db, gameId)!.tick).toBe(tickBefore + 1);
    expect(statusOf(db, id)).toBe('closing');
    await settleBeatWork(db, gameId);

    const beat = beatRepo.getBeat(db, id)!;
    expect(beat.status).toBe('resolved');
    expect(beat.resolutionNarration).toBe('The shove lands and the room settles.');
    expect(beat.stance).toBeNull();
    expect(beat.resolutionSource).toBe('ai');
    expect(calls.narrate).toHaveLength(2);
    expect(calls.narrate[1]!.user).toContain('What already happened:\nVoices rise at the bar.');
    expect(calls.resolve).toBe(0);

    // The closing applied relationship and memory effects to both participants.
    expect(affinity(db, gameId, 2, 3)).toBe(-6);
    expect(affinity(db, gameId, 3, 2)).toBe(-6);
    const memories = db
      .prepare('SELECT colonist_id FROM memories WHERE game_id = ? ORDER BY colonist_id')
      .all(gameId) as { colonist_id: number }[];
    expect(memories.map((m) => m.colonist_id)).toEqual([2, 3]);
    const resolved = listJournal(db, gameId).find((e) => e.type === 'beat_resolved')!;
    expect(resolved.payload).toMatchObject({ beatId: id, stance: null, source: 'ai' });
  });

  it('intervention: stepping in resolves through resolve_player_action', async () => {
    const { db, gameId, calls, injected } = setup();
    const client = clientFor(calls);
    const id = injected('window');
    await runBeatOpening(db, gameId, id, client);

    const out = await actUnpromptedAndSettle(db, gameId, 'I put myself between them.', client);
    expect(out).toMatchObject({ ok: true, outcome: 'resolving', beatId: id });

    const beat = beatRepo.getBeat(db, id)!;
    expect(beat.status).toBe('resolved');
    expect(beat.stance).toBe('played');
    expect(beat.playerInput).toBe('I put myself between them.');
    expect(calls.resolve).toBe(1);
    expect(calls.narrate).toHaveLength(1); // no closing call
    expect(affinity(db, gameId, 2, 0)).toBe(3);
    expect(journalTypes(db, gameId)).toContain('player_acted');
    // The window is gone: a following advance is an ordinary tick.
    expect(beatRepo.findOpenWindow(db, gameId)).toBeUndefined();
  });
});

describe('window closing and the tick transaction', () => {
  it('closes in the same transaction as the tick: a rollback leaves the window open', async () => {
    const { db, gameId, calls, injected } = setup();
    const client = clientFor(calls);
    const id = injected('window');
    await runBeatOpening(db, gameId, id, client);
    const tickBefore = loadGame(db, gameId)!.tick;

    expect(() =>
      advance(db, gameId, client, {
        afterTickPersistence: () => {
          throw new Error('injected rollback');
        },
      }),
    ).toThrow('injected rollback');

    expect(loadGame(db, gameId)!.tick).toBe(tickBefore);
    expect(statusOf(db, id)).toBe('window_open');
    expect(calls.narrate).toHaveLength(1);
  });

  it('fires no new beat on the closing tick', async () => {
    const { db, gameId, calls, injected } = setup();
    const client = clientFor(calls);
    const id = injected('window', 3);
    await runBeatOpening(db, gameId, id, client);
    // A legacy scheduled beat is due on the very tick the window closes.
    const due = beatRepo.createScheduledBeat(db, {
      gameId,
      day: 1,
      tick: 4,
      seedId: 'price-complaint',
    });

    const result = advance(db, gameId, client);
    expect(result.ok).toBe(true);
    expect(beatRepo.getBeat(db, due)!.status).toBe('scheduled');
    expect(journalTypes(db, gameId)).not.toContain('beat_created');
    await settleBeatWork(db, gameId);
    expect(statusOf(db, id)).toBe('resolved');
  });

  it('advance refuses while closing is live, and closeDay refuses with a window open', async () => {
    const { db, gameId, calls, injected } = setup(TICKS_PER_EVENING - 1);
    const client = clientFor(calls);
    const id = injected('window', TICKS_PER_EVENING - 1);
    await runBeatOpening(db, gameId, id, client);

    // Defensive: even a (normally impossible) window at the last tick blocks the close.
    db.prepare('UPDATE games SET tick = ? WHERE id = ?').run(TICKS_PER_EVENING, gameId);
    expect(await closeDay(db, gameId, client)).toEqual({ ok: false, reason: 'beat_pending' });
    db.prepare('UPDATE games SET tick = ? WHERE id = ?').run(TICKS_PER_EVENING - 1, gameId);

    advance(db, gameId, client);
    expect(statusOf(db, id)).toBe('closing');
    expect(advance(db, gameId, client)).toEqual({ ok: false, reason: 'beat_pending' });
    await settleBeatWork(db, gameId);
  });

  it('window opening stays unblocked for ordinary advances even after other ticks pass', async () => {
    const { db, gameId, calls, injected } = setup();
    const client = clientFor(calls);
    const id = injected('window');
    await runBeatOpening(db, gameId, id, client);
    expect(beatRepo.findLiveBeat(db, gameId)).toBeUndefined();
    expect(statusOf(db, id)).toBe('window_open');
  });
});

describe('narration retry and failure paths', () => {
  const INVITE = JSON.stringify({ narration: 'What do you do?', effects: [] });

  it('autonomous narration that invites the keeper fails, then retries cleanly', async () => {
    const { db, gameId, calls, injected } = setup();
    let invite = true;
    const client = clientFor(calls, {
      narrate: () => (invite ? INVITE : JSON.stringify({ narration: 'It settles.', effects: [] })),
    });
    const id = injected('autonomous');
    await runBeatOpening(db, gameId, id, client);
    expect(statusOf(db, id)).toBe('opening_failed');
    expect(journalTypes(db, gameId)).toContain('ai_task_failed');

    invite = false;
    expect(retryBeatNarration(db, gameId, client)).toEqual({ ok: true, beatId: id });
    await settleBeatWork(db, gameId);
    expect(statusOf(db, id)).toBe('resolved');
  });

  it('window opening that invites the keeper fails, then retries to window_open', async () => {
    const { db, gameId, calls, injected } = setup();
    let invite = true;
    const client = clientFor(calls, {
      narrate: () => (invite ? INVITE : JSON.stringify({ narration: 'Voices rise.', effects: [] })),
    });
    const id = injected('window');
    await runBeatOpening(db, gameId, id, client);
    expect(statusOf(db, id)).toBe('opening_failed');
    invite = false;
    retryBeatNarration(db, gameId, client);
    await settleBeatWork(db, gameId);
    expect(statusOf(db, id)).toBe('window_open');
  });

  it('a decision opening may still address the keeper (unchanged)', async () => {
    const { db, gameId, calls, injected } = setup();
    const client = clientFor(calls, {
      narrate: () => JSON.stringify({ narration: 'Ana waits for your answer.', effects: [] }),
    });
    const id = injected('decision');
    await runBeatOpening(db, gameId, id, client);
    expect(statusOf(db, id)).toBe('awaiting_input');
  });

  it('closing_failed waits for /retry-beat, which re-runs the closing', async () => {
    const { db, gameId, calls, injected } = setup();
    let failClosing = true;
    const client = clientFor(calls, {
      narrate: (_n, system) => {
        if (!system.includes('did not step in')) {
          return JSON.stringify({ narration: 'Voices rise.', effects: [] });
        }
        return failClosing
          ? INVITE
          : JSON.stringify({ narration: 'It burns out.', effects: CLOSING_EFFECTS });
      },
    });
    const id = injected('window');
    await runBeatOpening(db, gameId, id, client);
    advance(db, gameId, client);
    await settleBeatWork(db, gameId);

    expect(statusOf(db, id)).toBe('closing_failed');
    expect(beatRepo.findLiveBeat(db, gameId)?.id).toBe(id); // blocks advance
    expect(advance(db, gameId, client)).toEqual({ ok: false, reason: 'beat_pending' });
    expect(affinity(db, gameId, 2, 3)).toBeUndefined(); // nothing applied
    // Startup recovery never auto-retries a failed closing.
    runStartupIntegrityCheck(db, gameId, client);
    expect(statusOf(db, id)).toBe('closing_failed');

    failClosing = false;
    expect(retryBeatNarration(db, gameId, client)).toEqual({ ok: true, beatId: id });
    await settleBeatWork(db, gameId);
    expect(statusOf(db, id)).toBe('resolved');
    expect(affinity(db, gameId, 2, 3)).toBe(-6);
  });
});

describe('interventions', () => {
  it('a failed intervention reverts to awaiting_input; then retry and /pass both work', async () => {
    const { db, gameId, injected } = setup();
    let failResolve = true;
    const client = createFixtureAiClient({
      narrate_beat: () => JSON.stringify({ narration: 'Voices rise.', effects: [] }),
      resolve_player_action: () =>
        failResolve
          ? 'invalid'
          : JSON.stringify({ narration: 'It quiets.', stance: 'played', effects: [] }),
      daily_summary: JSON.stringify({ narration: 'x' }),
    });
    const id = injected('window');
    await runBeatOpening(db, gameId, id, client);

    await actUnpromptedAndSettle(db, gameId, 'I step in.', client);
    let beat = beatRepo.getBeat(db, id)!;
    expect(beat.status).toBe('awaiting_input');
    expect(beat.playerInput).toBe('I step in.');
    expect(beatRepo.findLiveBeat(db, gameId)?.id).toBe(id);

    // Retry through /respond…
    failResolve = false;
    await resolveBeatAndSettle(db, gameId, 'I step in.', client);
    expect(statusOf(db, id)).toBe('resolved');

    // …or, on a second window, /pass after a failure.
    failResolve = true;
    const second = injected('window');
    await runBeatOpening(db, gameId, second, client);
    await actUnpromptedAndSettle(db, gameId, 'I try again.', client);
    expect(statusOf(db, second)).toBe('awaiting_input');
    failResolve = false;
    await letItPassAndSettle(db, gameId, client);
    beat = beatRepo.getBeat(db, second)!;
    expect(beat.status).toBe('resolved');
    expect(beat.playerInput).toBe('(The keeper lets the moment pass.)');
  });

  it('does not move the unprompted counter, and works at the soft cap', async () => {
    const { db, gameId, calls, injected } = setup();
    const client = clientFor(calls);
    const counter = () =>
      (
        db
          .prepare('SELECT unprompted_actions_today AS n FROM tavern WHERE game_id = ?')
          .get(gameId) as { n: number }
      ).n;
    db.prepare('UPDATE tavern SET unprompted_actions_today = 6 WHERE game_id = ?').run(gameId);
    const id = injected('window');
    await runBeatOpening(db, gameId, id, client);

    const out = await actUnpromptedAndSettle(db, gameId, 'I raise a hand.', client);
    expect(out).toMatchObject({ ok: true, outcome: 'resolving' });
    expect(statusOf(db, id)).toBe('resolved');
    expect(counter()).toBe(6);
    expect(journalTypes(db, gameId)).not.toContain('unprompted_action_declined');
  });

  it('an unprompted action still goes the old way with no window open', async () => {
    const { db, gameId, calls } = setup();
    const client = clientFor(calls);
    const out = await actUnpromptedAndSettle(db, gameId, 'I wipe the bar.', client);
    expect(out).toMatchObject({ ok: true, outcome: 'resolving' });
    const counter = db
      .prepare('SELECT unprompted_actions_today AS n FROM tavern WHERE game_id = ?')
      .get(gameId) as { n: number };
    expect(counter.n).toBe(1);
  });

  it('a second act while the intervention resolves is refused', async () => {
    const { db, gameId, calls, injected } = setup();
    const client = clientFor(calls);
    const id = injected('window');
    await runBeatOpening(db, gameId, id, client);
    const first = actUnprompted(db, gameId, 'I step in.', client);
    expect(first.ok).toBe(true);
    expect(actUnprompted(db, gameId, 'And again.', client)).toEqual({
      ok: false,
      reason: 'beat_pending',
    });
    await settleBeatWork(db, gameId);
  });
});

describe('crash seams', () => {
  it('after the window opens: a restart leaves it open and advance still closes it', async () => {
    const { db, gameId, calls, injected } = setup();
    const client = clientFor(calls);
    const id = injected('window');
    await runBeatOpening(db, gameId, id, client);

    forgetInFlightBeatWorkForTests();
    runStartupIntegrityCheck(db, gameId, client);
    expect(statusOf(db, id)).toBe('window_open');
    expect(calls.narrate).toHaveLength(1);

    advance(db, gameId, client);
    await settleBeatWork(db, gameId);
    expect(statusOf(db, id)).toBe('resolved');
  });

  it('mid-closing: a restart resumes the closing and lands the same result', async () => {
    const { db, gameId, calls, injected } = setup();
    const client = clientFor(calls);
    const id = injected('window');
    await runBeatOpening(db, gameId, id, client);

    expect(() =>
      advance(db, gameId, client, {
        afterCommitBeforeAi: () => {
          throw new Error('injected crash before closing');
        },
      }),
    ).toThrow('injected crash before closing');
    expect(statusOf(db, id)).toBe('closing');
    expect(calls.narrate).toHaveLength(1);

    forgetInFlightBeatWorkForTests();
    runStartupIntegrityCheck(db, gameId, client);
    await settleBeatWork(db, gameId);
    const beat = beatRepo.getBeat(db, id)!;
    expect(beat.status).toBe('resolved');
    expect(beat.resolutionNarration).toBe('The shove lands and the room settles.');
    expect(affinity(db, gameId, 2, 3)).toBe(-6);
    expect(journalTypes(db, gameId).filter((t) => t === 'beat_resolved')).toHaveLength(1);
  });

  it('mid-intervention: a restart reverts resolving to awaiting_input, keeping the text', async () => {
    const { db, gameId, calls, injected } = setup();
    const client = clientFor(calls);
    const id = injected('window');
    await runBeatOpening(db, gameId, id, client);
    // The intervention committed (status resolving, input stored) and the process died mid-call.
    actUnprompted(db, gameId, 'I step in.', client);
    await settleBeatWork(db, gameId);
    db.prepare(`UPDATE beats SET status = 'resolving' WHERE id = ?`).run(id);

    forgetInFlightBeatWorkForTests();
    runStartupIntegrityCheck(db, gameId, client);
    const beat = beatRepo.getBeat(db, id)!;
    expect(beat.status).toBe('awaiting_input');
    expect(beat.playerInput).toBe('I step in.');
  });
});

describe('shared helpers and schemas', () => {
  it('downgrades a window to autonomous only at the last tick', () => {
    expect(effectiveBeatMode('window', TICKS_PER_EVENING)).toBe('autonomous');
    expect(effectiveBeatMode('window', TICKS_PER_EVENING - 1)).toBe('window');
    expect(effectiveBeatMode('autonomous', TICKS_PER_EVENING)).toBe('autonomous');
    expect(effectiveBeatMode('decision', TICKS_PER_EVENING)).toBe('decision');
  });

  it('pendingBeatView carries mode and the three new statuses', () => {
    const base = {
      beatId: 1,
      mode: 'window',
      prompt: null,
      colonistName: null,
      playerInput: null,
      unprompted: false,
    };
    for (const status of ['window_open', 'closing', 'closing_failed']) {
      expect(pendingBeatView.parse({ ...base, status }).status).toBe(status);
    }
    expect(() => pendingBeatView.parse({ ...base, status: 'resolved' })).toThrow();
    expect(() => pendingBeatView.parse({ ...base, status: 'closing', mode: 'other' })).toThrow();
  });
});

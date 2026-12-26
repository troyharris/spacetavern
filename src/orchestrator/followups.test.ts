import { describe, expect, it } from 'vitest';
import { createFixtureAiClient } from '../ai/index.js';
import { BEAT_SEEDS } from '../content/beat-seeds.js';
import { buildBeatBrief } from '../narrator/brief.js';
import { dailySummaryUserPrompt } from '../narrator/diary.js';
import { PROMPT_BUDGET_CHARS } from '../narrator/budget.js';
import * as beatRepo from '../store/beatRepo.js';
import { openDb } from '../store/db.js';
import { insertFollowup, listFollowups } from '../store/followupRepo.js';
import { listJournal, loadGame, saveSnapshot } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { findPendingSummary, getSummaryWork } from '../store/pendingSummaryRepo.js';
import { loadHotMemories } from './beats.js';
import { closeDay, createNewGame, openDay } from './orchestrator.js';
import { snapshotToSimState } from './stateMapping.js';
import { resolveBeatAndSettle, runTicks } from './testHelpers.js';

// Phase 4 Step 2: follow-up clamps persist, the close expires them silently and atomically, and
// the daily summary is shown the live threads (docs/07, docs/09).

function setupGame() {
  const db = openDb(':memory:');
  runMigrations(db);
  const gameId = createNewGame(db, { playerName: 'Riley', backstory: '' }, { seed: 1 });
  return { db, gameId };
}

function awaitingBeat(db: ReturnType<typeof openDb>, gameId: number): number {
  const snapshot = loadGame(db, gameId)!;
  const updated = {
    ...snapshot,
    colonists: snapshot.colonists.map((c) =>
      c.id === 2 ? { ...c, present: true, departsAfterTick: 8 } : c,
    ),
  };
  saveSnapshot(db, updated);
  const seed = BEAT_SEEDS[0]!;
  const beatId = beatRepo.createScheduledBeat(db, {
    gameId,
    day: updated.day,
    tick: updated.tick,
    seedId: seed.id,
  });
  const brief = buildBeatBrief({
    beatId,
    seed,
    state: snapshotToSimState(updated),
    participantIds: [2],
    memoriesByColonist: loadHotMemories(db, gameId, [2], updated.day),
    playerName: updated.player.name,
  });
  beatRepo.setBeatCast(db, beatId, [2], brief);
  beatRepo.setBeatOpening(db, beatId, 'The room waits.', 'ai');
  return beatId;
}

function clientCapturingSummary(
  resolveEffects: unknown[],
  prompts: string[],
): ReturnType<typeof createFixtureAiClient> {
  return createFixtureAiClient({
    narrate_beat: () => JSON.stringify({ narration: 'Something happens.', effects: [] }),
    resolve_player_action: () =>
      JSON.stringify({ narration: 'It settles.', stance: 'played', effects: resolveEffects }),
    daily_summary: (request) => {
      prompts.push(request.user);
      return JSON.stringify({ narration: 'A day at the Outpost Tavern.' });
    },
  });
}

describe('follow-up hardening (Phase 4 Step 2)', () => {
  it('clamps out-of-range days, persists source fields, and journals the clamps', async () => {
    const { db, gameId } = setupGame();
    const beatId = awaitingBeat(db, gameId);
    const client = clientCapturingSummary(
      [
        {
          type: 'schedule_followup',
          hint: 'Dmitri owes you an answer.',
          participants: [2],
          earliestDay: 40,
          expiresDay: null,
        },
      ],
      [],
    );
    await resolveBeatAndSettle(db, gameId, 'I wait.', client);

    const rows = listFollowups(db, gameId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      earliestDay: 15,
      expiresDay: 22,
      status: 'live',
      createdDay: 1,
      sourceBeatId: beatId,
    });
    const clamped = listJournal(db, gameId).find((r) => r.type === 'validation_clamped');
    expect(clamped?.payload).toMatchObject({
      clamps: [{ effectIndex: 0, field: 'earliestDay', from: 40, to: 15 }],
    });
  });

  it('shows live threads to the summary, expires past-window ones atomically, and journals them', async () => {
    const { db, gameId } = setupGame();
    const keep = insertFollowup(db, gameId, {
      hint: 'The rep may come back.',
      participants: [2],
      earliestDay: 3,
      expiresDay: 2, // 2 < 2 is false: survives the day-1 close
      createdDay: 1,
      sourceBeatId: null,
    });
    const gone = insertFollowup(db, gameId, {
      hint: 'A stale grudge.',
      participants: [2],
      earliestDay: 1,
      expiresDay: 1,
      createdDay: 1,
      sourceBeatId: null,
    });
    const prompts: string[] = [];
    const client = clientCapturingSummary([], prompts);
    await runTicks(db, gameId, client, 8);

    const before = listJournal(db, gameId).length;
    await expect(
      closeDay(db, gameId, client, {
        beforeLedgerPersistence: () => {
          throw new Error('rollback');
        },
      }),
    ).rejects.toThrow('rollback');
    // The expiry pass rolled back with the failed close: status and journal unchanged.
    expect(listFollowups(db, gameId).map((f) => f.status)).toEqual(['live', 'live']);
    expect(listJournal(db, gameId).filter((r) => r.type === 'followup_expired')).toHaveLength(0);
    expect(listJournal(db, gameId).length).toBeGreaterThanOrEqual(before);

    expect(await closeDay(db, gameId, client)).toEqual({ ok: true });
    const byId = new Map(listFollowups(db, gameId).map((f) => [f.id, f.status]));
    expect(byId.get(keep)).toBe('live');
    expect(byId.get(gone)).toBe('expired');
    const expired = listJournal(db, gameId).filter((r) => r.type === 'followup_expired');
    expect(expired.map((r) => r.payload)).toEqual([{ type: 'followup_expired', followupId: gone }]);

    const prompt = prompts[0]!;
    expect(prompt).toContain('Open threads (you may foreshadow these');
    expect(prompt).toContain('The rep may come back.');
    expect(prompt).not.toContain('A stale grudge.');
    // Expiry is bookkeeping: it never reaches the player-facing day slice.
    expect(prompt).not.toContain('followup_expired');
    expect(getSummaryWork(db, gameId, 1)?.request.liveFollowups).toEqual([
      { id: keep, hint: 'The rep may come back.', earliestDay: 3, expiresDay: 2 },
    ]);
  });

  it('expires a follow-up once the day after its window closes', async () => {
    const { db, gameId } = setupGame();
    const id = insertFollowup(db, gameId, {
      hint: 'Short-lived.',
      participants: [9999], // nobody present, so the scheduler never consumes it
      earliestDay: 2,
      expiresDay: 2,
      createdDay: 1,
      sourceBeatId: null,
    });
    const client = clientCapturingSummary([], []);
    await runTicks(db, gameId, client, 8);
    await closeDay(db, gameId, client);
    expect(listFollowups(db, gameId).find((f) => f.id === id)?.status).toBe('live');
    // Day 2 closes → newDay 3 > expires 2.
    expect(openDay(db, gameId)).toMatchObject({ ok: true });
    await runTicks(db, gameId, client, 8);
    await closeDay(db, gameId, client);
    expect(listFollowups(db, gameId).find((f) => f.id === id)?.status).toBe('expired');
  });

  it('renders up to 5 threads inside the summary prompt budget', () => {
    const threads = Array.from({ length: 5 }, (_, i) => ({
      id: i + 1,
      hint: 'x'.repeat(200),
      earliestDay: 3,
      expiresDay: 9,
    }));
    const user = dailySummaryUserPrompt('Day 1: quiet.', [], threads);
    expect(user.match(/^- x{200}/gm)).toHaveLength(5);
    expect(user.length).toBeLessThan(PROMPT_BUDGET_CHARS.daily_summary);
    expect(user).toMatchSnapshot();
  });

  it('reads a pending summary row without liveFollowups as []', () => {
    const { db, gameId } = setupGame();
    db.prepare(
      `INSERT INTO pending_day_summaries (game_id, day, tick, request_json, status, created_at)
       VALUES (?, 1, 8, ?, 'pending', 'now')`,
    ).run(gameId, JSON.stringify({ daySlice: 'old', diaryColonists: [] }));
    expect(findPendingSummary(db, gameId)?.request.liveFollowups).toEqual([]);
  });
});

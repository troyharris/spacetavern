import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { PLAYER_ID } from '../shared/constants.js';
import { createRng } from '../sim/rng.js';
import { runTick } from '../sim/tick.js';
import * as beatRepo from '../store/beatRepo.js';
import { openDb } from '../store/db.js';
import { listFollowups } from '../store/followupRepo.js';
import { listJournal, loadGame, saveSnapshot } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { getSummaryWork } from '../store/pendingSummaryRepo.js';
import { planBeatForTick } from './beats.js';
import { getInFlightSummaryWork } from './inFlight.js';
import {
  advance,
  closeDay,
  createNewGame,
  openDay,
  runStartupIntegrityCheck,
} from './orchestrator.js';
import { snapshotToSimState } from './stateMapping.js';
import {
  injectBeat,
  letItPassAndSettle,
  resolveBeatAndSettle,
  runTicks,
  settleBeatWork,
} from './testHelpers.js';

// Phase 4 Step 5 canonical scenarios (docs/13 layer 2, docs/07 Contract 3): the missing crate
// (the continuity acceptance scenario) and the company rep. Each runs through the real
// orchestrator with a fixture AI. Where a scenario needs the scheduler to pick a particular
// candidate, the test searches the persisted 'scheduler' stream position for one that does and
// then runs the real `advance`, so the beat is still produced by the production path.

type Db = ReturnType<typeof openDb>;
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tavern-sched-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const HINT = 'The crate that went missing off the Tuesday freighter.';

function client(
  /** Applied to the first resolution only; later (auto-passed) resolutions apply nothing. */
  resolveEffects: unknown[],
  prompts: { summary: string[]; narrate: string[] } = { summary: [], narrate: [] },
): AiClient {
  let resolutions = 0;
  return createFixtureAiClient({
    narrate_beat: (request) => {
      prompts.narrate.push(request.user);
      return JSON.stringify({ narration: 'The room waits on you.', effects: [] });
    },
    resolve_player_action: () =>
      JSON.stringify({
        narration: 'It settles.',
        stance: 'played',
        effects: resolutions++ === 0 ? resolveEffects : [],
      }),
    daily_summary: (request) => {
      prompts.summary.push(request.user);
      return JSON.stringify({ narration: 'A day at the Outpost Tavern.' });
    },
  });
}

/** The plan `advance` would make next if the 'scheduler' stream stood at `position`. */
function dryRun(db: Db, gameId: number, position: number) {
  const snap = loadGame(db, gameId)!;
  const rng = createRng(snap.seed, { ...snap.rngPositions, scheduler: position });
  const ticked = runTick(snapshotToSimState(snap), { type: 'advance' }, rng);
  return planBeatForTick(db, gameId, ticked.state, rng, snap.player.name);
}

/** Moves the persisted scheduler position to one whose next-tick plan satisfies `want`. */
function steerScheduler(db: Db, gameId: number, want: (seedId: string) => boolean): void {
  for (let position = 0; position < 400; position++) {
    const plan = dryRun(db, gameId, position);
    if (plan.kind === 'fire' && want(plan.plan.seedId)) {
      const snap = loadGame(db, gameId)!;
      saveSnapshot(db, { ...snap, rngPositions: { ...snap.rngPositions, scheduler: position } });
      return;
    }
  }
  throw new Error('steerScheduler: no scheduler position produces the wanted beat');
}

/** Makes the given colonists present through the evening and sets the clock (day, tick). */
function arrange(db: Db, gameId: number, day: number, tick: number, ids: number[]): void {
  const snap = loadGame(db, gameId)!;
  saveSnapshot(db, {
    ...snap,
    day,
    tick,
    tavern: { ...snap.tavern, beatBudgetToday: 4, cash: 500 },
    colonists: snap.colonists.map((c) =>
      ids.includes(c.id) ? { ...c, present: true, departsAfterTick: 99 } : c,
    ),
  });
}

function reopen(path: string): Db {
  const db = openDb(path);
  runMigrations(db);
  return db;
}

describe('canonical scenario: the missing crate', () => {
  it('schedules, grounds the summary, is cast with the continuation weight, is consumed once, and survives reopen at every boundary', async () => {
    const path = join(dir, 'crate.db');
    const prompts = { summary: [] as string[], narrate: [] as string[] };
    const effects = [
      {
        type: 'schedule_followup',
        hint: HINT,
        participants: [2],
        earliestDay: 2,
        expiresDay: 4,
      },
    ];
    const ai = client(effects, prompts);
    let db = openDb(path);
    runMigrations(db);
    const gameId = createNewGame(db, { playerName: 'Riley', backstory: '' }, { seed: 1 });

    // Day 1: a resolution schedules the follow-up.
    arrange(db, gameId, 1, 0, [2]);
    const beatId = injectBeat(db, gameId, { mode: 'decision', participants: [2], tick: 2 });
    beatRepo.setBeatOpening(db, beatId, 'Dmitri mentions the crate.', 'ai');
    await resolveBeatAndSettle(db, gameId, 'I ask what was in it.', ai);
    const scheduled = listFollowups(db, gameId);
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]).toMatchObject({
      hint: HINT,
      participants: [2],
      earliestDay: 2,
      expiresDay: 4,
      status: 'live',
      sourceBeatId: beatId,
    });
    const live = scheduled[0]!;

    // Boundary 1: reopen after the resolution. Same hint, window, status.
    db.close();
    db = reopen(path);
    expect(listFollowups(db, gameId)).toEqual([live]);

    // Day 1 close: the summary request is grounded in the persisted record.
    await runTicks(db, gameId, ai, 8 - loadGame(db, gameId)!.tick);
    expect((await closeDay(db, gameId, ai)).ok).toBe(true);
    await getInFlightSummaryWork(db, gameId);
    expect(getSummaryWork(db, gameId, 1)?.request.liveFollowups).toEqual([
      { id: live.id, hint: HINT, earliestDay: 2, expiresDay: 4 },
    ]);
    expect(prompts.summary.at(-1)).toContain('Open threads');
    expect(prompts.summary.at(-1)).toContain(HINT);

    // Boundary 2: reopen between days. Still live, same fields.
    db.close();
    db = reopen(path);
    expect(listFollowups(db, gameId)).toEqual([live]);

    // Day 2: eligible. Steer to a tick-8 fire that picks the follow-up and crash right after the
    // commit, before the opening narration starts.
    expect(openDay(db, gameId)).toMatchObject({ ok: true });
    arrange(db, gameId, 2, 7, [2]);
    steerScheduler(db, gameId, (seedId) => seedId === 'continuing-thread');
    expect(() =>
      advance(db, gameId, ai, {
        afterCommitBeforeAi: () => {
          throw new Error('crash before AI');
        },
      }),
    ).toThrow('crash before AI');

    // The consumption committed atomically with the beat.
    const consumed = listFollowups(db, gameId)[0]!;
    const crateBeat = beatRepo.findLiveBeat(db, gameId)!;
    expect(consumed).toMatchObject({ status: 'consumed', consumedBeatId: crateBeat.id });
    expect(crateBeat).toMatchObject({
      seedId: 'continuing-thread',
      class: 'followup',
      followupId: live.id,
      status: 'narrating',
      participants: [2],
    });
    const types = listJournal(db, gameId).map((r) => r.type);
    expect(types).toContain('followup_consumed');
    expect((crateBeat.brief as { situation: string }).situation).toContain(HINT);

    // Boundary 3: reopen with the beat committed but unnarrated. Startup resumes it.
    db.close();
    db = reopen(path);
    expect(listFollowups(db, gameId)[0]).toEqual(consumed);
    runStartupIntegrityCheck(db, gameId, ai);
    await settleBeatWork(db, gameId);
    expect(beatRepo.getBeat(db, crateBeat.id)!.status).toBe('awaiting_input');
    expect(prompts.narrate.at(-1)).toContain(HINT);

    // Resolved: the thread is spent for good; nothing consumes it twice.
    await letItPassAndSettle(db, gameId, ai);
    expect(listFollowups(db, gameId)[0]).toEqual(consumed);
    expect(listJournal(db, gameId).filter((r) => r.type === 'followup_consumed')).toHaveLength(1);
    db.close();
  });
});

describe('canonical scenario: the company rep', () => {
  it('fires a tavern decision with no colonist participants; the refusal clamps reputation and money and schedules a follow-up', async () => {
    const effects = [
      { type: 'reputation_delta', amount: -40 },
      { type: 'money_delta', entity: 'tavern', colonistId: null, amount: -400 },
      {
        type: 'schedule_followup',
        hint: 'The company rep will want an answer about the cut.',
        participants: [PLAYER_ID, 2],
        earliestDay: 7,
        expiresDay: 12,
      },
    ];
    const prompts = { summary: [] as string[], narrate: [] as string[] };
    const ai = client(effects, prompts);
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createNewGame(db, { playerName: 'Riley', backstory: '' }, { seed: 1 });

    arrange(db, gameId, 5, 7, [2, 3]);
    steerScheduler(db, gameId, (seedId) => seedId === 'company-rep-cut');
    const advanced = advance(db, gameId, ai);
    expect(advanced).toMatchObject({ ok: true, beatPending: true });
    await settleBeatWork(db, gameId);

    const before = loadGame(db, gameId)!; // after the tick's sales, before the resolution
    const beat = beatRepo.findLiveBeat(db, gameId)!;
    expect(beat).toMatchObject({
      seedId: 'company-rep-cut',
      class: 'tavern_decision',
      mode: 'decision',
      status: 'awaiting_input',
      participants: [],
    });
    expect((beat.brief as { participants: number[] }).participants).toEqual([]);
    const created = listJournal(db, gameId).find((r) => r.type === 'beat_created');
    expect(created?.payload).toMatchObject({
      class: 'tavern_decision',
      mode: 'decision',
      participants: [],
    });

    await resolveBeatAndSettle(db, gameId, 'No. The tavern keeps its own till.', ai);
    const after = loadGame(db, gameId)!;
    expect(beatRepo.getBeat(db, beat.id)!.status).toBe('resolved');
    expect(after.tavern.reputation - before.tavern.reputation).toBe(-10); // clamped from -40
    expect(before.tavern.cash - after.tavern.cash).toBe(50); // clamped from -400 (tavern cap)
    const clamps = listJournal(db, gameId).filter((r) => r.type === 'validation_clamped');
    expect(clamps.length).toBeGreaterThan(0);
    const followups = listFollowups(db, gameId);
    expect(followups).toHaveLength(1);
    expect(followups[0]).toMatchObject({
      participants: [PLAYER_ID, 2],
      earliestDay: 7,
      expiresDay: 12,
      status: 'live',
      sourceBeatId: beat.id,
    });
  });
});

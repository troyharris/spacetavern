import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { createAiClient } from '../ai/client.js';
import { CAST_ROSTER } from '../content/cast-roster.js';
import { GENERATED_CAST_DAILY_UPKEEP } from '../content/tuning.js';
import { fixtureCastBatchResponse } from '../narrator/castFixture.js';
import { CAST_TOTAL_BATCHES } from '../shared/api.js';
import { rollCastArchetypes } from '../sim/cast.js';
import { createRng } from '../sim/rng.js';
import { findScheduledBeatForDay } from '../store/beatRepo.js';
import { listCastBatches } from '../store/castGenerationRepo.js';
import { openDb } from '../store/db.js';
import { getGameStatus, listJournal, loadGame } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import {
  createGeneratingGame,
  finalizeCastGeneration,
  getSetupProgress,
  retryCastGeneration,
  runCastGeneration,
  startCastGeneration,
  type CastGenerationHooks,
} from './castGeneration.js';
import { getInFlightCastWork } from './inFlight.js';
import { advance, runStartupIntegrityCheck } from './orchestrator.js';

type Db = ReturnType<typeof openDb>;

let dir: string;
let path: string;
let db: Db;

function open(): Db {
  const opened = openDb(path);
  runMigrations(opened);
  return opened;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'space-tavern-cast-'));
  path = join(dir, 'game.db');
  db = open();
});

afterEach(() => {
  if (db.open) db.close();
  rmSync(dir, { recursive: true, force: true });
});

function client(overrides: Partial<{ calls: string[]; fail: () => boolean }> = {}): AiClient {
  return createFixtureAiClient({
    generate_colonist: (request) => {
      overrides.calls?.push(request.user);
      return overrides.fail?.() ? 'not json' : fixtureCastBatchResponse(request);
    },
    narrate_beat: JSON.stringify({ narration: 'Something happens.', effects: [] }),
  });
}

function newGame(seed = 7): number {
  return createGeneratingGame(db, { playerName: 'Riley', backstory: '' }, { seed });
}

function journalTypes(gameId: number): string[] {
  return listJournal(db, gameId).map((row) => row.type);
}

/** "Kills the process": closes the file DB and reopens it, dropping all in-memory work. */
function restart(): void {
  db.close();
  db = open();
}

describe('createGeneratingGame', () => {
  it('writes the generating game, player, game_created, five batch rows, and RNG positions', () => {
    const gameId = newGame();
    expect(getGameStatus(db, gameId)).toBe('generating');
    const batches = listCastBatches(db, gameId);
    expect(batches.map((b) => [b.batch, b.status, b.archetypes.length])).toEqual([
      [1, 'pending', 5],
      [2, 'pending', 5],
      [3, 'pending', 5],
      [4, 'pending', 5],
      [5, 'pending', 5],
    ]);
    expect(batches.flatMap((b) => b.archetypes.map((a) => a.id))).toEqual(
      Array.from({ length: 25 }, (_, i) => i + 1),
    );
    expect(journalTypes(gameId)).toEqual(['game_created']);
    // No world rows yet (inserted at finalize).
    expect(db.prepare('SELECT COUNT(*) AS n FROM colonists WHERE game_id = ?').get(gameId)).toEqual(
      {
        n: 0,
      },
    );
    expect(db.prepare('SELECT COUNT(*) AS n FROM tavern WHERE game_id = ?').get(gameId)).toEqual({
      n: 0,
    });
    const positions = JSON.parse(
      (
        db.prepare('SELECT rng_positions_json AS j FROM games WHERE id = ?').get(gameId) as {
          j: string;
        }
      ).j,
    ) as Record<string, number>;
    expect(positions['cast']).toBeGreaterThan(0);
  });

  it('archetypes are exactly the seed-deterministic roll', () => {
    const gameId = newGame(11);
    const expected = rollCastArchetypes(createRng(11), CAST_ROSTER);
    const stored = listCastBatches(db, gameId).flatMap((b) => b.archetypes);
    expect(stored.map((a) => ({ ...a }))).toEqual(expected.map((a) => ({ ...a })));
  });
});

describe('sequential batch lifecycle', () => {
  it('runs five sequential calls, each carrying the names already taken, then finalizes', async () => {
    const gameId = newGame();
    const calls: string[] = [];
    await startCastGeneration(db, gameId, client({ calls }));

    expect(calls).toHaveLength(5);
    expect(calls[0]).toContain('Names already taken: (none yet)');
    expect(calls[1]).toContain('Colonist A');
    expect(calls[1]).toContain('Colonist E');
    expect(calls[4]).toContain('Colonist T');
    expect(calls[4]).not.toContain('Colonist U');

    expect(getGameStatus(db, gameId)).toBe('active');
    const snapshot = loadGame(db, gameId)!;
    expect(snapshot.colonists).toHaveLength(25);
    expect(new Set(snapshot.colonists.map((c) => c.name)).size).toBe(25);
    expect(snapshot.tavern.upkeep).toBe(GENERATED_CAST_DAILY_UPKEEP);
    expect(snapshot.menu.length).toBeGreaterThan(0);
    expect([2, 3, 4]).toContain(snapshot.tavern.beatBudgetToday);
    expect(findScheduledBeatForDay(db, gameId, 1)).toBeUndefined();

    const types = journalTypes(gameId);
    expect(types.filter((t) => t === 'cast_batch_generated')).toHaveLength(5);
    expect(types.filter((t) => t === 'cast_generated')).toHaveLength(1);
    const batchCount = db
      .prepare("SELECT COUNT(*) AS n FROM ai_log WHERE game_id = ? AND task = 'generate_colonist'")
      .get(gameId) as { n: number };
    expect(batchCount.n).toBe(5);
  });

  it('keeps stats from the archetype; only name, backstory and bio facts come from the model', async () => {
    const gameId = newGame();
    const archetypes = listCastBatches(db, gameId).flatMap((b) => b.archetypes);
    await startCastGeneration(db, gameId, client());
    const snapshot = loadGame(db, gameId)!;
    for (const a of archetypes) {
      const c = snapshot.colonists.find((x) => x.id === a.id)!;
      expect([c.job, c.age, c.pronouns, c.sociability, c.wageRate, c.cash, c.mood]).toEqual([
        a.job,
        a.age,
        a.pronouns,
        a.sociability,
        a.wageRate,
        a.cash,
        a.mood,
      ]);
      expect(c.traits).toEqual(a.traits);
      expect(c.backstory.split(/\s+/).length).toBe(90);
    }
  });

  it('persists the RNG positions: cast draws plus the day-1 budget draw', async () => {
    const gameId = newGame(5);
    await startCastGeneration(db, gameId, client());
    const rng = createRng(5);
    rollCastArchetypes(rng, CAST_ROSTER);
    rng.next('scheduler');
    expect(loadGame(db, gameId)!.rngPositions).toEqual(rng.positions());
  });

  it('does not start a second runner while one is in flight', async () => {
    const gameId = newGame();
    const calls: string[] = [];
    const first = startCastGeneration(db, gameId, client({ calls }));
    expect(startCastGeneration(db, gameId, client({ calls }))).toBe(first);
    expect(getInFlightCastWork(db, gameId)).toBe(first);
    await first;
    expect(calls).toHaveLength(5);
  });
});

describe('crash seams', () => {
  async function crashAt(hooks: CastGenerationHooks, gameId: number): Promise<void> {
    await startCastGeneration(db, gameId, client(), hooks); // the hook throws; work swallows it
  }
  const boom = () => {
    throw new Error('crash');
  };

  it('before a batch commit: nothing persisted; restart resumes the same batch', async () => {
    const gameId = newGame();
    await crashAt({ beforeBatchCommit: (b) => (b === 3 ? boom() : undefined) }, gameId);
    expect(listCastBatches(db, gameId).map((b) => b.status)).toEqual([
      'complete',
      'complete',
      'pending',
      'pending',
      'pending',
    ]);
    restart();
    expect(getSetupProgress(db, gameId, client())!.completedBatches).toBe(2);
    await getInFlightCastWork(db, gameId);
    expect(getGameStatus(db, gameId)).toBe('active');
    expect(journalTypes(gameId).filter((t) => t === 'cast_batch_generated')).toHaveLength(5);
  });

  it('after a batch commit, before the next call: resumes at the next batch only', async () => {
    const gameId = newGame();
    await crashAt({ afterBatchCommit: (b) => (b === 2 ? boom() : undefined) }, gameId);
    expect(listCastBatches(db, gameId).filter((b) => b.status === 'complete')).toHaveLength(2);
    restart();
    const calls: string[] = [];
    runStartupIntegrityCheck(db, gameId, client({ calls }));
    await getInFlightCastWork(db, gameId);
    expect(calls).toHaveLength(3); // batches 3, 4, 5 only
    expect(getGameStatus(db, gameId)).toBe('active');
  });

  it('during finalize: rolls back every row, then a retry finalizes cleanly', async () => {
    const gameId = newGame();
    await crashAt({ duringFinalize: boom }, gameId);
    expect(getGameStatus(db, gameId)).toBe('generating');
    expect(db.prepare('SELECT COUNT(*) AS n FROM colonists WHERE game_id = ?').get(gameId)).toEqual(
      {
        n: 0,
      },
    );
    expect(db.prepare('SELECT COUNT(*) AS n FROM tavern WHERE game_id = ?').get(gameId)).toEqual({
      n: 0,
    });
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM menu_items WHERE game_id = ?').get(gameId),
    ).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM economy WHERE game_id = ?').get(gameId)).toEqual({
      n: 0,
    });
    expect(journalTypes(gameId)).not.toContain('cast_generated');
    expect(findScheduledBeatForDay(db, gameId, 1)).toBeUndefined();

    restart();
    const calls: string[] = [];
    runStartupIntegrityCheck(db, gameId, client({ calls }));
    await getInFlightCastWork(db, gameId);
    expect(calls).toHaveLength(0); // no AI work repeated
    expect(getGameStatus(db, gameId)).toBe('active');
    expect(loadGame(db, gameId)!.colonists).toHaveLength(25);
  });

  it('after finalize: restart changes nothing, and finalize is idempotent', async () => {
    const gameId = newGame();
    await crashAt({ afterFinalize: boom }, gameId);
    const before = JSON.stringify(loadGame(db, gameId));
    const journalBefore = journalTypes(gameId);
    restart();
    runStartupIntegrityCheck(db, gameId, client());
    expect(getInFlightCastWork(db, gameId)).toBeUndefined();
    expect(finalizeCastGeneration(db, gameId)).toBe(false);
    await runCastGeneration(db, gameId, client());
    expect(JSON.stringify(loadGame(db, gameId))).toBe(before);
    expect(journalTypes(gameId)).toEqual(journalBefore);
    expect([2, 3, 4]).toContain(loadGame(db, gameId)!.tavern.beatBudgetToday);
  });
});

describe('failure and explicit retry', () => {
  it('an exhausted batch is marked failed, journal it, stop, and wait for retry', async () => {
    const gameId = newGame();
    let failing = true;
    const calls: string[] = [];
    const c = client({ calls, fail: () => failing });
    await startCastGeneration(db, gameId, c);

    expect(listCastBatches(db, gameId).map((b) => b.status)).toEqual([
      'failed',
      'pending',
      'pending',
      'pending',
      'pending',
    ]);
    expect(journalTypes(gameId)).toContain('ai_task_failed');
    const failure = listJournal(db, gameId).find((r) => r.type === 'ai_task_failed')!;
    expect((failure.payload as { task: string }).task).toBe('generate_colonist');
    expect(getGameStatus(db, gameId)).toBe('generating');
    expect(getSetupProgress(db, gameId, c)).toEqual({
      status: 'generating',
      completedBatches: 0,
      totalBatches: CAST_TOTAL_BATCHES,
      failed: true,
    });

    // Polling and the startup check must NOT silently retry a failed batch.
    const callsBefore = calls.length;
    runStartupIntegrityCheck(db, gameId, c);
    getSetupProgress(db, gameId, c);
    expect(getInFlightCastWork(db, gameId)).toBeUndefined();
    expect(calls).toHaveLength(callsBefore);

    failing = false;
    expect(retryCastGeneration(db, gameId, c)).toBe(true);
    await getInFlightCastWork(db, gameId);
    expect(getGameStatus(db, gameId)).toBe('active');
    expect(loadGame(db, gameId)!.colonists).toHaveLength(25);
  });

  it('a failure mid-cast keeps completed batches and retries only the failed one', async () => {
    const gameId = newGame();
    let n = 0;
    const calls: string[] = [];
    const c = client({ calls, fail: () => ++n === 3 }); // the third batch call (fixture client = one attempt)
    await startCastGeneration(db, gameId, c);
    expect(listCastBatches(db, gameId).map((b) => b.status)).toEqual([
      'complete',
      'complete',
      'failed',
      'pending',
      'pending',
    ]);
    expect(retryCastGeneration(db, gameId, c)).toBe(true);
    await getInFlightCastWork(db, gameId);
    expect(getGameStatus(db, gameId)).toBe('active');
  });

  it('retry is refused when nothing failed, or the game is not generating', async () => {
    const gameId = newGame();
    expect(retryCastGeneration(db, gameId, client())).toBe(false);
    await startCastGeneration(db, gameId, client());
    expect(retryCastGeneration(db, gameId, client())).toBe(false);
  });

  it('a failure survives a restart and still waits for the explicit retry', async () => {
    const gameId = newGame();
    await startCastGeneration(db, gameId, client({ fail: () => true }));
    restart();
    const calls: string[] = [];
    runStartupIntegrityCheck(db, gameId, client({ calls }));
    expect(calls).toHaveLength(0);
    expect(getSetupProgress(db, gameId, client({ calls }))!.failed).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe('the real retry ladder', () => {
  it('two failed attempts -> failed (both logged) -> explicit retry succeeds', async () => {
    let calls = 0;
    let broken = true;
    const transport = ((_url: string, init: { body: string }) => {
      calls++;
      const body = JSON.parse(init.body) as { messages: { role: string; content: string }[] };
      const user = body.messages.find((m) => m.role === 'user')!.content;
      const content = broken
        ? 'not json'
        : fixtureCastBatchResponse({
            task: 'generate_colonist',
            system: '',
            user,
            validate: () => ({ ok: true }),
          });
      return Promise.resolve(
        new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 }),
      );
    }) as unknown as typeof fetch;
    const real = createAiClient(
      {
        endpoints: { default: { baseUrl: 'http://example.test/v1' } },
        tasks: {
          generate_colonist: {
            model: 'm',
            endpoint: 'default',
            structuredOutput: 'instructed',
            timeoutMs: 1000,
          },
        },
      },
      transport,
    );

    const gameId = newGame();
    await startCastGeneration(db, gameId, real);
    expect(calls).toBe(2);
    expect(listCastBatches(db, gameId)[0]!.status).toBe('failed');
    const logged = db
      .prepare("SELECT outcome FROM ai_log WHERE game_id = ? AND task = 'generate_colonist'")
      .all(gameId);
    expect(logged).toHaveLength(2);

    broken = false;
    expect(retryCastGeneration(db, gameId, real)).toBe(true);
    await getInFlightCastWork(db, gameId);
    expect(getGameStatus(db, gameId)).toBe('active');
    expect(calls).toBe(2 + 5);
  });
});

describe('network-free generation to an active, playable game', () => {
  it('20 seeds finish with 25 distinct validated colonists and a playable first tick', async () => {
    for (let seed = 1; seed <= 20; seed++) {
      const gameId = newGame(seed);
      await startCastGeneration(db, gameId, client());
      expect(getGameStatus(db, gameId), `seed ${seed}`).toBe('active');
      const snapshot = loadGame(db, gameId)!;
      expect(snapshot.colonists).toHaveLength(25);
      expect(new Set(snapshot.colonists.map((c) => c.name)).size).toBe(25);
      const jobs = new Map<string, number>();
      for (const c of snapshot.colonists) jobs.set(c.job, (jobs.get(c.job) ?? 0) + 1);
      for (const slot of CAST_ROSTER.jobs) expect(jobs.get(slot.job)).toBe(slot.count);
      expect(advance(db, gameId, client()).ok).toBe(true);
    }
  });
});

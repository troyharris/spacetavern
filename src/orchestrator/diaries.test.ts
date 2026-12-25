import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiClient, AiTaskRequest } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { TICKS_PER_EVENING } from '../content/tuning.js';
import { PROMPT_BUDGET_CHARS } from '../narrator/budget.js';
import { diaryWordCount } from '../narrator/diary.js';
import { createApp } from '../server/app.js';
import { listCompressions, insertCompression } from '../store/compressionRepo.js';
import { openDb } from '../store/db.js';
import { getDiaries, getDiary, saveDiary } from '../store/diaryRepo.js';
import { listJournal, loadGame, saveSnapshot } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { findPendingSummary, getSummaryWork } from '../store/pendingSummaryRepo.js';
import { getInFlightCompressionWork, getInFlightSummaryWork } from './inFlight.js';
import {
  closeDay,
  createNewGame,
  getPendingBeat,
  openDay,
  runStartupIntegrityCheck,
  type CloseDayHooks,
} from './orchestrator.js';
import { runTicks } from './testHelpers.js';

// Phase 3 Step 7 (docs/09 Contract 6, docs/13): nightly diary lines from `daily_summary`, the
// background `compress_diary` queue, crash seams, and diary privacy.

type Db = ReturnType<typeof openDb>;

const DIARY_LINE_WORDS = 90;
const MARKER = 'SECRET-DIARY-MARKER';

interface Fixture {
  ai: AiClient;
  calls: { task: string; user: string }[];
  /** Set to fail the next N compress_diary calls (terminal validation failure). */
  failCompress: { remaining: number };
}

/** Lines of `DIARY_LINE_WORDS` words for every eligible colonist listed in the prompt. */
function makeFixture(wordsPerLine = DIARY_LINE_WORDS): Fixture {
  const calls: { task: string; user: string }[] = [];
  const failCompress = { remaining: 0 };
  const record = (r: AiTaskRequest) => calls.push({ task: r.task, user: r.user });
  const ai = createFixtureAiClient({
    narrate_beat: (r) => {
      record(r);
      return JSON.stringify({ narration: 'Something happens.', effects: [] });
    },
    resolve_player_action: (r) => {
      record(r);
      return JSON.stringify({ narration: 'The moment passes.', stance: 'played', effects: [] });
    },
    daily_summary: (r) => {
      record(r);
      const roster = r.user.split('Diary colonists (valid colonistId values):')[1] ?? '';
      const ids = [...roster.matchAll(/- id (\d+):/g)].map((m) => Number(m[1]));
      return JSON.stringify({
        narration: 'A day at the Outpost Tavern.',
        effects: [],
        diaryLines: ids.map((colonistId) => ({
          colonistId,
          text: Array.from({ length: wordsPerLine }, () => 'ab').join(' '),
        })),
      });
    },
    compress_diary: (r) => {
      record(r);
      if (failCompress.remaining > 0) {
        failCompress.remaining--;
        return 'not json';
      }
      return JSON.stringify({ opening: 'The early weeks, folded into a paragraph.' });
    },
  });
  return { ai, calls, failCompress };
}

function freshGame(fixtureDb?: Db): { db: Db; gameId: number } {
  const db = fixtureDb ?? openDb(':memory:');
  runMigrations(db);
  return { db, gameId: createNewGame(db, { playerName: 'Riley', backstory: '' }, { seed: 7 }) };
}

async function settleCompression(db: Db, gameId: number): Promise<void> {
  const work = getInFlightCompressionWork(db, gameId);
  if (work) await work;
}

/** One full evening + close (+ background compression settled) + open of the next day. */
async function playDay(
  db: Db,
  gameId: number,
  ai: AiClient,
  hooks: CloseDayHooks = {},
  open = true,
): Promise<void> {
  const snap = loadGame(db, gameId)!;
  saveSnapshot(db, { ...snap, tavern: { ...snap.tavern, cash: 5000 } }); // never bankrupt
  await runTicks(db, gameId, ai, TICKS_PER_EVENING);
  const closed = await closeDay(db, gameId, ai, hooks);
  if (!closed.ok) throw new Error(`closeDay: ${closed.reason}`);
  await settleCompression(db, gameId);
  if (open) {
    const opened = openDay(db, gameId);
    if (!opened.ok) throw new Error(`openDay: ${opened.reason}`);
  }
}

function journalOf(db: Db, gameId: number, type: string) {
  return listJournal(db, gameId).filter((e) => e.type === type);
}

/** Everything diary-related, for byte-for-byte comparison of two runs. */
function digest(db: Db, gameId: number) {
  const colonistIds = loadGame(db, gameId)!.colonists.map((c) => c.id);
  return {
    diaries: getDiaries(db, gameId, colonistIds),
    compressions: listCompressions(db, gameId).map((c) => ({
      colonistId: c.colonistId,
      requestedDay: c.requestedDay,
      throughDay: c.throughDay,
      status: c.status,
    })),
    journal: listJournal(db, gameId)
      .filter((e) => e.type.startsWith('diary_'))
      .map((e) => ({ day: e.day, type: e.type, payload: e.payload })),
  };
}

/**
 * A diary holding `words` words in one day-1 entry. Call it after day 1 has been played, so the
 * next night (day 2) adds a new entry on top of it.
 */
function seedDiary(db: Db, gameId: number, colonistId: number, words: number): void {
  saveDiary(db, gameId, {
    colonistId,
    opening: '',
    entries: [{ day: 1, text: Array.from({ length: words }, () => 'ab').join(' ') }],
    compressedThroughDay: 0,
    updatedDay: 1,
  });
}

describe('nightly diary lines', () => {
  it('records one line per active colonist at close, journals it, and lists eligibility in the request', async () => {
    const { db, gameId } = freshGame();
    const { ai } = makeFixture();
    await playDay(db, gameId, ai, {}, false);

    const added = journalOf(db, gameId, 'diary_entry_added').map(
      (e) => e.payload as { colonistId: number; day: number; text: string },
    );
    expect(added.length).toBeGreaterThan(0);
    expect(new Set(added.map((a) => a.colonistId)).size).toBe(added.length); // at most one each
    for (const a of added) {
      expect(a.day).toBe(1);
      expect(getDiary(db, gameId, a.colonistId)!.entries).toEqual([{ day: 1, text: a.text }]);
    }
    const summary = getSummaryWork(db, gameId, 1)!;
    expect(summary.status).toBe('complete');
    expect(summary.request.diaryColonists.map((c) => c.id).sort()).toEqual(
      added.map((a) => a.colonistId).sort(),
    );
    // A colonist with no activity gets no diary row (rows are created lazily).
    const quiet = loadGame(db, gameId)!.colonists.filter(
      (c) => !added.some((a) => a.colonistId === c.id),
    );
    for (const c of quiet) expect(getDiary(db, gameId, c.id)).toBeUndefined();
  });

  it('rejects ineligible lines with an audit entry and keeps the rest', async () => {
    const { db, gameId } = freshGame();
    const ai = createFixtureAiClient({
      narrate_beat: () => JSON.stringify({ narration: 'x', effects: [] }),
      resolve_player_action: () =>
        JSON.stringify({ narration: 'x', stance: 'played', effects: [] }),
      daily_summary: (r) => {
        const first = [...r.user.matchAll(/- id (\d+):/g)].map((m) => Number(m[1]))[0]!;
        return JSON.stringify({
          narration: 'A day.',
          effects: [],
          diaryLines: [
            { colonistId: first, text: 'I poured all night.' },
            { colonistId: first, text: 'I poured twice.' },
          ],
        });
      },
    });
    await playDay(db, gameId, ai, {}, false);
    const rejected = journalOf(db, gameId, 'diary_line_rejected');
    // 1 of 2 invalid is tolerated: the duplicate is audited, the first line is kept.
    expect(rejected.map((e) => (e.payload as { reason: string }).reason)).toEqual(['duplicate']);
    expect(journalOf(db, gameId, 'diary_entry_added')).toHaveLength(1);
  });

  it('retries the whole summary when more than half the lines are invalid, leaving no diary rows', async () => {
    const { db, gameId } = freshGame();
    const ai = createFixtureAiClient({
      narrate_beat: () => JSON.stringify({ narration: 'x', effects: [] }),
      resolve_player_action: () =>
        JSON.stringify({ narration: 'x', stance: 'played', effects: [] }),
      daily_summary: () =>
        JSON.stringify({
          narration: 'A day.',
          effects: [],
          diaryLines: [{ colonistId: 999, text: 'Nope.' }],
        }),
    });
    await runTicks(db, gameId, ai, TICKS_PER_EVENING);
    const closed = await closeDay(db, gameId, ai);
    expect(closed).toEqual({ ok: false, reason: 'ai_unavailable' });
    expect(getSummaryWork(db, gameId, 1)!.status).toBe('failed');
    expect(journalOf(db, gameId, 'diary_entry_added')).toHaveLength(0);
    expect(journalOf(db, gameId, 'day_summary')).toHaveLength(0);
  });

  it('reads old pending summary rows without diaryColonists as an empty list', async () => {
    const { db, gameId } = freshGame();
    db.prepare(
      `INSERT INTO pending_day_summaries (game_id, day, tick, request_json, status, created_at)
       VALUES (?, 1, 8, ?, 'pending', 'x')`,
    ).run(gameId, JSON.stringify({ daySlice: 'Day 1 slice' }));
    expect(findPendingSummary(db, gameId)!.request.diaryColonists).toEqual([]);

    const { ai, calls } = makeFixture();
    runStartupIntegrityCheck(db, gameId, ai);
    await getInFlightSummaryWork(db, gameId);
    expect(getSummaryWork(db, gameId, 1)!.status).toBe('complete');
    expect(calls.find((c) => c.task === 'daily_summary')!.user).toContain('- (none)');
    expect(journalOf(db, gameId, 'diary_entry_added')).toHaveLength(0);
  });
});

describe('atomic summary + diary + compression row', () => {
  it('commits the summary, its diary lines, and the compression row together, or not at all', async () => {
    const { db, gameId } = freshGame();
    const { ai } = makeFixture();
    await playDay(db, gameId, ai); // day 1, so the seeded entry is a genuine earlier day
    // Every colonist is one line short of overflow, so tonight's line tips each over 800.
    for (const c of loadGame(db, gameId)!.colonists) seedDiary(db, gameId, c.id, 760);
    const summariesBefore = journalOf(db, gameId, 'day_summary').length;
    const entriesBefore = journalOf(db, gameId, 'diary_entry_added').length;
    await runTicks(db, gameId, ai, TICKS_PER_EVENING);

    // Crash after the AI result, before the final transaction.
    await expect(
      closeDay(db, gameId, ai, {
        beforeFinalize: () => {
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow('boom');
    expect(journalOf(db, gameId, 'day_summary')).toHaveLength(summariesBefore);
    expect(journalOf(db, gameId, 'diary_entry_added')).toHaveLength(entriesBefore);
    expect(listCompressions(db, gameId)).toHaveLength(0);
    for (const c of loadGame(db, gameId)!.colonists) {
      expect(getDiary(db, gameId, c.id)!.entries).toHaveLength(1); // untouched seed
    }

    // Restart: the durable pending summary resumes and everything lands in one commit.
    runStartupIntegrityCheck(db, gameId, ai);
    await getInFlightSummaryWork(db, gameId);
    await settleCompression(db, gameId);
    const added = journalOf(db, gameId, 'diary_entry_added').slice(entriesBefore);
    expect(added.length).toBeGreaterThan(0);
    expect(journalOf(db, gameId, 'day_summary')).toHaveLength(summariesBefore + 1);
    const rows = listCompressions(db, gameId);
    expect(rows.map((r) => r.colonistId).sort()).toEqual(
      added.map((a) => (a.payload as { colonistId: number }).colonistId).sort(),
    );
    expect(new Set(rows.map((r) => r.status))).toEqual(new Set(['complete']));
  });

  it('opens at most one compression per colonist while one is open', async () => {
    const { db, gameId } = freshGame();
    const fx = makeFixture();
    await playDay(db, gameId, fx.ai);
    seedDiary(db, gameId, 1, 790);
    insertCompression(db, {
      gameId,
      requestedDay: 0,
      request: {
        colonistId: 1,
        throughDay: 1,
        openingBefore: '',
        entriesToCompress: [{ day: 1, text: 'x' }],
      },
    });
    db.prepare("UPDATE pending_diary_compressions SET status = 'failed'").run();
    fx.failCompress.remaining = 99;
    await playDay(db, gameId, fx.ai, {}, false);
    expect(listCompressions(db, gameId).find((r) => r.colonistId === 1)!.status).toBe('failed');
    const forOne = listCompressions(db, gameId).filter((r) => r.colonistId === 1);
    expect(forOne).toHaveLength(1); // no second row beside the open (reset-to-pending) one
  });
});

describe('diary compression over a 12-day fixture run', () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'space-tavern-diary-'));
  });
  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  async function runDays(
    db: Db,
    gameId: number,
    ai: AiClient,
    from: number,
    to: number,
    hooks: CloseDayHooks = {},
  ): Promise<void> {
    for (let day = from; day <= to; day++) await playDay(db, gameId, ai, hooks);
  }

  it('produces nightly entries and compresses each diary once when it passes 800 words', async () => {
    const { db, gameId } = freshGame();
    const fx = makeFixture();
    await runDays(db, gameId, fx.ai, 1, 12);

    expect(journalOf(db, gameId, 'diary_entry_added').length).toBeGreaterThanOrEqual(12);
    const compressed = journalOf(db, gameId, 'diary_compressed').map(
      (e) =>
        e.payload as {
          colonistId: number;
          throughDay: number;
          wordsBefore: number;
          wordsAfter: number;
        },
    );
    expect(compressed.length).toBeGreaterThan(0);
    // At most one compression per colonist over 12 days (9 entries of 90 words cross 800 once).
    expect(new Set(compressed.map((c) => c.colonistId)).size).toBe(compressed.length);
    for (const c of compressed) {
      expect(c.wordsBefore).toBeGreaterThan(800);
      expect(c.wordsAfter).toBeLessThan(c.wordsBefore);
      const diary = getDiary(db, gameId, c.colonistId)!;
      expect(diary.compressedThroughDay).toBe(c.throughDay);
      expect(diary.entries.every((e) => e.day > c.throughDay)).toBe(true);
      expect(diaryWordCount(diary)).toBeLessThanOrEqual(800);
    }
    // The frozen request kept the newest <= 400 words verbatim and compressed only older entries.
    for (const row of listCompressions(db, gameId)) {
      const compressedDays = row.request.entriesToCompress.map((e) => e.day);
      expect(Math.max(...compressedDays)).toBe(row.throughDay);
      expect(new Set(compressedDays).size).toBe(compressedDays.length);
    }
    for (const row of listCompressions(db, gameId)) expect(row.status).toBe('complete');

    // The compression prompt is within budget and carries the frozen request.
    for (const call of fx.calls.filter((c) => c.task === 'compress_diary')) {
      expect(call.user.length).toBeLessThanOrEqual(PROMPT_BUDGET_CHARS.compress_diary);
    }
    // No prompt of any task exceeds its budget.
    for (const call of fx.calls) {
      expect(call.user.length).toBeLessThanOrEqual(
        PROMPT_BUDGET_CHARS[call.task as keyof typeof PROMPT_BUDGET_CHARS],
      );
    }
    // Beat participants see their diary under the private heading.
    expect(
      fx.calls.some(
        (c) =>
          c.task === 'narrate_beat' && c.user.includes('Diary (private context; never quote):'),
      ),
    ).toBe(true);
  }, 60_000);

  it('never blocks openDay: the next day opens while compression is still queued', async () => {
    const { db, gameId } = freshGame();
    const { ai } = makeFixture();
    await playDay(db, gameId, ai);
    for (const c of loadGame(db, gameId)!.colonists) seedDiary(db, gameId, c.id, 790);
    await runTicks(db, gameId, ai, TICKS_PER_EVENING);
    const closed = await closeDay(db, gameId, ai);
    expect(closed.ok).toBe(true);
    // The summary is complete, so the day opens without awaiting the runner.
    expect(openDay(db, gameId)).toEqual({ ok: true });
    await settleCompression(db, gameId);
    expect(journalOf(db, gameId, 'diary_compressed').length).toBeGreaterThan(0);
  });

  it('crashing mid-compression resumes to the same world as an uninterrupted run', async () => {
    const refDb = openDb(join(tmpDir, 'ref.db'));
    const ref = freshGame(refDb);
    await runDays(refDb, ref.gameId, makeFixture().ai, 1, 12);
    const expected = digest(refDb, ref.gameId);
    expect(expected.journal.some((e) => e.type === 'diary_compressed')).toBe(true);

    let db = openDb(join(tmpDir, 'crash.db'));
    const { gameId } = freshGame(db);
    const fx = makeFixture();
    let thrown = false;
    const hooks: CloseDayHooks = {
      diaryCompression: {
        beforeApply: () => {
          if (thrown) return;
          thrown = true;
          throw new Error('crash mid-compression');
        },
      },
    };
    let day = 1;
    while (!thrown && day <= 12) {
      await playDay(db, gameId, fx.ai, hooks);
      day++;
    }
    expect(thrown).toBe(true);
    // The row is durable and still pending; the diary is not yet compressed.
    expect(listCompressions(db, gameId).some((r) => r.status === 'pending')).toBe(true);
    const callsBefore = fx.calls.filter((c) => c.task === 'compress_diary').length;

    db.close();
    db = openDb(join(tmpDir, 'crash.db'));
    runMigrations(db);
    runStartupIntegrityCheck(db, gameId, fx.ai);
    await settleCompression(db, gameId);
    expect(fx.calls.filter((c) => c.task === 'compress_diary').length).toBeGreaterThan(callsBefore);
    expect(listCompressions(db, gameId).every((r) => r.status === 'complete')).toBe(true);

    await runDays(db, gameId, fx.ai, day, 12);
    expect(digest(db, gameId)).toEqual(expected);
  }, 120_000);

  it('a crash after the apply commits re-applies nothing on restart', async () => {
    let db = openDb(join(tmpDir, 'after.db'));
    const { gameId } = freshGame(db);
    const fx = makeFixture();
    await playDay(db, gameId, fx.ai);
    for (const c of loadGame(db, gameId)!.colonists) seedDiary(db, gameId, c.id, 790);
    await runTicks(db, gameId, fx.ai, TICKS_PER_EVENING);
    await closeDay(db, gameId, fx.ai, {
      diaryCompression: {
        afterApply: () => {
          throw new Error('crash after apply');
        },
      },
    });
    await settleCompression(db, gameId);
    const before = digest(db, gameId);
    const compressBefore = fx.calls.filter((c) => c.task === 'compress_diary').length;
    expect(before.compressions.filter((c) => c.status === 'complete').length).toBeGreaterThan(0);

    db.close();
    db = openDb(join(tmpDir, 'after.db'));
    runMigrations(db);
    runStartupIntegrityCheck(db, gameId, fx.ai);
    await settleCompression(db, gameId);
    const after = digest(db, gameId);
    // Rows the crash left pending finish; everything already applied is untouched, never doubled.
    const applied = (d: ReturnType<typeof digest>) =>
      d.journal.filter((e) => e.type === 'diary_compressed').length;
    expect(applied(after)).toBeGreaterThanOrEqual(applied(before));
    const perColonist = after.journal
      .filter((e) => e.type === 'diary_compressed')
      .map((e) => (e.payload as { colonistId: number }).colonistId);
    expect(new Set(perColonist).size).toBe(perColonist.length);
    expect(
      fx.calls.filter((c) => c.task === 'compress_diary').length - compressBefore,
    ).toBeLessThanOrEqual(before.compressions.filter((c) => c.status === 'pending').length);
  });

  it('startup resumes pending rows but not failed ones', async () => {
    const { db, gameId } = freshGame();
    const fx = makeFixture();
    const request = (colonistId: number) => ({
      colonistId,
      throughDay: 1,
      openingBefore: '',
      entriesToCompress: [{ day: 1, text: 'a long night' }],
    });
    for (const id of [1, 2]) {
      seedDiary(db, gameId, id, 850);
      insertCompression(db, { gameId, requestedDay: 1, request: request(id) });
    }
    db.prepare(
      "UPDATE pending_diary_compressions SET status = 'failed' WHERE colonist_id = 2",
    ).run();

    runStartupIntegrityCheck(db, gameId, fx.ai);
    await settleCompression(db, gameId);
    const byColonist = Object.fromEntries(
      listCompressions(db, gameId).map((r) => [r.colonistId, r.status]),
    );
    expect(byColonist).toEqual({ 1: 'complete', 2: 'failed' });
    expect(fx.calls.filter((c) => c.task === 'compress_diary')).toHaveLength(1);
    expect(getDiary(db, gameId, 1)!.opening).toContain('folded');
    expect(getDiary(db, gameId, 2)!.opening).toBe('');
  });

  it('failure marks the row failed, the next close resets it, and the retry succeeds', async () => {
    const { db, gameId } = freshGame();
    const fx = makeFixture();
    seedDiary(db, gameId, 1, 790);
    for (const c of loadGame(db, gameId)!.colonists)
      if (c.id !== 1) seedDiary(db, gameId, c.id, 10);
    fx.failCompress.remaining = 99;
    // Day 2: every seeded diary tips over 800 and the compression fails every time.
    let failedRows = 0;
    for (let i = 0; i < 4 && failedRows === 0; i++) {
      await playDay(db, gameId, fx.ai);
      failedRows = listCompressions(db, gameId).filter((r) => r.status === 'failed').length;
    }
    expect(failedRows).toBeGreaterThan(0);
    expect(
      journalOf(db, gameId, 'ai_task_failed').some(
        (e) => (e.payload as { task: string }).task === 'compress_diary',
      ),
    ).toBe(true);
    const stuck = listCompressions(db, gameId).find((r) => r.status === 'failed')!;
    // The diary just runs long meanwhile; the story is untouched.
    expect(diaryWordCount(getDiary(db, gameId, stuck.colonistId)!)).toBeGreaterThan(800);
    expect(getPendingBeat(db, gameId)).toBeUndefined();

    // Next successful close: failed -> pending (once), then it succeeds.
    fx.failCompress.remaining = 0;
    await playDay(db, gameId, fx.ai);
    const row = listCompressions(db, gameId).find(
      (r) => r.colonistId === stuck.colonistId && r.requestedDay === stuck.requestedDay,
    )!;
    expect(row.status).toBe('complete');
    expect(
      journalOf(db, gameId, 'diary_compressed').some(
        (e) => (e.payload as { colonistId: number }).colonistId === stuck.colonistId,
      ),
    ).toBe(true);
  }, 60_000);
});

describe('diaries are never player-facing', () => {
  let server: Server | undefined;
  afterEach(async () => {
    if (server?.listening) {
      await new Promise<void>((resolve) => {
        server!.close(() => resolve());
        setImmediate(() => {
          server!.closeIdleConnections();
          server!.closeAllConnections();
        });
      });
    }
  });

  it('keeps diary text and diary bookkeeping out of every player view', async () => {
    const { db, gameId } = freshGame();
    const fx = makeFixture();
    for (const c of loadGame(db, gameId)!.colonists) {
      saveDiary(db, gameId, {
        colonistId: c.id,
        opening: `${MARKER} opening`,
        entries: [{ day: 1, text: `${MARKER} entry` }],
        compressedThroughDay: 0,
        updatedDay: 1,
      });
    }
    await playDay(db, gameId, fx.ai, {}, false);
    expect(journalOf(db, gameId, 'diary_entry_added').length).toBeGreaterThan(0);

    const app = createApp(db, fx.ai);
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const address = server!.address();
    const base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    for (const path of [`/api/games/${gameId}`, `/api/games/${gameId}/beat`, '/api/games']) {
      const body = await (await fetch(`${base}${path}`)).text();
      expect(body).not.toContain(MARKER);
      expect(body).not.toContain('diary_entry_added');
      expect(body).not.toContain('diary_compressed');
      expect(body).not.toContain('diary_line_rejected');
    }
  });

  it('puts the diary only in the prompt of the beat participant, under the private heading', async () => {
    const { db, gameId } = freshGame();
    const fx = makeFixture();
    for (const c of loadGame(db, gameId)!.colonists) {
      saveDiary(db, gameId, {
        colonistId: c.id,
        opening: '',
        entries: [{ day: 1, text: `${MARKER}-${c.id}` }],
        compressedThroughDay: 0,
        updatedDay: 1,
      });
    }
    await runTicks(db, gameId, fx.ai, TICKS_PER_EVENING);
    const beat = fx.calls.find((c) => c.task === 'narrate_beat');
    expect(beat).toBeDefined();
    expect(beat!.user).toContain('Diary (private context; never quote):');
    // Exactly one colonist's diary (the single participant) is in the prompt.
    expect([...beat!.user.matchAll(new RegExp(`${MARKER}-\\d+`, 'g'))]).toHaveLength(1);
  });
});

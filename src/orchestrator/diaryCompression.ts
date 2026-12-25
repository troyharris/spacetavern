import type Database from 'better-sqlite3';
import type { AiClient } from '../ai/client.js';
import { TICKS_PER_EVENING } from '../content/tuning.js';
import { applyDiaryCompression, diaryWordCount } from '../narrator/diary.js';
import { compressDiary } from '../narrator/tasks.js';
import { journalPayload } from '../shared/journal.js';
import {
  findNextPendingCompression,
  getCompression,
  markCompressionComplete,
  markCompressionFailed,
  type CompressionRow,
} from '../store/compressionRepo.js';
import { getDiary, saveDiary } from '../store/diaryRepo.js';
import { appendJournal } from '../store/gameRepo.js';
import { appendAttemptLogs } from './aiLogging.js';
import { getInFlightCompressionWork, trackCompressionWork } from './inFlight.js';

// Background diary compression (docs/09 Contract 6). A durable queue (`pending_diary_compressions`)
// drained sequentially per game after the daily summary completes. It never blocks `openDay`, and
// failure is invisible to the story: the row becomes `failed`, `ai_task_failed` is journaled
// (bookkeeping), and the next successful nightly close resets it to `pending`.

/** Test-only crash seams. A throw aborts the runner exactly as a process crash would. */
export interface DiaryCompressionHooks {
  /** After a validated model result, before the apply transaction. */
  beforeApply?: (row: CompressionRow) => void;
  /** After the apply transaction committed. */
  afterApply?: (row: CompressionRow) => void;
}

async function runOne(
  db: Database.Database,
  row: CompressionRow,
  aiClient: AiClient,
  hooks: DiaryCompressionHooks,
): Promise<void> {
  const result = await compressDiary(aiClient, row.request);

  if (result.outcome === 'failed') {
    db.transaction(() => {
      if (!markCompressionFailed(db, row.gameId, row.colonistId, row.requestedDay)) return;
      const [journalId] = appendJournal(db, row.gameId, [
        {
          day: row.requestedDay,
          tick: TICKS_PER_EVENING,
          type: 'ai_task_failed',
          payload: journalPayload.parse({
            type: 'ai_task_failed',
            task: 'compress_diary',
            message: `Diary compression for colonist ${row.colonistId} failed; it retries after the next close.`,
          }),
        },
      ]);
      if (journalId === undefined) throw new Error('diaryCompression: failure journal had no id');
      appendAttemptLogs(db, {
        gameId: row.gameId,
        journalId,
        task: 'compress_diary',
        attempts: result.attempts,
      });
    })();
    return;
  }

  hooks.beforeApply?.(row);
  db.transaction(() => {
    const fresh = getCompression(db, row.gameId, row.colonistId, row.requestedDay);
    if (!fresh || fresh.status !== 'pending') return; // settled by another runner
    const diary = getDiary(db, row.gameId, row.colonistId);
    const applied = diary ? applyDiaryCompression(diary, row.throughDay, result.opening) : null;
    markCompressionComplete(db, row.gameId, row.colonistId, row.requestedDay);
    if (!diary || !applied) return; // idempotent: already compressed through this day

    saveDiary(db, row.gameId, { ...diary, ...applied });
    const [journalId] = appendJournal(db, row.gameId, [
      {
        day: row.requestedDay,
        tick: TICKS_PER_EVENING,
        type: 'diary_compressed',
        payload: journalPayload.parse({
          type: 'diary_compressed',
          colonistId: row.colonistId,
          throughDay: row.throughDay,
          wordsBefore: diaryWordCount(diary),
          wordsAfter: diaryWordCount(applied),
        }),
      },
    ]);
    if (journalId === undefined) throw new Error('diaryCompression: apply journal had no id');
    appendAttemptLogs(db, {
      gameId: row.gameId,
      journalId,
      task: 'compress_diary',
      attempts: result.attempts,
    });
  })();
  hooks.afterApply?.(row);
}

async function drain(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
  hooks: DiaryCompressionHooks,
): Promise<void> {
  for (;;) {
    const row = findNextPendingCompression(db, gameId);
    if (!row) return;
    await runOne(db, row, aiClient, hooks);
  }
}

/**
 * Starts (or chains behind) the per-game compression runner and returns immediately. A thrown
 * error leaves the durable `pending` row as the crash-resume signal; the startup check restarts it.
 */
export function startDiaryCompression(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
  hooks: DiaryCompressionHooks = {},
): void {
  if (!findNextPendingCompression(db, gameId) && !getInFlightCompressionWork(db, gameId)) return;
  const previous = getInFlightCompressionWork(db, gameId) ?? Promise.resolve();
  const work = previous
    .then(() => drain(db, gameId, aiClient, hooks))
    .catch(() => {
      // Leave the pending row for the startup check.
    });
  trackCompressionWork(db, gameId, work);
}

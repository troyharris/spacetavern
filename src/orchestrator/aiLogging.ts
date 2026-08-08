import type Database from 'better-sqlite3';
import type { AttemptRecord } from '../ai/client.js';
import type { ValidationReport } from '../narrator/validate.js';
import { journalPayload } from '../shared/journal.js';
import { appendAiLog } from '../store/aiLog.js';
import { appendJournal } from '../store/gameRepo.js';

export function appendValidationAudit(
  db: Database.Database,
  input: {
    gameId: number;
    day: number;
    tick: number;
    beatId: number;
    report: ValidationReport | undefined;
    attempts: AttemptRecord[];
  },
): void {
  if (!input.report) return;
  const entries: { day: number; tick: number; type: string; payload: unknown }[] = [];
  if (input.report.clamps.length > 0) {
    const payload = journalPayload.parse({
      type: 'validation_clamped',
      beatId: input.beatId,
      clamps: input.report.clamps,
    });
    entries.push({ day: input.day, tick: input.tick, type: payload.type, payload });
  }

  const successfulRaw = [...input.attempts]
    .reverse()
    .find((attempt) => attempt.outcome === 'parse_ok')?.responseText;
  let rawEffects: unknown[] = [];
  if (successfulRaw) {
    try {
      const stripped = successfulRaw.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
      const parsed = JSON.parse(stripped) as { effects?: unknown[] };
      rawEffects = Array.isArray(parsed.effects) ? parsed.effects : [];
    } catch {
      rawEffects = [];
    }
  }
  for (const drop of input.report.drops) {
    const payload = journalPayload.parse({
      type: 'effect_rejected',
      beatId: input.beatId,
      raw: rawEffects[drop.effectIndex] ?? null,
      reason: drop.reason,
    });
    entries.push({ day: input.day, tick: input.tick, type: payload.type, payload });
  }
  appendJournal(db, input.gameId, entries);
}

export function appendAttemptLogs(
  db: Database.Database,
  input: {
    gameId: number;
    journalId: number;
    task: string;
    attempts: AttemptRecord[];
  },
): void {
  input.attempts.forEach((attempt, index) => {
    const outcome = attempt.outcome === 'parse_ok' ? 'ok' : attempt.outcome;
    appendAiLog(db, {
      gameId: input.gameId,
      journalId: input.journalId,
      task: input.task,
      model: attempt.model,
      endpoint: attempt.endpoint,
      attempt: index + 1,
      // Retained in the schema for old logs. New runtime attempts never use fallback models.
      isFallback: false,
      request: attempt.request,
      response: null,
      responseText: attempt.responseText ?? null,
      transportError:
        attempt.outcome === 'transport_error' || attempt.outcome === 'timeout'
          ? (attempt.errorMessage ?? null)
          : null,
      validationReport:
        attempt.validationReport ??
        (attempt.errorMessage ? { failReason: attempt.errorMessage } : null),
      latencyMs: attempt.latencyMs,
      outcome,
    });
  });
}

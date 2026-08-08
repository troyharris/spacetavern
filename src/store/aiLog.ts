import type Database from 'better-sqlite3';

// store/ has no game logic (docs/11) — plain rows. The orchestrator calls this (ai/ has no DB;
// store has no game logic) to record every model call for debugging and fixture harvesting
// (docs/10, docs/13 tooling). Full request JSON is stored at slice (a dated, deliberate choice
// for this local single-player app — see docs/10's "Unresolved" note, resolved in Chunk 7).

export interface AiLogInput {
  gameId: number;
  journalId: number | null;
  task: string;
  model: string;
  endpoint: string;
  attempt: number;
  isFallback: boolean;
  request: unknown;
  response: unknown | null;
  responseText: string | null;
  transportError: string | null;
  validationReport: unknown | null;
  latencyMs: number | null;
  outcome: string;
}

export interface AiLogRow {
  id: number;
  gameId: number;
  journalId: number | null;
  task: string;
  model: string;
  endpoint: string;
  attempt: number;
  isFallback: boolean;
  request: unknown;
  response: unknown | null;
  responseText: string | null;
  transportError: string | null;
  validationReport: unknown | null;
  latencyMs: number | null;
  outcome: string;
  createdAt: string;
}

interface AiLogDbRow {
  id: number;
  game_id: number;
  journal_id: number | null;
  task: string;
  model: string;
  endpoint: string;
  attempt: number;
  is_fallback: number;
  request_json: string;
  response_json: string | null;
  raw_response_text: string | null;
  transport_error: string | null;
  validation_report_json: string | null;
  latency_ms: number | null;
  outcome: string;
  created_at: string;
}

function fromDbRow(row: AiLogDbRow): AiLogRow {
  return {
    id: row.id,
    gameId: row.game_id,
    journalId: row.journal_id,
    task: row.task,
    model: row.model,
    endpoint: row.endpoint,
    attempt: row.attempt,
    isFallback: row.is_fallback === 1,
    request: JSON.parse(row.request_json) as unknown,
    response: row.response_json !== null ? (JSON.parse(row.response_json) as unknown) : null,
    responseText: row.raw_response_text,
    transportError: row.transport_error,
    validationReport:
      row.validation_report_json !== null
        ? (JSON.parse(row.validation_report_json) as unknown)
        : null,
    latencyMs: row.latency_ms,
    outcome: row.outcome,
    createdAt: row.created_at,
  };
}

export function appendAiLog(db: Database.Database, input: AiLogInput): number {
  const result = db
    .prepare(
      `INSERT INTO ai_log
         (game_id, journal_id, task, model, endpoint, attempt, is_fallback, request_json,
          response_json, raw_response_text, transport_error, validation_report_json,
          latency_ms, outcome, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.gameId,
      input.journalId,
      input.task,
      input.model,
      input.endpoint,
      input.attempt,
      input.isFallback ? 1 : 0,
      JSON.stringify(input.request),
      input.response !== null ? JSON.stringify(input.response) : null,
      input.responseText,
      input.transportError,
      input.validationReport !== null ? JSON.stringify(input.validationReport) : null,
      input.latencyMs,
      input.outcome,
      new Date().toISOString(),
    );
  return Number(result.lastInsertRowid);
}

export function getAiLogById(db: Database.Database, id: number): AiLogRow | undefined {
  const row = db.prepare('SELECT * FROM ai_log WHERE id = ?').get(id) as AiLogDbRow | undefined;
  return row ? fromDbRow(row) : undefined;
}

export function listAiLogs(db: Database.Database, gameId: number): AiLogRow[] {
  const rows = db
    .prepare('SELECT * FROM ai_log WHERE game_id = ? ORDER BY id')
    .all(gameId) as AiLogDbRow[];
  return rows.map(fromDbRow);
}

/** For the AI-status chip (docs/11): the most recent call's outcome for this game, if any. */
export function getLatestOutcome(db: Database.Database, gameId: number): string | undefined {
  const row = db
    .prepare('SELECT outcome FROM ai_log WHERE game_id = ? ORDER BY id DESC LIMIT 1')
    .get(gameId) as { outcome: string } | undefined;
  return row?.outcome;
}

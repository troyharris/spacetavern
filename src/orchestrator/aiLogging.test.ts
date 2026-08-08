import { describe, expect, it } from 'vitest';
import type { AttemptRecord } from '../ai/client.js';
import { listAiLogs } from '../store/aiLog.js';
import { openDb } from '../store/db.js';
import { appendJournal, createGame } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { appendAttemptLogs } from './aiLogging.js';

describe('appendAttemptLogs', () => {
  it('persists bounded same-model attempts in order with one lifecycle backlink', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createGame(db, {
      name: 'Outpost Tavern',
      seed: 1,
      colonists: [],
      player: { name: 'Keeper', backstory: '' },
      tavern: { cash: 200, reputation: 0 },
      menu: [{ key: 'swill', name: 'cheap swill', price: 4, stock: null }],
    });
    const [journalId] = appendJournal(db, gameId, [
      { day: 1, tick: 3, type: 'beat_opened', payload: { type: 'beat_opened', beatId: 9 } },
    ]);
    if (journalId === undefined) throw new Error('expected journal id');

    const base = {
      endpoint: 'default',
      latencyMs: 12,
      request: { url: 'https://example.test/chat/completions', body: { messages: [] } },
    };
    const attempts: AttemptRecord[] = [
      {
        ...base,
        model: 'primary',
        outcome: 'validate_failed',
        responseText: '{"bad":true}',
        errorMessage: 'narration is required',
        validationReport: { failReason: 'narration is required' },
      },
      {
        ...base,
        model: 'primary',
        outcome: 'parse_ok',
        responseText: '{"narration":"Recovered.","effects":[]}',
        validationReport: { clamps: [], drops: [] },
      },
    ];

    appendAttemptLogs(db, {
      gameId,
      journalId,
      task: 'narrate_beat',
      attempts,
    });

    const logs = listAiLogs(db, gameId);
    expect(logs.map((row) => row.attempt)).toEqual([1, 2]);
    expect(logs.map((row) => row.outcome)).toEqual(['validate_failed', 'ok']);
    expect(logs.every((row) => row.journalId === journalId)).toBe(true);
    expect(logs[0]?.responseText).toBe('{"bad":true}');
    expect(logs[1]?.endpoint).toBe('default');
    expect(logs.every((row) => row.isFallback === false)).toBe(true);
  });
});

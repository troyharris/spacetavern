import { describe, expect, it } from 'vitest';
import { appendAiLog, getAiLogById } from './aiLog.js';
import { openDb } from './db.js';
import { createGame } from './gameRepo.js';
import { runMigrations } from './migrations/index.js';

function setupGame() {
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
  return { db, gameId };
}

describe('aiLog', () => {
  it('round-trips a full log entry', () => {
    const { db, gameId } = setupGame();
    const id = appendAiLog(db, {
      gameId,
      journalId: null,
      task: 'narrate_beat',
      model: 'strong-model',
      endpoint: 'default',
      attempt: 1,
      isFallback: false,
      request: { system: 'sys', user: 'usr' },
      response: { narration: 'Something happens.', effects: [] },
      responseText: '{"narration":"Something happens.","effects":[]}',
      transportError: null,
      validationReport: { clamps: [], drops: [] },
      latencyMs: 842,
      outcome: 'ok',
    });

    const row = getAiLogById(db, id);
    expect(row?.gameId).toBe(gameId);
    expect(row?.journalId).toBeNull();
    expect(row?.task).toBe('narrate_beat');
    expect(row?.model).toBe('strong-model');
    expect(row?.endpoint).toBe('default');
    expect(row?.attempt).toBe(1);
    expect(row?.isFallback).toBe(false);
    expect(row?.request).toEqual({ system: 'sys', user: 'usr' });
    expect(row?.response).toEqual({ narration: 'Something happens.', effects: [] });
    expect(row?.responseText).toContain('Something happens.');
    expect(row?.transportError).toBeNull();
    expect(row?.validationReport).toEqual({ clamps: [], drops: [] });
    expect(row?.latencyMs).toBe(842);
    expect(row?.outcome).toBe('ok');
    expect(typeof row?.createdAt).toBe('string');
  });

  it('handles null response/validationReport for failed attempts', () => {
    const { db, gameId } = setupGame();
    const id = appendAiLog(db, {
      gameId,
      journalId: null,
      task: 'daily_summary',
      model: 'n/a',
      endpoint: 'unavailable',
      attempt: 0,
      isFallback: false,
      request: { system: 'sys', user: 'usr' },
      response: null,
      responseText: null,
      transportError: null,
      validationReport: null,
      latencyMs: null,
      outcome: 'failed',
    });

    const row = getAiLogById(db, id);
    expect(row?.response).toBeNull();
    expect(row?.validationReport).toBeNull();
    expect(row?.latencyMs).toBeNull();
    expect(row?.outcome).toBe('failed');
  });

  it('backlinks to a journal row when provided', () => {
    const { db, gameId } = setupGame();
    const id = appendAiLog(db, {
      gameId,
      journalId: 42,
      task: 'resolve_player_action',
      model: 'strong-model',
      endpoint: 'default',
      attempt: 1,
      isFallback: false,
      request: {},
      response: {},
      responseText: '{}',
      transportError: null,
      validationReport: {},
      latencyMs: 100,
      outcome: 'ok',
    });
    expect(getAiLogById(db, id)?.journalId).toBe(42);
  });

  it('returns undefined for an unknown id', () => {
    const { db } = setupGame();
    expect(getAiLogById(db, 999)).toBeUndefined();
  });
});

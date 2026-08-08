import { describe, expect, it } from 'vitest';
import type { AiConfig } from '../ai/config.js';
import { createAiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import * as beatRepo from '../store/beatRepo.js';
import { listAiLogs } from '../store/aiLog.js';
import { openDb } from '../store/db.js';
import { runMigrations } from '../store/migrations/index.js';
import { retryBeatNarration } from './beats.js';
import { ensureGame, getPendingBeat } from './orchestrator.js';
import { advanceAndSettle, settleBeatWork } from './testHelpers.js';

const config: AiConfig = {
  endpoints: { default: { baseUrl: 'https://api.example.test/v1' } },
  tasks: {
    narrate_beat: {
      model: 'story-model',
      endpoint: 'default',
      structuredOutput: 'instructed',
      timeoutMs: 100,
    },
  },
};

describe('AI-required beat lifecycle', () => {
  it('preserves a failed opening until an explicit retry succeeds', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    const unavailable = createAiClient(config, async () =>
      Promise.resolve(new Response('unavailable', { status: 503 })),
    );

    let beatId: number | undefined;
    for (let i = 0; i < 8 && beatId === undefined; i++) {
      const result = await advanceAndSettle(db, gameId, unavailable);
      if (result.ok && result.beatPending) beatId = getPendingBeat(db, gameId)?.id;
    }
    expect(beatId).toBeDefined();
    expect(beatRepo.getBeat(db, beatId!)?.status).toBe('opening_failed');
    expect(beatRepo.getBeat(db, beatId!)?.openingNarration).toBeNull();
    expect(listAiLogs(db, gameId).filter((row) => row.task === 'narrate_beat')).toHaveLength(2);

    const working = createFixtureAiClient({
      narrate_beat: JSON.stringify({ narration: 'Okafor leans across the bar.', effects: [] }),
    });
    expect(retryBeatNarration(db, gameId, working).ok).toBe(true);
    await settleBeatWork(db, gameId);

    expect(beatRepo.getBeat(db, beatId!)?.status).toBe('awaiting_input');
    expect(beatRepo.getBeat(db, beatId!)?.openingSource).toBe('ai');
  });
});

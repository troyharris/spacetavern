import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { openDb } from '../store/db.js';
import type Database from 'better-sqlite3';
import { runMigrations } from '../store/migrations/index.js';
import { createApp } from './app.js';

// End-to-end route tests via real HTTP against an ephemeral listener (supertest isn't in the
// dependency list — a fetch-based ephemeral server matches the codebase's existing patterns).

let db: Database.Database;
let server: Server;
let baseUrl: string;
let failNarration = false;
let failSummary = false;

async function closeServer(serverToClose: Server): Promise<void> {
  // Node's fetch implementation pools keep-alive sockets. Close them explicitly so a test
  // listener cannot keep Vitest alive after the suite has finished.
  if (!serverToClose.listening) return;
  await new Promise<void>((resolve, reject) => {
    serverToClose.close((error) => (error ? reject(error) : resolve()));
    setImmediate(() => {
      serverToClose.closeIdleConnections();
      serverToClose.closeAllConnections();
    });
  });
}

function autoClient(): AiClient {
  return createFixtureAiClient({
    narrate_beat: () =>
      failNarration
        ? 'invalid narration response'
        : JSON.stringify({ narration: 'Something happens.', effects: [] }),
    resolve_player_action: () =>
      JSON.stringify({ narration: 'The moment passes.', stance: 'played', effects: [] }),
    daily_summary: () =>
      failSummary
        ? 'invalid summary response'
        : JSON.stringify({ narration: 'A day at the Outpost Tavern.' }),
  });
}

beforeEach(async () => {
  failNarration = false;
  failSummary = false;
  db = openDb(':memory:');
  runMigrations(db);
  const app = createApp(db, autoClient());
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  try {
    await closeServer(server);
  } finally {
    db.close();
  }
});

// Loose shape covering every field this test file reads across the various endpoints — a real
// client uses shared/api.ts's zod schemas instead (see src/ui/api.ts); this is just enough
// typing to avoid `any` while exercising the routes as plain JSON over HTTP.
interface ApiBody {
  error?: string;
  id?: number;
  games?: { id: number; name: string; day: number; phase: string; playerName: string }[];
  game?: { id: number; day: number; phase: string; aiStatus: string };
  colonists?: { id: number; name: string; present: boolean }[];
  pendingBeat?: {
    beatId: number;
    status: string;
    prompt: string | null;
    colonistName: string | null;
  } | null;
  journal?: { id: number; type: string; text: string }[];
  summary?: { day: number; text: string } | null;
}

async function postJson(
  path: string,
  body: unknown = {},
): Promise<{ status: number; body: ApiBody }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as ApiBody };
}

async function getJson(path: string): Promise<{ status: number; body: ApiBody }> {
  const res = await fetch(`${baseUrl}${path}`);
  return { status: res.status, body: (await res.json()) as ApiBody };
}

async function waitForBeatStatus(
  gameId: number,
  predicate: (status: string | null) => boolean,
): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const polled = await getJson(`/api/games/${gameId}/beat`);
    const status: string | null = polled.body.pendingBeat?.status ?? null;
    if (predicate(status)) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error('waitForBeatStatus: timed out');
}

describe('server routes — end-to-end via HTTP', () => {
  it('can repeatedly start and stop listeners without leaving the database open', async () => {
    for (let cycle = 0; cycle < 3; cycle++) {
      const cycleDb = openDb(':memory:');
      runMigrations(cycleDb);
      let cycleServer!: Server;
      await new Promise<void>((resolve) => {
        cycleServer = createApp(cycleDb, autoClient()).listen(0, resolve);
      });

      const address = cycleServer.address();
      if (!address || typeof address === 'string')
        throw new Error('expected an ephemeral TCP listener');
      const response = await fetch(`http://127.0.0.1:${address.port}/api/games`);
      expect(response.status).toBe(200);
      await response.body?.cancel();

      await closeServer(cycleServer);
      cycleDb.close();
      expect(cycleDb.open).toBe(false);
    }
  });

  it('lists no games initially, creates one, and fetches it', async () => {
    const empty = await getJson('/api/games');
    expect(empty.body.games).toEqual([]);

    const created = await postJson('/api/games', { playerName: 'Riley', backstory: 'A drifter.' });
    expect(created.status).toBe(200);
    const gameId = created.body.id as number;

    const listed = await getJson('/api/games');
    expect(listed.body.games).toHaveLength(1);
    expect(listed.body.games![0]!.playerName).toBe('Riley');

    const fetched = await getJson(`/api/games/${gameId}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.game!.day).toBe(1);
    expect(fetched.body.game!.aiStatus).toBe('ok');
    expect(fetched.body.pendingBeat).toBeNull();
  });

  it('regression: creating a second game (same starter-cast colonist ids) succeeds', async () => {
    // This is exactly the flow that surfaced the colonists.id UNIQUE-constraint bug: click "New
    // Game" a second time from the games list, in the same database.
    const first = await postJson('/api/games', { playerName: 'Riley', backstory: '' });
    expect(first.status).toBe(200);

    const second = await postJson('/api/games', { playerName: 'Sam', backstory: '' });
    expect(second.status).toBe(200);
    expect(second.body.id).not.toBe(first.body.id);

    const listed = await getJson('/api/games');
    expect(listed.body.games).toHaveLength(2);

    const secondFetched = await getJson(`/api/games/${second.body.id as number}`);
    expect(secondFetched.status).toBe(200);
    expect(secondFetched.body.colonists).toHaveLength(5);
  });

  it('rejects an empty player name on new game with 400', async () => {
    const result = await postJson('/api/games', { playerName: '', backstory: '' });
    expect(result.status).toBe(400);
  });

  it('returns 404 for a nonexistent game', async () => {
    const result = await getJson('/api/games/999999');
    expect(result.status).toBe(404);
  });

  it('advances through beat_pending, resolves via respond, and reaches evening_over', async () => {
    const created = await postJson('/api/games', { playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;

    let sawBeatPending = false;
    for (let ticksRun = 0; ticksRun < 8;) {
      const result = await postJson(`/api/games/${gameId}/advance`);
      if (result.status === 200) {
        ticksRun++;
        continue;
      }
      expect(result.body.error).toBe('beat_pending');
      sawBeatPending = true;
      await waitForBeatStatus(gameId, (status) => status === 'awaiting_input');

      // The pending beat names its participant (docs/12: "> OKAFOR IS WAITING —"), not a
      // guess at whoever happens to be present — see the colonistName fix.
      const polled = await getJson(`/api/games/${gameId}/beat`);
      expect(polled.body.pendingBeat?.colonistName).toBeTruthy();

      const responded = await postJson(`/api/games/${gameId}/respond`, {
        text: 'I nod and say nothing.',
      });
      expect(responded.status).toBe(200);
      await waitForBeatStatus(gameId, (status) => status === null);
    }
    expect(sawBeatPending).toBe(true);

    const overResult = await postJson(`/api/games/${gameId}/advance`);
    expect(overResult.status).toBe(409);
    expect(overResult.body.error).toBe('evening_over');

    const fetched = await getJson(`/api/games/${gameId}`);
    const resolvedLine = fetched.body.journal!.find((l) => l.type === 'beat_resolved');
    expect(resolvedLine).toBeDefined();
  }, 10000);

  it('exposes an explicit retry route when opening narration fails', async () => {
    failNarration = true;
    const created = await postJson('/api/games', { playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;

    for (let ticksRun = 0; ticksRun < 8; ticksRun++) {
      const result = await postJson(`/api/games/${gameId}/advance`);
      if (result.body.pendingBeat) break;
    }
    await waitForBeatStatus(gameId, (status) => status === 'opening_failed');

    failNarration = false;
    const retried = await postJson(`/api/games/${gameId}/retry-beat`);
    expect(retried.status).toBe(200);
    await waitForBeatStatus(gameId, (status) => status === 'awaiting_input');
  });

  it('closes and opens the day, and the summary appears on the closed game', async () => {
    const created = await postJson('/api/games', { playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;

    for (let ticksRun = 0; ticksRun < 8;) {
      const result = await postJson(`/api/games/${gameId}/advance`);
      if (result.status === 200) {
        ticksRun++;
        continue;
      }
      await waitForBeatStatus(gameId, (status) => status === 'awaiting_input');
      await postJson(`/api/games/${gameId}/pass`);
      await waitForBeatStatus(gameId, (status) => status === null);
    }

    const closeResult = await postJson(`/api/games/${gameId}/close-day`);
    expect(closeResult.status).toBe(200);

    const afterClose = await getJson(`/api/games/${gameId}`);
    expect(afterClose.body.game!.phase).toBe('closed');
    expect(afterClose.body.summary).toBeTruthy();
    expect(afterClose.body.summary!.text).toContain('Outpost Tavern');

    const openResult = await postJson(`/api/games/${gameId}/open-day`);
    expect(openResult.status).toBe(200);

    const afterOpen = await getJson(`/api/games/${gameId}`);
    expect(afterOpen.body.game!.phase).toBe('evening');
  }, 10000);

  it('keeps a failed daily summary closed and retries it explicitly', async () => {
    const created = await postJson('/api/games', { playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;

    for (let ticksRun = 0; ticksRun < 8;) {
      const result = await postJson(`/api/games/${gameId}/advance`);
      if (result.status === 200) {
        ticksRun++;
        continue;
      }
      await waitForBeatStatus(gameId, (status) => status === 'awaiting_input');
      await postJson(`/api/games/${gameId}/pass`);
      await waitForBeatStatus(gameId, (status) => status === null);
    }

    failSummary = true;
    const failedClose = await postJson(`/api/games/${gameId}/close-day`);
    expect(failedClose.status).toBe(503);
    const preserved = await getJson(`/api/games/${gameId}`);
    expect(preserved.body.game?.phase).toBe('closed');
    expect(preserved.body.summary).toBeNull();

    failSummary = false;
    const retriedClose = await postJson(`/api/games/${gameId}/close-day`);
    expect(retriedClose.status).toBe(200);
    expect((await getJson(`/api/games/${gameId}`)).body.summary).toBeTruthy();
  }, 10000);
});

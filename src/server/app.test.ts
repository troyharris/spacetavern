import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { openDb } from '../store/db.js';
import type Database from 'better-sqlite3';
import { runMigrations } from '../store/migrations/index.js';
import {
  appendJournal,
  findDaySummaryText,
  listJournal,
  loadGame,
  markGameFinished,
  saveSnapshot,
} from '../store/gameRepo.js';
import { insertMemory } from '../store/memoryRepo.js';
import { saveDiary } from '../store/diaryRepo.js';
import { journalDayResponse, personnelResponse } from '../shared/api.js';
import { GENERATED_CAST_DAILY_UPKEEP, TICKS_PER_EVENING } from '../content/tuning.js';
import { advanceResponse, getGameResponse } from '../shared/api.js';
import { fixtureCastBatchResponse } from '../narrator/castFixture.js';
import { createGeneratingGame } from '../orchestrator/orchestrator.js';
import { injectBeat } from '../orchestrator/testHelpers.js';
import { expireBeat, findScheduledBeatForDay, getBeat } from '../store/beatRepo.js';
import { createApp } from './app.js';

// End-to-end route tests via real HTTP against an ephemeral listener (supertest isn't in the
// dependency list — a fetch-based ephemeral server matches the codebase's existing patterns).

let db: Database.Database;
let server: Server;
let baseUrl: string;
let failNarration = false;
let failSummary = false;
let failCast = false;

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
    generate_colonist: (request) =>
      failCast ? 'invalid cast response' : fixtureCastBatchResponse(request),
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
  failCast = false;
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
  status?: string;
  completedBatches?: number;
  totalBatches?: number;
  failed?: boolean;
  games?: {
    id: number;
    name: string;
    day: number;
    phase: string;
    status: string;
    playerName: string;
  }[];
  game?: {
    id: number;
    day: number;
    phase: string;
    aiStatus: string;
    status: string;
    finishedReason: string | null;
    finishedDay: number | null;
  };
  insolvency?: { sinceDay: number; recoveryDaysRemaining: number } | null;
  ending?: { reason: string; day: number; text: string } | null;
  ledger?: { day: number } | null;
  colonists?: { id: number; name: string; present: boolean }[];
  outcome?: string;
  pendingBeat?: {
    beatId: number;
    unprompted?: boolean;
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

/** Starts a game over HTTP and polls `/setup` until cast generation finalizes it. */
async function createReadyGame(
  input: { playerName: string; backstory: string } = { playerName: 'Riley', backstory: '' },
): Promise<{ status: number; body: ApiBody }> {
  const created = await postJson('/api/games', input);
  if (created.status !== 200) return created;
  for (let i = 0; i < 200; i++) {
    const setup = await getJson(`/api/games/${created.body.id as number}/setup`);
    if (setup.body.status === 'active') return created;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('createReadyGame: timed out waiting for cast generation');
}

async function putJson(path: string, body: unknown): Promise<{ status: number; body: ApiBody }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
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

    const created = await createReadyGame({ playerName: 'Riley', backstory: 'A drifter.' });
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

  it('regression: creating a second game (same generated-cast colonist ids) succeeds', async () => {
    // This is exactly the flow that surfaced the colonists.id UNIQUE-constraint bug: click "New
    // Game" a second time from the games list, in the same database.
    const first = await createReadyGame({ playerName: 'Riley', backstory: '' });
    expect(first.status).toBe(200);

    const second = await createReadyGame({ playerName: 'Sam', backstory: '' });
    expect(second.status).toBe(200);
    expect(second.body.id).not.toBe(first.body.id);

    const listed = await getJson('/api/games');
    expect(listed.body.games).toHaveLength(2);

    const secondFetched = await getJson(`/api/games/${second.body.id as number}`);
    expect(secondFetched.status).toBe(200);
    expect(secondFetched.body.colonists).toHaveLength(25);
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
    const created = await createReadyGame({ playerName: 'Riley', backstory: '' });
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
      // (A tavern-decision beat has no colonist participant, so it names no one.)
      const pendingRow = getBeat(db, polled.body.pendingBeat!.beatId)!;
      if (pendingRow.participants.length > 0) {
        expect(polled.body.pendingBeat?.colonistName).toBeTruthy();
      }

      const responded = await postJson(`/api/games/${gameId}/respond`, {
        text: 'I nod and say nothing.',
      });
      expect(responded.status).toBe(200);
      await waitForBeatStatus(gameId, (status) => status === null);
    }
    // Windows do not block `advance`, so a colonist↔colonist beat alone leaves no 409 to see.
    expect(sawBeatPending || listBeatsForGame(gameId) > 0).toBe(true);
    await settleLastTickBeat(gameId);

    const overResult = await postJson(`/api/games/${gameId}/advance`);
    expect(overResult.status).toBe(409);
    expect(overResult.body.error).toBe('evening_over');

    const fetched = await getJson(`/api/games/${gameId}`);
    const resolvedLine = fetched.body.journal!.find((l) => l.type === 'beat_resolved');
    expect(resolvedLine).toBeDefined();
  }, 10000);

  it('exposes an explicit retry route when opening narration fails', async () => {
    failNarration = true;
    const created = await createReadyGame({ playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;

    for (let ticksRun = 0; ticksRun < 8; ticksRun++) {
      const result = await postJson(`/api/games/${gameId}/advance`);
      if (result.body.pendingBeat) break;
    }
    await waitForBeatStatus(gameId, (status) => status === 'opening_failed');

    failNarration = false;
    const retried = await postJson(`/api/games/${gameId}/retry-beat`);
    expect(retried.status).toBe(200);
    // A scheduled window beat reopens as `window_open`; a decision beat as `awaiting_input`.
    await waitForBeatStatus(
      gameId,
      (status) => status === 'awaiting_input' || status === 'window_open',
    );
  });

  it('closes and opens the day, and the summary appears on the closed game', async () => {
    const created = await createReadyGame({ playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;

    for (let ticksRun = 0; ticksRun < 8;) {
      const result = await postJson(`/api/games/${gameId}/advance`);
      if (result.status === 200) {
        ticksRun++;
        continue;
      }
      await passLiveBeat(gameId);
    }
    await settleLastTickBeat(gameId);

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
    const created = await createReadyGame({ playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;

    for (let ticksRun = 0; ticksRun < 8;) {
      const result = await postJson(`/api/games/${gameId}/advance`);
      if (result.status === 200) {
        ticksRun++;
        continue;
      }
      await passLiveBeat(gameId);
    }
    await settleLastTickBeat(gameId);

    failSummary = true;
    const failedClose = await postJson(`/api/games/${gameId}/close-day`);
    expect(failedClose.status).toBe(503);
    const preserved = await getJson(`/api/games/${gameId}`);
    expect(preserved.body.game?.phase).toBe('closed');
    expect(preserved.body.summary).toBeNull();
    expect(
      (await putJson(`/api/games/${gameId}/management`, { items: managementItems() })).body.error,
    ).toBe('daily summary is still awaiting AI');

    failSummary = false;
    const retriedClose = await postJson(`/api/games/${gameId}/close-day`);
    expect(retriedClose.status).toBe(200);
    expect((await getJson(`/api/games/${gameId}`)).body.summary).toBeTruthy();
  }, 10000);

  it('validates, persists, and idempotently applies complete management plans', async () => {
    const created = await createReadyGame({ playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;

    const wrongPhase = await putJson(`/api/games/${gameId}/management`, {
      items: managementItems(),
    });
    expect(wrongPhase.status).toBe(409);
    expect(wrongPhase.body.error).toBe('day is not closed');

    await finishEveningOverHttp(gameId);
    expect((await postJson(`/api/games/${gameId}/close-day`)).status).toBe(200);

    const invalidBodies = [
      { items: managementItems().slice(0, 2) },
      { items: managementItems({ lager: { itemKey: 'swill' } }) },
      { items: managementItems({ lager: { itemKey: 'water' } }) },
      { items: managementItems({ swill: { price: 0 } }) },
      { items: managementItems({ swill: { price: 100 } }) },
      { items: managementItems({ swill: { restockQuantity: -1 } }) },
      { items: managementItems({ swill: { restockQuantity: 100 } }) },
      { items: managementItems(), unexpected: true },
    ];
    for (const body of invalidBodies) {
      const result = await putJson(`/api/games/${gameId}/management`, body);
      expect(result.status).toBe(400);
      expect(result.body.error).toBe('invalid management plan');
    }

    const [first, simultaneousRepeat] = await Promise.all([
      putJson(`/api/games/${gameId}/management`, { items: managementItems() }),
      putJson(`/api/games/${gameId}/management`, { items: managementItems() }),
    ]);
    expect(first).toEqual({ status: 200, body: { ok: true } });
    expect(simultaneousRepeat).toEqual({ status: 200, body: { ok: true } });
    expect(
      loadGame(db, gameId)?.menu.map((item) => [item.key, item.price, item.pendingRestock]),
    ).toEqual([
      ['swill', 5, 4],
      ['lager', 7, 2],
      ['imported_spirit', 12, 1],
    ]);
    expect(listJournal(db, gameId).filter((row) => row.type === 'menu_prices_set')).toHaveLength(1);
    expect(listJournal(db, gameId).filter((row) => row.type === 'restock_order_set')).toHaveLength(
      1,
    );

    const beforeOpen = loadGame(db, gameId)!;
    const opens = await Promise.all([
      postJson(`/api/games/${gameId}/open-day`),
      postJson(`/api/games/${gameId}/open-day`),
    ]);
    expect(opens.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(loadGame(db, gameId)?.tavern.cash).toBe(beforeOpen.tavern.cash - 20);
    expect(loadGame(db, gameId)?.tavern.restockSpendToday).toBe(20);
    expect(listJournal(db, gameId).filter((row) => row.type === 'restock_arrived')).toHaveLength(1);
  }, 10000);

  it('rejects management and opening for a finished closed game', async () => {
    const created = await createReadyGame({ playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;
    await finishEveningOverHttp(gameId);
    await postJson(`/api/games/${gameId}/close-day`);
    db.prepare("UPDATE games SET status = 'finished' WHERE id = ?").run(gameId);

    const managed = await putJson(`/api/games/${gameId}/management`, {
      items: managementItems(),
    });
    expect(managed.status).toBe(409);
    expect(managed.body.error).toBe('game is finished');
    const opened = await postJson(`/api/games/${gameId}/open-day`);
    expect(opened.status).toBe(409);
    expect(opened.body.error).toBe('game is finished');
  }, 10000);
});

describe('between-days views', () => {
  it('serves a parseable menu, economy and null ledger during the evening', async () => {
    const created = await createReadyGame({ playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;
    const res = await getJson(`/api/games/${gameId}`);
    const view = getGameResponse.parse(res.body);
    expect(view.ledger).toBeNull();
    expect(view.economy).toEqual({ wageIndex: 1, supplyCostIndex: 1, nextPaydayDay: 7 });
    expect(view.menu.map((m) => m.key)).toEqual(['swill', 'lager', 'imported_spirit']);
    expect(view.menu.map((m) => m.restockUnitCost)).toEqual([2, 3, 6]);
    expect(view.menu.every((m) => m.stockStatus === 'ok')).toBe(true);
    expect(view.journal.some((l) => l.type === 'day_ledger_closed')).toBe(false);
  });

  it('quotes through the supply-cost index and reports stock status at the boundaries', async () => {
    const created = await createReadyGame({ playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;
    db.prepare('UPDATE economy SET supply_cost_index = 1.5 WHERE game_id = ?').run(gameId);
    const stocks: Record<string, number> = { swill: 0, lager: 5, imported_spirit: 6 };
    for (const [key, stock] of Object.entries(stocks)) {
      db.prepare('UPDATE menu_items SET stock = ? WHERE game_id = ? AND item_key = ?').run(
        stock,
        gameId,
        key,
      );
    }
    const view = getGameResponse.parse((await getJson(`/api/games/${gameId}`)).body);
    expect(view.economy.supplyCostIndex).toBe(1.5);
    expect(view.menu.map((m) => [m.key, m.restockUnitCost, m.stockStatus])).toEqual([
      ['swill', 3, 'out'], // round(2 * 1.5)
      ['lager', 5, 'low'], // round(4.5) = 5
      ['imported_spirit', 9, 'ok'],
    ]);
  });

  it('returns the menu with every advance so the status strip tracks sales', async () => {
    const created = await createReadyGame({ playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;
    db.prepare('UPDATE menu_items SET stock = 3 WHERE game_id = ? AND item_key = ?').run(
      gameId,
      'swill',
    );
    const advanced = advanceResponse.parse((await postJson(`/api/games/${gameId}/advance`)).body);
    const swill = advanced.menu.find((m) => m.key === 'swill')!;
    expect(swill.stockStatus).toBe(swill.stock === 0 ? 'out' : 'low');
    expect(swill.stock).toBeLessThanOrEqual(3);
  });

  it('serves a reconciled ledger when closed, and a saved plan survives a re-GET', async () => {
    const created = await createReadyGame({ playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;
    await finishEveningOverHttp(gameId);
    expect((await postJson(`/api/games/${gameId}/close-day`)).status).toBe(200);

    const closed = getGameResponse.parse((await getJson(`/api/games/${gameId}`)).body);
    const ledger = closed.ledger!;
    expect(ledger.day).toBe(1);
    expect(ledger.upkeep).toBe(GENERATED_CAST_DAILY_UPKEEP);
    expect(ledger.grossMargin).toBe(ledger.salesRevenue - ledger.costOfGoods);
    expect(ledger.cashMovement).toBe(ledger.closingCash - ledger.openingCash);
    expect(ledger.closingCash).toBe(
      ledger.openingCash +
        ledger.salesRevenue +
        ledger.otherIncome -
        ledger.restockSpend -
        ledger.upkeep -
        ledger.otherExpense,
    );
    expect(closed.game.tavernCash).toBe(ledger.closingCash);
    expect(closed.journal.some((l) => l.type === 'day_ledger_closed')).toBe(false);

    const saved = await putJson(`/api/games/${gameId}/management`, { items: managementItems() });
    expect(saved.status).toBe(200);
    const again = getGameResponse.parse((await getJson(`/api/games/${gameId}`)).body);
    expect(again.menu.map((m) => [m.key, m.price, m.pendingRestock])).toEqual([
      ['swill', 5, 4],
      ['lager', 7, 2],
      ['imported_spirit', 12, 1],
    ]);

    expect((await postJson(`/api/games/${gameId}/open-day`)).status).toBe(200);
    const opened = getGameResponse.parse((await getJson(`/api/games/${gameId}`)).body);
    expect(opened.ledger).toBeNull();
  }, 10000);
});

interface ManagementLine {
  itemKey: string;
  price: number;
  restockQuantity: number;
}

function managementItems(
  overrides: Partial<Record<'swill' | 'lager' | 'imported_spirit', Partial<ManagementLine>>> = {},
): ManagementLine[] {
  return [
    { itemKey: 'swill', price: 5, restockQuantity: 4, ...overrides.swill },
    { itemKey: 'lager', price: 7, restockQuantity: 2, ...overrides.lager },
    {
      itemKey: 'imported_spirit',
      price: 12,
      restockQuantity: 1,
      ...overrides.imported_spirit,
    },
  ];
}

async function finishEveningOverHttp(gameId: number): Promise<void> {
  for (let ticksRun = 0; ticksRun < 8;) {
    const result = await postJson(`/api/games/${gameId}/advance`);
    if (result.status === 200) {
      ticksRun++;
      continue;
    }
    await passLiveBeat(gameId);
  }
  await settleLastTickBeat(gameId);
}

/** The scheduler can fire at the last tick; the keeper answers it so the day can close. */
async function settleLastTickBeat(gameId: number): Promise<void> {
  await passLiveBeat(gameId);
}

/**
 * Lets whatever beat is live pass: a decision beat is passed; a window is let pass and then
 * closes; a closing beat just finishes. Returns once no beat is live (or none was).
 */
function listBeatsForGame(gameId: number): number {
  return (
    db.prepare('SELECT COUNT(*) AS n FROM beats WHERE game_id = ?').get(gameId) as { n: number }
  ).n;
}

async function passLiveBeat(gameId: number): Promise<void> {
  await waitForBeatStatus(
    gameId,
    (status) => status === null || status === 'awaiting_input' || status === 'window_open',
  );
  const beat = await getJson(`/api/games/${gameId}/beat`);
  if (beat.body.pendingBeat) await postJson(`/api/games/${gameId}/pass`);
  await waitForBeatStatus(gameId, (status) => status === null);
}

describe('server routes — insolvency and finished games', () => {
  async function forceClose(gameId: number, cash: number): Promise<void> {
    const snapshot = loadGame(db, gameId)!;
    saveSnapshot(db, {
      ...snapshot,
      tick: TICKS_PER_EVENING,
      tavern: { ...snapshot.tavern, cash },
    });
    expect((await postJson(`/api/games/${gameId}/close-day`)).status).toBe(200);
  }

  it('surfaces the insolvency notice, then the authored ending, and rejects every mutation', async () => {
    const created = await createReadyGame({ playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;

    await forceClose(gameId, -100);
    const first = await getJson(`/api/games/${gameId}`);
    expect(first.body.insolvency).toEqual({ sinceDay: 1, recoveryDaysRemaining: 3 });
    expect(first.body.ending).toBeNull();
    expect(first.body.game?.status).toBe('active');
    expect(first.body.journal?.some((l) => l.type === 'insolvency_started')).toBe(true);

    expect((await postJson(`/api/games/${gameId}/open-day`)).status).toBe(200);
    await forceClose(gameId, -100);
    expect((await getJson(`/api/games/${gameId}`)).body.insolvency).toEqual({
      sinceDay: 1,
      recoveryDaysRemaining: 2,
    });
    expect((await postJson(`/api/games/${gameId}/open-day`)).status).toBe(200);
    await forceClose(gameId, -100);
    expect((await getJson(`/api/games/${gameId}`)).body.insolvency).toEqual({
      sinceDay: 1,
      recoveryDaysRemaining: 1,
    });
    expect((await postJson(`/api/games/${gameId}/open-day`)).status).toBe(200);
    await forceClose(gameId, -100);

    const finished = await getJson(`/api/games/${gameId}`);
    expect(finished.body.game).toMatchObject({
      status: 'finished',
      finishedReason: 'bankruptcy',
      finishedDay: 4,
      phase: 'closed',
    });
    expect(finished.body.insolvency).toBeNull();
    expect(finished.body.ending?.reason).toBe('bankruptcy');
    expect(finished.body.ending?.text).toContain('LICENSE REVOCATION');
    expect(finished.body.summary?.day).toBe(4);
    expect(finished.body.ledger?.day).toBe(4);
    expect(finished.body.journal?.some((l) => l.type === 'bankruptcy_declared')).toBe(true);

    const listed = await getJson('/api/games');
    expect(listed.body.games?.map((g) => g.status)).toEqual(['finished']);

    for (const path of ['advance', 'open-day', 'pass', 'retry-beat']) {
      expect((await postJson(`/api/games/${gameId}/${path}`)).status).toBe(409);
    }
    expect((await postJson(`/api/games/${gameId}/respond`, { text: 'hello' })).status).toBe(409);
    const plan = await putJson(`/api/games/${gameId}/management`, { items: managementItems() });
    expect(plan).toMatchObject({ status: 409, body: { error: 'game is finished' } });

    const after = await getJson(`/api/games/${gameId}`);
    expect(after.body.journal).toEqual(finished.body.journal);
  }, 10000);
});

describe('server routes — unprompted actions', () => {
  it('POST /act validates input, resolves in fiction, and answers 409 outside the evening', async () => {
    const created = await createReadyGame({ playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;

    for (const text of ['', '   ', 'x'.repeat(501)]) {
      expect((await postJson(`/api/games/${gameId}/act`, { text })).status).toBe(400);
    }
    expect((await postJson(`/api/games/${gameId}/act`, {})).status).toBe(400);

    const acted = await postJson(`/api/games/${gameId}/act`, { text: '  I polish a glass.  ' });
    expect(acted.status).toBe(200);
    expect(acted.body.outcome).toBe('resolving');
    expect(acted.body.pendingBeat).toMatchObject({ status: 'resolving', unprompted: true });
    expect(acted.body.journal?.map((l) => l.type)).toEqual(['player_acted']);
    expect(acted.body.journal![0]!.text).toBe('> I polish a glass.');

    await waitForBeatStatus(gameId, (status) => status === null);
    const fetched = await getJson(`/api/games/${gameId}`);
    expect(fetched.body.journal?.some((l) => l.type === 'beat_resolved')).toBe(true);

    // Run the evening out; the scheduled beat, if it fires, is answered so the clock can move.
    for (let i = 0; i < 20; i++) {
      const res = await postJson(`/api/games/${gameId}/advance`);
      if (res.status === 409 && res.body.error === 'beat_pending') {
        await waitForBeatStatus(gameId, (status) => status === 'awaiting_input');
        await postJson(`/api/games/${gameId}/respond`, { text: 'ok' });
        await waitForBeatStatus(gameId, (status) => status === null);
      }
    }
    const late = await postJson(`/api/games/${gameId}/act`, { text: 'too late' });
    expect(late.status).toBe(409);
    expect(late.body.error).toBe('evening_over');
  }, 15000);

  it('answers the 7th action with a fatigue line and no beat; withdraw is refused with nothing to withdraw', async () => {
    const created = await createReadyGame({ playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;
    for (let i = 1; i <= 6; i++) {
      const res = await postJson(`/api/games/${gameId}/act`, { text: `Action ${i}.` });
      expect(res.body.outcome).toBe('resolving');
      await waitForBeatStatus(gameId, (status) => status === null);
    }
    const seventh = await postJson(`/api/games/${gameId}/act`, { text: 'Action 7.' });
    expect(seventh.status).toBe(200);
    expect(seventh.body.outcome).toBe('declined');
    expect(seventh.body.pendingBeat).toBeNull();
    expect(seventh.body.journal).toHaveLength(1);
    expect(seventh.body.journal![0]).toMatchObject({ type: 'unprompted_action_declined' });
    expect(seventh.body.journal![0]!.text.startsWith('> Action 7.\n')).toBe(true);

    expect((await postJson(`/api/games/${gameId}/withdraw`)).status).toBe(409);
  }, 15000);

  it('a generating game answers 409 game_generating on /act and /withdraw', async () => {
    failCast = true;
    const created = await postJson('/api/games', { playerName: 'Riley', backstory: '' });
    const gameId = created.body.id as number;
    for (const route of ['act', 'withdraw']) {
      const res = await postJson(`/api/games/${gameId}/${route}`, { text: 'hi' });
      expect(res.status, route).toBe(409);
      expect(res.body.error, route).toBe('game_generating');
    }
  });
});

describe('server routes — cast generation', () => {
  async function waitForSetup(
    gameId: number,
    predicate: (body: ApiBody) => boolean,
  ): Promise<ApiBody> {
    for (let i = 0; i < 200; i++) {
      const setup = await getJson(`/api/games/${gameId}/setup`);
      if (predicate(setup.body)) return setup.body;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('waitForSetup: timed out');
  }

  it('POST /api/games returns an id immediately; the game generates then becomes active', async () => {
    failCast = true; // hold the game in `generating` deterministically
    const created = await postJson('/api/games', { playerName: 'Riley', backstory: '' });
    expect(created.status).toBe(200);
    const gameId = created.body.id as number;

    const listed = await getJson('/api/games');
    expect(listed.body.games![0]!.status).toBe('generating');

    const generating = await getJson(`/api/games/${gameId}`);
    expect(generating.status).toBe(409);
    expect(generating.body.error).toBe('game_generating');

    // Every game-scoped route answers 409 game_generating rather than 500ing.
    for (const route of ['advance', 'close-day', 'open-day', 'pass', 'respond']) {
      const res = await postJson(`/api/games/${gameId}/${route}`, { text: 'hi' });
      expect(res.status, route).toBe(409);
      expect(res.body.error, route).toBe('game_generating');
    }
    expect((await getJson(`/api/games/${gameId}/beat`)).status).toBe(409);

    const stalled = await waitForSetup(gameId, (b) => b.failed === true);
    expect(stalled).toEqual({
      status: 'generating',
      completedBatches: 0,
      totalBatches: 5,
      failed: true,
    });

    failCast = false;
    const retried = await postJson(`/api/games/${gameId}/setup/retry`);
    expect(retried.status).toBe(200);
    const done = await waitForSetup(gameId, (b) => b.status === 'active');
    expect(done).toEqual({ status: 'active', completedBatches: 5, totalBatches: 5, failed: false });

    const fetched = await getJson(`/api/games/${gameId}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.colonists).toHaveLength(25);
    expect(fetched.body.journal!.some((l) => l.type === 'cast_generated')).toBe(true);
    expect(fetched.body.journal!.some((l) => l.type === 'cast_batch_generated')).toBe(false);
    expect(fetched.body.journal!.some((l) => l.type === 'ai_task_failed')).toBe(false);
  });

  it('retry answers 409 when nothing failed and 404 for an unknown game', async () => {
    const created = await createReadyGame();
    const gameId = created.body.id as number;
    const retry = await postJson(`/api/games/${gameId}/setup/retry`);
    expect(retry.status).toBe(409);
    expect(retry.body.error).toBe('nothing_to_retry');
    expect((await postJson('/api/games/999999/setup/retry')).status).toBe(404);
    expect((await getJson('/api/games/999999/setup')).status).toBe(404);
  });

  it('GET /setup resumes a pending batch that nothing has in flight (after a restart)', async () => {
    // Created straight in the database, as a restarted server would find it: pending, no runner.
    const gameId = createGeneratingGame(db, { playerName: 'Riley', backstory: '' }, { seed: 3 });
    const first = await getJson(`/api/games/${gameId}/setup`);
    expect(first.status).toBe(200);
    expect(first.body.status).toBe('generating');
    const done = await waitForSetup(gameId, (b) => b.status === 'active');
    expect(done.completedBatches).toBe(5);
  });

  it('rejects malformed ids on the setup routes', async () => {
    expect((await getJson('/api/games/abc/setup')).status).toBe(400);
    expect((await postJson('/api/games/abc/setup/retry')).status).toBe(400);
  });
});

describe('server routes — personnel files and the bounded journal', () => {
  const DIARY_SECRET = 'DIARY-SECRET-quartz';
  const MEMORY_SECRET = 'MEMORY-SECRET-basalt';

  it('serves words-only personnel files that never leak cash, numbers, memories, or diaries', async () => {
    const gameId = (await createReadyGame()).body.id as number;
    const snapshot = loadGame(db, gameId)!;
    const target = snapshot.colonists[0]!;
    // Sentinels: a distinctive cash figure, a memory, and a diary entry must never surface.
    saveSnapshot(db, {
      ...snapshot,
      colonists: snapshot.colonists.map((c) =>
        c.id === target.id ? { ...c, cash: 987654, mood: 73 } : c,
      ),
    });
    insertMemory(db, gameId, {
      colonistId: target.id,
      day: 1,
      text: MEMORY_SECRET,
      importance: 5,
      tags: [],
    });
    saveDiary(db, gameId, {
      colonistId: target.id,
      opening: DIARY_SECRET,
      entries: [{ day: 1, text: DIARY_SECRET }],
      compressedThroughDay: 0,
      updatedDay: 1,
    });

    const res = await fetch(`${baseUrl}/api/games/${gameId}/personnel`);
    expect(res.status).toBe(200);
    const raw = await res.text();
    const parsed = personnelResponse.parse(JSON.parse(raw));
    expect(parsed.colonists).toHaveLength(snapshot.colonists.length);

    expect(raw).not.toContain(DIARY_SECRET);
    expect(raw).not.toContain(MEMORY_SECRET);
    expect(raw).not.toContain('987654');
    for (const forbidden of ['cash', 'affinity', 'romance', 'memor', 'diary', '"mood"']) {
      expect(raw.toLowerCase()).not.toContain(forbidden);
    }
    const file = parsed.colonists.find((c) => c.id === target.id)!;
    expect(file).toMatchObject({
      name: target.name,
      job: target.job,
      portraitRef: null,
      relationshipToKeeper: { kind: 'neutral' },
    });
    expect(Object.keys(file).sort()).toEqual(
      [
        'age',
        'backstory',
        'bioFacts',
        'id',
        'job',
        'lastSeenDay',
        'moodWord',
        'name',
        'portraitRef',
        'present',
        'pronouns',
        'relationshipToKeeper',
        'status',
        'traits',
      ].sort(),
    );
    expect(file.moodWord).toBe('in great spirits');
  });

  it('is read-only, available for a finished game, 404 for an unknown game and 400 for a bad id', async () => {
    const gameId = (await createReadyGame()).body.id as number;
    markGameFinished(db, gameId, 'bankruptcy', 1);
    const finished = await getJson(`/api/games/${gameId}/personnel`);
    expect(finished.status).toBe(200);
    expect(finished.body.colonists!.length).toBeGreaterThan(0);
    expect((await getJson('/api/games/9999/personnel')).status).toBe(404);
    expect((await getJson('/api/games/abc/personnel')).status).toBe(400);
    expect((await postJson(`/api/games/${gameId}/personnel`)).status).toBe(404);
  });

  it('reports lastSeenDay from arrivals, today for the present, and null for the never seen', async () => {
    const gameId = (await createReadyGame()).body.id as number;
    const snapshot = loadGame(db, gameId)!;
    const [a, b] = snapshot.colonists;
    saveSnapshot(db, {
      ...snapshot,
      day: 5,
      colonists: snapshot.colonists.map((c) => ({ ...c, present: c.id === b!.id })),
    });
    appendJournal(db, gameId, [
      {
        day: 2,
        tick: 1,
        type: 'colonist_arrived',
        payload: { type: 'colonist_arrived', colonistId: a!.id, name: a!.name },
      },
      {
        day: 4,
        tick: 1,
        type: 'colonist_arrived',
        payload: { type: 'colonist_arrived', colonistId: a!.id, name: a!.name },
      },
    ]);
    const res = await getJson(`/api/games/${gameId}/personnel`);
    const byId = new Map(
      (res.body.colonists as unknown as { id: number; lastSeenDay: number | null }[]).map((c) => [
        c.id,
        c,
      ]),
    );
    expect(byId.get(a!.id)!.lastSeenDay).toBe(4);
    expect(byId.get(b!.id)!.lastSeenDay).toBe(5);
    const never = snapshot.colonists.find((c) => c.id !== a!.id && c.id !== b!.id)!;
    expect(byId.get(never.id)!.lastSeenDay).toBeNull();
  });

  async function thirtyDayGame(): Promise<number> {
    const gameId = (await createReadyGame()).body.id as number;
    const snapshot = loadGame(db, gameId)!;
    saveSnapshot(db, { ...snapshot, day: 30 });
    for (let day = 1; day <= 30; day++) {
      appendJournal(db, gameId, [
        { day, tick: 1, type: 'day_opened', payload: { type: 'day_opened', day } },
        {
          day,
          tick: 2,
          type: 'effect_applied',
          payload: { type: 'effect_applied', effect: { type: 'noop' } },
        },
      ]);
    }
    return gameId;
  }

  it('GET /api/games/:id returns only today and yesterday on a 30-day game, player-facing only', async () => {
    const gameId = await thirtyDayGame();
    const started = performance.now();
    const res = await getJson(`/api/games/${gameId}`);
    // docs/13 performance ceiling: GET /api/games/:id < 200 ms on day 30.
    expect(performance.now() - started).toBeLessThan(200);
    const days = new Set<number>();
    for (const line of res.body.journal as unknown as { day: number; type: string }[]) {
      days.add(line.day);
      expect(line.type).not.toBe('effect_applied');
    }
    expect([...days].sort((x, y) => x - y)).toEqual([29, 30]);
    expect(res.body.journal!.length).toBeLessThan(10);
    expect(getGameResponse.parse(res.body)).toBeTruthy();
  });

  it('GET /journal?day=N returns that day only, in order, and rejects out-of-bounds days', async () => {
    const gameId = await thirtyDayGame();
    const res = await fetch(`${baseUrl}/api/games/${gameId}/journal?day=7`);
    expect(res.status).toBe(200);
    const body = journalDayResponse.parse(await res.json());
    expect(body.day).toBe(7);
    expect(body.journal.length).toBeGreaterThan(0);
    expect(body.journal.every((l) => l.day === 7 && l.type !== 'effect_applied')).toBe(true);
    const ids = body.journal.map((l) => l.id);
    expect(ids).toEqual([...ids].sort((x, y) => x - y));

    expect((await getJson(`/api/games/${gameId}/journal?day=30`)).status).toBe(200);
    for (const bad of ['0', '-1', '31', 'abc', '1.5', '']) {
      expect((await getJson(`/api/games/${gameId}/journal?day=${bad}`)).status).toBe(400);
    }
    expect((await getJson(`/api/games/${gameId}/journal`)).status).toBe(400);
    expect((await getJson('/api/games/9999/journal?day=1')).status).toBe(404);
    expect((await getJson('/api/games/abc/journal?day=1')).status).toBe(400);
  });

  it('findDaySummaryText returns the latest summary for the exact day, or undefined', async () => {
    const gameId = (await createReadyGame()).body.id as number;
    const entry = (day: number, text: string) => ({
      day,
      tick: 8,
      type: 'day_summary',
      payload: { type: 'day_summary', day, text },
    });
    appendJournal(db, gameId, [entry(2, 'first'), entry(3, 'other day'), entry(2, 'second')]);
    expect(findDaySummaryText(db, gameId, 2)).toBe('second');
    expect(findDaySummaryText(db, gameId, 3)).toBe('other day');
    expect(findDaySummaryText(db, gameId, 4)).toBeUndefined();
  });
  it('serves an open window (mode + status), routes /act to an intervention, and retries closing', async () => {
    const gameId = (await createReadyGame()).body.id as number;
    const [a, b] = loadGame(db, gameId)!.colonists.map((c) => c.id);
    const scheduled = findScheduledBeatForDay(db, gameId, 1);
    if (scheduled) expireBeat(db, scheduled.id);

    const windowId = injectBeat(db, gameId, {
      mode: 'window',
      participants: [a!, b!],
      status: 'window_open',
    });
    const polled = await getJson(`/api/games/${gameId}/beat`);
    expect(polled.body.pendingBeat).toMatchObject({
      beatId: windowId,
      status: 'window_open',
      mode: 'window',
    });
    expect(
      ((await getJson(`/api/games/${gameId}`)).body.pendingBeat as { status: string }).status,
    ).toBe('window_open');

    const acted = await postJson(`/api/games/${gameId}/act`, { text: 'I step between them.' });
    expect(acted.status).toBe(200);
    expect(acted.body.outcome).toBe('resolving');
    await waitForBeatStatus(gameId, (status) => status === null);
    expect(getBeat(db, windowId)?.status).toBe('resolved');
    expect(loadGame(db, gameId)!.tavern.unpromptedActionsToday).toBe(0);

    const failedId = injectBeat(db, gameId, {
      mode: 'window',
      participants: [a!, b!],
      status: 'closing_failed',
    });
    expect((await postJson(`/api/games/${gameId}/advance`)).status).toBe(409);
    expect((await postJson(`/api/games/${gameId}/retry-beat`)).status).toBe(200);
    await waitForBeatStatus(gameId, (status) => status === null);
    expect(getBeat(db, failedId)?.status).toBe('resolved');
  });
});

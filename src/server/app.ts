import express, { type Express, type Request, type Response } from 'express';
import type Database from 'better-sqlite3';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AiClient } from '../ai/client.js';
import { UNPROMPTED_SEED_ID } from '../content/beat-seeds.js';
import { moodWord, relationshipWord, renderGlimpse } from '../content/glimpses.js';
import { renderEnding, renderJournalLine } from '../content/templates.js';
import {
  describeInsolvency,
  describeMenu,
  describeNextPayday,
} from '../orchestrator/economyView.js';
import {
  actUnprompted,
  advance,
  closeDay,
  createGeneratingGame,
  getPendingBeat,
  getSetupProgress,
  letItPass,
  listGames,
  openDay,
  resolveBeat,
  retryBeatNarration,
  retryCastGeneration,
  runStartupIntegrityCheck,
  setManagementPlan,
  startCastGeneration,
  withdrawUnprompted,
} from '../orchestrator/orchestrator.js';
import {
  actRequest,
  actResponse,
  advanceResponse,
  beatPollResponse,
  errorResponse,
  getGameResponse,
  journalDayQuery,
  journalDayResponse,
  personnelResponse,
  listGamesResponse,
  managementRequest,
  newGameRequest,
  newGameResponse,
  okResponse,
  respondRequest,
  setupResponse,
  type ActResponse,
  type AdvanceResponse,
  type AiStatusView,
  type BeatPollResponse,
  type ColonistView,
  type DaySummaryView,
  type EndingView,
  type GameView,
  type GetGameResponse,
  type JournalDayResponse,
  type JournalLineView,
  type PersonnelResponse,
  type LedgerView,
  type ListGamesResponse,
  type PendingBeatView,
} from '../shared/api.js';
import { journalPayload, type JournalPayload } from '../shared/journal.js';
import { getLatestOutcome } from '../store/aiLog.js';
import { getDailyLedger } from '../store/dailyLedgerRepo.js';
import type { BeatRow } from '../store/beatRepo.js';
import {
  findDaySummaryText,
  getGameStatus,
  lastArrivalDays,
  listJournalForDay,
  listJournalSince,
  loadGame,
  type GameSnapshot,
} from '../store/gameRepo.js';
import { PLAYER_ID } from '../shared/constants.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const uiDist = join(__dirname, '../ui');

// Journal types that are actually narrative content (docs/09 unresolved: internal audit-trail
// entries like effect_applied/validation_clamped are never surfaced to the player).
// day_ledger_closed is deliberately excluded: the between-days ledger panel owns that data
// (docs/12 §4), so the log would only repeat it as a dense line.
const PLAYER_FACING_JOURNAL_TYPES = new Set<string>([
  'game_created',
  'tick_advanced',
  'colonist_arrived',
  'colonist_departed',
  'colonist_turned_away',
  'drink_ordered',
  'stock_out',
  'menu_prices_set',
  'restock_order_set',
  'restock_arrived',
  'day_completed',
  'beat_opened',
  'player_acted',
  'unprompted_action_declined',
  'unprompted_action_withdrawn',
  'beat_resolved',
  'beat_resolution_failed',
  'day_summary',
  'day_opened',
  'cast_generated',
  'insolvency_started',
  'insolvency_warning',
  'solvency_restored',
  'bankruptcy_declared',
]);

const PLAYER_FACING_TYPE_LIST = [...PLAYER_FACING_JOURNAL_TYPES];

function computeAiStatus(db: Database.Database, gameId: number): AiStatusView {
  const latest = getLatestOutcome(db, gameId);
  if (latest !== undefined && latest !== 'ok') return 'error';
  return 'ok';
}

function toGameView(snapshot: GameSnapshot, aiStatus: AiStatusView): GameView {
  return {
    id: snapshot.id,
    name: snapshot.name,
    playerName: snapshot.player.name,
    day: snapshot.day,
    tick: snapshot.tick,
    phase: snapshot.phase,
    status: snapshot.status,
    finishedReason: snapshot.finishedReason,
    finishedDay: snapshot.finishedDay,
    tavernCash: snapshot.tavern.cash,
    aiStatus,
  };
}

function toColonistViews(snapshot: GameSnapshot): ColonistView[] {
  return snapshot.colonists.map((c) => ({
    id: c.id,
    name: c.name,
    present: c.present,
    glimpse: c.present ? renderGlimpse({ mood: c.mood, intoxication: c.intoxication }) : '',
  }));
}

function toJournalView(
  row: { id: number; day: number; tick: number; payload: unknown },
  seed: number,
): JournalLineView {
  const payload = journalPayload.parse(row.payload);
  return {
    id: row.id,
    day: row.day,
    tick: row.tick,
    type: payload.type,
    text: renderJournalLine(payload, { seed, day: row.day, tick: row.tick }),
  };
}

function toPendingBeatView(
  beat: BeatRow | undefined,
  snapshot: GameSnapshot,
): PendingBeatView | null {
  if (!beat) return null;
  const firstParticipantId = beat.participants[0];
  const colonistName =
    firstParticipantId !== undefined
      ? (snapshot.colonists.find((c) => c.id === firstParticipantId)?.name ?? null)
      : null;
  return {
    beatId: beat.id,
    status: beat.status as PendingBeatView['status'],
    mode: beat.mode,
    prompt: beat.openingNarration,
    colonistName,
    playerInput: beat.playerInput,
    unprompted: beat.seedId === UNPROMPTED_SEED_ID,
  };
}

function findLatestDaySummary(
  db: Database.Database,
  gameId: number,
  snapshot: GameSnapshot,
): DaySummaryView | null {
  if (snapshot.phase !== 'closed') return null;
  const targetDay = snapshot.day - 1;
  const text = findDaySummaryText(db, gameId, targetDay);
  return text === undefined ? null : { day: targetDay, text };
}

function toPersonnelView(db: Database.Database, gameId: number, snapshot: GameSnapshot) {
  const arrivals = lastArrivalDays(db, gameId);
  // Only words leave here: no cash, mood/affinity numbers, memories, or diary text (docs/12).
  return snapshot.colonists.map((c) => {
    const rel = snapshot.relationships.find((r) => r.sourceId === c.id && r.targetId === PLAYER_ID);
    return {
      id: c.id,
      name: c.name,
      age: c.age,
      pronouns: c.pronouns,
      job: c.job,
      traits: c.traits,
      status: c.status,
      present: c.present,
      moodWord: moodWord(c.mood),
      bioFacts: c.bioFacts,
      backstory: c.backstory,
      relationshipToKeeper: {
        kind: rel?.kind ?? ('neutral' as const),
        word: relationshipWord(rel?.kind ?? 'neutral', rel?.affinity ?? 0),
      },
      lastSeenDay: c.present ? snapshot.day : (arrivals.get(c.id) ?? null),
      portraitRef: null,
    };
  });
}

function findClosedLedger(
  db: Database.Database,
  gameId: number,
  snapshot: GameSnapshot,
): LedgerView | null {
  if (snapshot.phase !== 'closed') return null;
  const row = getDailyLedger(db, gameId, snapshot.day - 1);
  if (!row) return null;
  return {
    day: row.day,
    openingCash: row.openingCash,
    salesRevenue: row.salesRevenue,
    drinksSold: row.drinksSold,
    costOfGoods: row.costOfGoods,
    restockSpend: row.restockSpend,
    upkeep: row.upkeep,
    otherIncome: row.otherIncome,
    otherExpense: row.otherExpense,
    closingCash: row.closingCash,
    wageIndex: row.wageIndex,
    supplyCostIndex: row.supplyCostIndex,
    paydayTotal: row.paydayTotal,
    grossMargin: row.salesRevenue - row.costOfGoods,
    cashMovement: row.closingCash - row.openingCash,
  };
}

function toEndingView(snapshot: GameSnapshot): EndingView | null {
  if (snapshot.status !== 'finished') return null;
  if (snapshot.finishedReason === null || snapshot.finishedDay === null) return null;
  return {
    reason: snapshot.finishedReason,
    day: snapshot.finishedDay,
    text: renderEnding(snapshot.finishedReason, snapshot.finishedDay),
  };
}

function parseGameId(req: Request, res: Response): number | null {
  const gameId = Number(req.params['id']);
  if (!Number.isInteger(gameId)) {
    res.status(400).json(errorResponse.parse({ error: 'invalid game id' }));
    return null;
  }
  return gameId;
}

// No game logic here (docs/11): routes translate orchestrator/store results into the shared
// API schemas and validate their own boundary by parsing the response before sending it.
export function createApp(db: Database.Database, aiClient: AiClient): Express {
  const app = express();
  app.use(express.json());

  app.get('/api/games', (_req, res) => {
    const games = listGames(db);
    const response: ListGamesResponse = {
      games: games.map((g) => ({
        id: g.id,
        name: g.name,
        day: g.day,
        phase: g.phase,
        status: g.status,
        playerName: g.playerName,
      })),
    };
    res.json(listGamesResponse.parse(response));
  });

  app.post('/api/games', (req, res) => {
    const parsed = newGameRequest.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(errorResponse.parse({ error: 'invalid new-game request' }));
      return;
    }
    const gameId = createGeneratingGame(db, {
      name: parsed.data.gameName,
      playerName: parsed.data.playerName,
      backstory: parsed.data.backstory,
    });
    startCastGeneration(db, gameId, aiClient); // async; the UI polls GET /setup
    res.json(newGameResponse.parse({ id: gameId }));
  });

  // A generating game has no world rows yet (docs/09 Contract 8): everything except the setup
  // routes answers 409 until finalize flips it to active.
  app.use('/api/games/:id', (req, res, next) => {
    const gameId = Number(req.params['id']);
    if (!Number.isInteger(gameId)) return next();
    if (req.path === '/setup' || req.path === '/setup/retry') return next();
    if (getGameStatus(db, gameId) === 'generating') {
      res.status(409).json(errorResponse.parse({ error: 'game_generating' }));
      return;
    }
    next();
  });

  app.get('/api/games/:id/setup', (req, res) => {
    const gameId = parseGameId(req, res);
    if (gameId === null) return;
    const progress = getSetupProgress(db, gameId, aiClient);
    if (!progress) {
      res.status(404).json(errorResponse.parse({ error: 'game not found' }));
      return;
    }
    res.json(setupResponse.parse(progress));
  });

  app.post('/api/games/:id/setup/retry', (req, res) => {
    const gameId = parseGameId(req, res);
    if (gameId === null) return;
    if (getGameStatus(db, gameId) === undefined) {
      res.status(404).json(errorResponse.parse({ error: 'game not found' }));
      return;
    }
    if (!retryCastGeneration(db, gameId, aiClient)) {
      res.status(409).json(errorResponse.parse({ error: 'nothing_to_retry' }));
      return;
    }
    res.json(okResponse.parse({ ok: true }));
  });

  app.get('/api/games/:id', (req, res) => {
    const gameId = parseGameId(req, res);
    if (gameId === null) return;

    runStartupIntegrityCheck(db, gameId, aiClient); // docs/11: on every game load

    const snapshot = loadGame(db, gameId);
    if (!snapshot) {
      res.status(404).json(errorResponse.parse({ error: 'game not found' }));
      return;
    }

    const response: GetGameResponse = {
      game: toGameView(snapshot, computeAiStatus(db, gameId)),
      colonists: toColonistViews(snapshot),
      // Bounded payload (docs/12): today and yesterday only; "Earlier days" fetches the rest.
      journal: listJournalSince(db, gameId, snapshot.day - 1, PLAYER_FACING_TYPE_LIST).map((row) =>
        toJournalView(row, snapshot.seed),
      ),
      pendingBeat: toPendingBeatView(getPendingBeat(db, gameId), snapshot),
      summary: findLatestDaySummary(db, gameId, snapshot),
      menu: describeMenu(snapshot),
      economy: {
        wageIndex: snapshot.economy.wageIndex,
        supplyCostIndex: snapshot.economy.supplyCostIndex,
        nextPaydayDay: describeNextPayday(snapshot),
      },
      ledger: findClosedLedger(db, gameId, snapshot),
      insolvency: describeInsolvency(snapshot),
      ending: toEndingView(snapshot),
    };
    res.json(getGameResponse.parse(response));
  });

  app.get('/api/games/:id/personnel', (req, res) => {
    const gameId = parseGameId(req, res);
    if (gameId === null) return;
    const snapshot = loadGame(db, gameId);
    if (!snapshot) {
      res.status(404).json(errorResponse.parse({ error: 'game not found' }));
      return;
    }
    const response: PersonnelResponse = { colonists: toPersonnelView(db, gameId, snapshot) };
    res.json(personnelResponse.parse(response));
  });

  app.get('/api/games/:id/journal', (req, res) => {
    const gameId = parseGameId(req, res);
    if (gameId === null) return;
    const query = journalDayQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json(errorResponse.parse({ error: 'invalid day' }));
      return;
    }
    const snapshot = loadGame(db, gameId);
    if (!snapshot) {
      res.status(404).json(errorResponse.parse({ error: 'game not found' }));
      return;
    }
    const { day } = query.data;
    if (day > snapshot.day) {
      res.status(400).json(errorResponse.parse({ error: 'invalid day' }));
      return;
    }
    const response: JournalDayResponse = {
      day,
      journal: listJournalForDay(db, gameId, day, PLAYER_FACING_TYPE_LIST).map((row) =>
        toJournalView(row, snapshot.seed),
      ),
    };
    res.json(journalDayResponse.parse(response));
  });

  app.post('/api/games/:id/advance', (req, res) => {
    const gameId = parseGameId(req, res);
    if (gameId === null) return;

    const result = advance(db, gameId, aiClient);
    if (!result.ok) {
      res.status(409).json(errorResponse.parse({ error: result.reason }));
      return;
    }

    const snapshot = loadGame(db, gameId);
    if (!snapshot) {
      res.status(500).json(errorResponse.parse({ error: 'game not found after advance' }));
      return;
    }

    const response: AdvanceResponse = {
      game: toGameView(snapshot, computeAiStatus(db, gameId)),
      menu: describeMenu(snapshot),
      colonists: toColonistViews(snapshot),
      journal: result.entries
        .filter((entry): entry is typeof entry & { payload: JournalPayload } =>
          PLAYER_FACING_JOURNAL_TYPES.has(entry.payload.type),
        )
        .map((entry) => toJournalView(entry, snapshot.seed)),
      pendingBeat: toPendingBeatView(getPendingBeat(db, gameId), snapshot),
    };
    res.json(advanceResponse.parse(response));
  });

  app.get('/api/games/:id/beat', (req, res) => {
    const gameId = parseGameId(req, res);
    if (gameId === null) return;

    const snapshot = loadGame(db, gameId);
    if (!snapshot) {
      res.status(404).json(errorResponse.parse({ error: 'game not found' }));
      return;
    }

    const response: BeatPollResponse = {
      pendingBeat: toPendingBeatView(getPendingBeat(db, gameId), snapshot),
    };
    res.json(beatPollResponse.parse(response));
  });

  app.post('/api/games/:id/respond', (req, res) => {
    const gameId = parseGameId(req, res);
    if (gameId === null) return;

    const parsed = respondRequest.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(errorResponse.parse({ error: 'invalid response text' }));
      return;
    }

    const result = resolveBeat(db, gameId, parsed.data.text, aiClient);
    if (!result.ok) {
      res.status(409).json(errorResponse.parse({ error: result.reason }));
      return;
    }
    res.json(okResponse.parse({ ok: true }));
  });

  app.post('/api/games/:id/act', (req, res) => {
    const gameId = parseGameId(req, res);
    if (gameId === null) return;

    const parsed = actRequest.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(errorResponse.parse({ error: 'invalid action text' }));
      return;
    }

    const result = actUnprompted(db, gameId, parsed.data.text, aiClient);
    if (!result.ok) {
      res.status(409).json(errorResponse.parse({ error: result.reason }));
      return;
    }
    const snapshot = loadGame(db, gameId);
    if (!snapshot) {
      res.status(500).json(errorResponse.parse({ error: 'game not found after action' }));
      return;
    }
    const response: ActResponse = {
      outcome: result.outcome,
      game: toGameView(snapshot, computeAiStatus(db, gameId)),
      journal: result.entries.map((entry) => toJournalView(entry, snapshot.seed)),
      pendingBeat: toPendingBeatView(getPendingBeat(db, gameId), snapshot),
    };
    res.json(actResponse.parse(response));
  });

  app.post('/api/games/:id/withdraw', (req, res) => {
    const gameId = parseGameId(req, res);
    if (gameId === null) return;

    const result = withdrawUnprompted(db, gameId);
    if (!result.ok) {
      res.status(409).json(errorResponse.parse({ error: result.reason }));
      return;
    }
    res.json(okResponse.parse({ ok: true }));
  });

  app.post('/api/games/:id/retry-beat', (req, res) => {
    const gameId = parseGameId(req, res);
    if (gameId === null) return;

    const result = retryBeatNarration(db, gameId, aiClient);
    if (!result.ok) {
      res.status(409).json(errorResponse.parse({ error: result.reason }));
      return;
    }
    res.json(okResponse.parse({ ok: true }));
  });

  app.post('/api/games/:id/pass', (req, res) => {
    const gameId = parseGameId(req, res);
    if (gameId === null) return;

    const result = letItPass(db, gameId, aiClient);
    if (!result.ok) {
      res.status(409).json(errorResponse.parse({ error: result.reason }));
      return;
    }
    res.json(okResponse.parse({ ok: true }));
  });

  app.post('/api/games/:id/close-day', async (req, res) => {
    const gameId = parseGameId(req, res);
    if (gameId === null) return;

    const result = await closeDay(db, gameId, aiClient);
    if (!result.ok) {
      const status = result.reason === 'ai_unavailable' ? 503 : 409;
      res.status(status).json(errorResponse.parse({ error: result.reason }));
      return;
    }
    res.json(okResponse.parse({ ok: true }));
  });

  app.post('/api/games/:id/open-day', (req, res) => {
    const gameId = parseGameId(req, res);
    if (gameId === null) return;

    const result = openDay(db, gameId);
    if (!result.ok) {
      res.status(409).json(errorResponse.parse({ error: result.reason }));
      return;
    }
    res.json(okResponse.parse({ ok: true }));
  });

  app.put('/api/games/:id/management', (req, res) => {
    const gameId = parseGameId(req, res);
    if (gameId === null) return;

    const parsed = managementRequest.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(errorResponse.parse({ error: 'invalid management plan' }));
      return;
    }

    const result = setManagementPlan(db, gameId, parsed.data.items);
    if (!result.ok) {
      const status = result.reason === 'invalid management plan' ? 400 : 409;
      res.status(status).json(errorResponse.parse({ error: result.reason }));
      return;
    }
    res.json(okResponse.parse({ ok: true }));
  });

  app.use('/api', (_req, res) => {
    res.status(404).json(errorResponse.parse({ error: 'not found' }));
  });

  app.use(express.static(uiDist));
  app.get('*', (_req, res) => {
    res.sendFile(join(uiDist, 'index.html'));
  });

  return app;
}

import express, { type Express } from 'express';
import type Database from 'better-sqlite3';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderJournalLine } from '../content/templates.js';
import { advance, ensureGame } from '../orchestrator/orchestrator.js';
import {
  advanceResponse,
  getGameResponse,
  type AdvanceResponse,
  type ColonistView,
  type GameView,
  type GetGameResponse,
  type JournalLineView,
} from '../shared/api.js';
import { journalPayload } from '../shared/journal.js';
import { listJournal, loadGame, type GameSnapshot } from '../store/gameRepo.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const uiDist = join(__dirname, '../ui');

function gameViewFromSnapshot(snapshot: GameSnapshot): GameView {
  return { id: snapshot.id, name: snapshot.name, day: snapshot.day, tick: snapshot.tick, seed: snapshot.seed };
}

function colonistViewsFromSnapshot(snapshot: GameSnapshot): ColonistView[] {
  return snapshot.colonists.map((c) => ({ id: c.id, name: c.name, present: c.present }));
}

// No game logic here (docs/11): routes translate orchestrator/store results into the shared
// API schemas and validate their own boundary by parsing the response before sending it.
export function createApp(db: Database.Database): Express {
  const app = express();
  app.use(express.json());

  app.get('/api/game', (_req, res) => {
    const gameId = ensureGame(db);
    const snapshot = loadGame(db, gameId);
    if (!snapshot) {
      res.status(500).json({ error: 'game not found after ensureGame' });
      return;
    }

    const journal: JournalLineView[] = listJournal(db, gameId).map((row) => {
      const payload = journalPayload.parse(row.payload);
      return { id: row.id, day: row.day, tick: row.tick, type: row.type, text: renderJournalLine(payload) };
    });

    const response: GetGameResponse = {
      game: gameViewFromSnapshot(snapshot),
      colonists: colonistViewsFromSnapshot(snapshot),
      journal,
    };
    res.json(getGameResponse.parse(response));
  });

  app.post('/api/game/advance', (_req, res) => {
    const gameId = ensureGame(db);
    const result = advance(db, gameId);
    const snapshot = loadGame(db, gameId);
    if (!snapshot) {
      res.status(500).json({ error: 'game not found after advance' });
      return;
    }

    const journal: JournalLineView[] = result.entries.map((entry) => ({
      id: entry.id,
      day: result.state.day,
      tick: result.state.tick,
      type: entry.payload.type,
      text: renderJournalLine(entry.payload),
    }));

    const response: AdvanceResponse = {
      game: gameViewFromSnapshot(snapshot),
      colonists: colonistViewsFromSnapshot(snapshot),
      journal,
    };
    res.json(advanceResponse.parse(response));
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not found' });
  });

  app.use(express.static(uiDist));

  return app;
}

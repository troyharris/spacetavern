import type Database from 'better-sqlite3';
import type { AiClient, AiTaskRequest } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { TICKS_PER_EVENING } from '../content/tuning.js';
import { PROMPT_BUDGET_CHARS } from '../narrator/budget.js';
import { fixtureCastBatchResponse } from '../narrator/castFixture.js';
import { diaryWordCount } from '../narrator/diary.js';
import { UNPROMPTED_ACTIONS_PER_EVENING } from '../sim/tuning.js';
import { listCompressions } from '../store/compressionRepo.js';
import { openDb } from '../store/db.js';
import { getDiaries } from '../store/diaryRepo.js';
import { listJournal, loadGame, saveSnapshot } from '../store/gameRepo.js';
import { insertMemory } from '../store/memoryRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { createGeneratingGame, startCastGeneration } from './castGeneration.js';
import { loadHotMemories } from './beats.js';
import {
  getInFlightCastWork,
  getInFlightCompressionWork,
  getInFlightSummaryWork,
} from './inFlight.js';
import {
  advance,
  closeDay,
  getPendingBeat,
  letItPass,
  openDay,
  resolveBeat,
  setManagementPlan,
} from './orchestrator.js';
import { actUnpromptedAndSettle, settleBeatWork } from './testHelpers.js';

// Phase 3 Step 11 (docs/13, docs/PHASE_3_IMPLEMENTATION_PLAN.md contract 15): a network-free
// 30-day colony run through the REAL orchestrator. The fixture AI below returns schema-valid,
// budget-respecting responses for every task and records what it was asked, so the gates can be
// asserted on prompt sizes, diary sizes, memory decay, bio-fact caps, spotlight, fatigue lines, and
// determinism without a single network call. Test-only (like testHelpers.ts); nothing imports it.

type Db = Database.Database;

/** ~45 five-letter words ≈ 270 chars: the longest diary line the 280-char schema allows. */
const DIARY_LINE_TEXT = Array.from({ length: 45 }, () => 'quiet').join(' ');
/** Under the 900-char `compress_diary` opening limit. */
const COMPRESSED_OPENING = Array.from({ length: 90 }, () => 'folded').join(' ');

export const IMPORTANCE_5_PROBE = 'PROBE-IMPORTANCE-5';
export const IMPORTANCE_1_PROBE = 'PROBE-IMPORTANCE-1';
/** Day on which the decay probes are written (the plan's "from day 2"). */
export const PROBE_DAY = 2;
export const PROBE_COLONIST_ID = 1;

export interface PromptRecord {
  task: string;
  chars: number;
}

export interface ColonyAi {
  ai: AiClient;
  prompts: PromptRecord[];
  /** Every call, so tests can count AI calls across a window. */
  callCount: () => number;
}

/** Ids of the colonists listed in the prompt's "valid witness IDs" room section, in order. */
function roomOccupantIds(user: string): number[] {
  const section = user.split('Room occupants and valid witness IDs:')[1]?.split('\n\n')[0] ?? '';
  return [...section.matchAll(/- id (\d+):/g)].map((m) => Number(m[1]));
}

/** Content-derived, so the same prompt always yields the same text — even across a restart. */
function promptHash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

export function createColonyAi(): ColonyAi {
  const prompts: PromptRecord[] = [];
  const record = (r: AiTaskRequest) => prompts.push({ task: r.task, chars: r.user.length });
  const ai = createFixtureAiClient({
    generate_colonist: (r) => {
      record(r);
      return fixtureCastBatchResponse(r);
    },
    narrate_beat: (r) => {
      record(r);
      return JSON.stringify({ narration: 'Something happens.', effects: [] });
    },
    resolve_player_action: (r) => {
      record(r);
      // Stress the bio-fact cap: three fresh facts per resolution on the first present colonists.
      const effects = roomOccupantIds(r.user)
        .slice(0, 3)
        .map((colonistId) => ({
          type: 'update_bio_fact',
          colonistId,
          op: 'add',
          text: `Remembered detail ${promptHash(r.user)}-${colonistId}.`,
        }));
      return JSON.stringify({ narration: 'The moment passes.', stance: 'played', effects });
    },
    daily_summary: (r) => {
      record(r);
      const roster = r.user.split('Diary colonists (valid colonistId values):')[1] ?? '';
      const ids = [...roster.matchAll(/- id (\d+):/g)].map((m) => Number(m[1]));
      return JSON.stringify({
        narration: 'A day at the Outpost Tavern.',
        effects: [],
        diaryLines: ids.map((colonistId) => ({ colonistId, text: DIARY_LINE_TEXT })),
      });
    },
    compress_diary: (r) => {
      record(r);
      return JSON.stringify({ opening: COMPRESSED_OPENING });
    },
  });
  return { ai, prompts, callCount: () => prompts.length };
}

const PLAN = [
  { itemKey: 'swill', price: 5, restockQuantity: 12 },
  { itemKey: 'lager', price: 7, restockQuantity: 8 },
  { itemKey: 'imported_spirit', price: 12, restockQuantity: 4 },
];

export interface ColonyObservations {
  /** Every prompt exceeding its task budget. Must stay empty. */
  budgetViolations: { task: string; chars: number; budget: number }[];
  /** Largest diary (words) seen at the end of each settled night, by day. */
  maxDiaryWordsByDay: Record<number, number>;
  /** Day on which the first `diary_compressed` entry was journaled (null if none). */
  firstCompressionDay: number | null;
  /** Largest bio-fact list seen on any colonist at any night. */
  maxBioFacts: number;
  /** Importance-5 / importance-1 probe presence in hot context at the start of each day. */
  probe5InHotContextByDay: Record<number, boolean>;
  probe1InHotContextByDay: Record<number, boolean>;
  advanceMs: number[];
  /** Colonists present after each night's off-screen step ran? Seats are capped at 12. */
  maxPresent: number;
  fatigue: {
    seventhAiCalls: number;
    eighthAiCalls: number;
    seventhDeclined: boolean;
    eighthDeclined: boolean;
  } | null;
}

export interface ColonyRun {
  db: Db;
  gameId: number;
  ai: ColonyAi;
  observations: ColonyObservations;
}

export interface ColonyRunOptions {
  seed: number;
  days: number;
  /** Day on which eight unprompted actions are typed in a row (7 and 8 must be declined). */
  fatigueDay?: number;
  /** Optional hook after each fully settled night (summary + compression). */
  afterNight?: (run: ColonyRun, day: number) => void;
}

async function settleNight(db: Db, gameId: number): Promise<void> {
  const summary = getInFlightSummaryWork(db, gameId);
  if (summary) await summary;
  // Compression is started when the summary completes and may chain; wait until idle.
  for (let i = 0; i < 100; i++) {
    const work = getInFlightCompressionWork(db, gameId);
    if (!work) return;
    await work;
  }
  throw new Error('colonyHarness: compression did not settle');
}

/** Creates a generating game and runs cast generation through the fixture AI to `active`. */
export async function createColonyGame(db: Db, seed: number, ai: AiClient): Promise<number> {
  const gameId = createGeneratingGame(db, { playerName: 'Riley', backstory: '' }, { seed });
  const work = startCastGeneration(db, gameId, ai);
  if (work) await work;
  const castWork = getInFlightCastWork(db, gameId);
  if (castWork) await castWork;
  const snap = loadGame(db, gameId);
  if (!snap || snap.status !== 'active') throw new Error('colonyHarness: cast did not finalize');
  return gameId;
}

/** Plays `days` full days through the orchestrator; returns the DB (left open) and observations. */
export async function runColony(options: ColonyRunOptions): Promise<ColonyRun> {
  const db = openDb(':memory:');
  runMigrations(db);
  const colonyAi = createColonyAi();
  const { ai } = colonyAi;
  const gameId = await createColonyGame(db, options.seed, ai);

  const obs: ColonyObservations = {
    budgetViolations: [],
    maxDiaryWordsByDay: {},
    firstCompressionDay: null,
    maxBioFacts: 0,
    probe5InHotContextByDay: {},
    probe1InHotContextByDay: {},
    advanceMs: [],
    maxPresent: 0,
    fatigue: null,
  };
  const run: ColonyRun = { db, gameId, ai: colonyAi, observations: obs };

  for (let day = 1; day <= options.days; day++) {
    const start = loadGame(db, gameId)!;
    if (start.status !== 'active') throw new Error(`colonyHarness: game finished on day ${day}`);
    // Keep the tavern solvent: this run measures the colony, not the economy (gate 15a does that).
    saveSnapshot(db, {
      ...start,
      tavern: { ...start.tavern, cash: Math.max(start.tavern.cash, 2000) },
    });

    if (day === PROBE_DAY) {
      insertMemory(db, gameId, {
        colonistId: PROBE_COLONIST_ID,
        day: PROBE_DAY,
        text: IMPORTANCE_5_PROBE,
        importance: 5,
        tags: [],
      });
      insertMemory(db, gameId, {
        colonistId: PROBE_COLONIST_ID,
        day: PROBE_DAY,
        text: IMPORTANCE_1_PROBE,
        importance: 1,
        tags: [],
      });
    }
    if (day >= PROBE_DAY) {
      const hot = loadHotMemories(db, gameId, [PROBE_COLONIST_ID], day)[PROBE_COLONIST_ID]!;
      obs.probe5InHotContextByDay[day] = hot.some((m) => m.text === IMPORTANCE_5_PROBE);
      obs.probe1InHotContextByDay[day] = hot.some((m) => m.text === IMPORTANCE_1_PROBE);
    }

    const fatigueToday = options.fatigueDay === day;
    let acted = false;
    for (let guard = 0; guard < 200; guard++) {
      const snap = loadGame(db, gameId)!;
      if (snap.tick >= TICKS_PER_EVENING) break;

      if (getPendingBeat(db, gameId)) {
        await settleBeatWork(db, gameId);
        // Alternate between answering and letting it pass so both paths run.
        const out =
          day % 2 === 0
            ? resolveBeat(db, gameId, 'I pour another round and listen.', ai)
            : letItPass(db, gameId, ai);
        if (!out.ok) throw new Error(`colonyHarness: beat response failed: ${out.reason}`);
        await settleBeatWork(db, gameId);
        continue;
      }

      // One unprompted action each evening at tick 1 (before the scheduled beat at ticks 3-6);
      // on the fatigue day, eight in a row.
      if (!acted && snap.tick === 1) {
        acted = true;
        const count = fatigueToday ? UNPROMPTED_ACTIONS_PER_EVENING + 2 : 1;
        for (let n = 1; n <= count; n++) {
          const before = colonyAi.callCount();
          const out = await actUnpromptedAndSettle(db, gameId, `I wipe down the bar (${n}).`, ai);
          if (!out.ok) throw new Error(`colonyHarness: unprompted action failed: ${out.reason}`);
          if (fatigueToday && n > UNPROMPTED_ACTIONS_PER_EVENING) {
            const calls = colonyAi.callCount() - before;
            obs.fatigue = {
              ...(obs.fatigue ?? {
                seventhAiCalls: 0,
                eighthAiCalls: 0,
                seventhDeclined: false,
                eighthDeclined: false,
              }),
              ...(n === UNPROMPTED_ACTIONS_PER_EVENING + 1
                ? { seventhAiCalls: calls, seventhDeclined: out.outcome === 'declined' }
                : { eighthAiCalls: calls, eighthDeclined: out.outcome === 'declined' }),
            };
          }
        }
        continue;
      }

      const t0 = performance.now();
      const result = advance(db, gameId, ai);
      obs.advanceMs.push(performance.now() - t0);
      if (!result.ok) throw new Error(`colonyHarness: advance failed: ${result.reason}`);
      if (result.beatPending) await settleBeatWork(db, gameId);
      obs.maxPresent = Math.max(
        obs.maxPresent,
        result.state.colonists.filter((c) => c.present).length,
      );
    }

    const closed = await closeDay(db, gameId, ai);
    if (!closed.ok) throw new Error(`colonyHarness: closeDay failed: ${closed.reason}`);
    await settleNight(db, gameId);

    // Per-night observations.
    const snap = loadGame(db, gameId)!;
    const diaries = getDiaries(
      db,
      gameId,
      snap.colonists.map((c) => c.id),
    );
    obs.maxDiaryWordsByDay[day] = Math.max(
      0,
      ...Object.values(diaries).map((d) => diaryWordCount(d)),
    );
    obs.maxBioFacts = Math.max(obs.maxBioFacts, ...snap.colonists.map((c) => c.bioFacts.length));
    if (
      obs.firstCompressionDay === null &&
      listCompressions(db, gameId).some((c) => c.status === 'complete')
    ) {
      obs.firstCompressionDay = day;
    }
    options.afterNight?.(run, day);

    if (day < options.days) {
      const plan = setManagementPlan(db, gameId, PLAN);
      if (!plan.ok) throw new Error(`colonyHarness: plan failed: ${plan.reason}`);
      const opened = openDay(db, gameId);
      if (!opened.ok) throw new Error(`colonyHarness: openDay failed: ${opened.reason}`);
    }
  }

  for (const p of colonyAi.prompts) {
    const budget = PROMPT_BUDGET_CHARS[p.task as keyof typeof PROMPT_BUDGET_CHARS];
    if (budget !== undefined && p.chars > budget) {
      obs.budgetViolations.push({ task: p.task, chars: p.chars, budget });
    }
  }
  return run;
}

/** A canonical, comparable form of everything a run committed (ids and payloads, no wall clock). */
export function journalDigest(db: Db, gameId: number) {
  return listJournal(db, gameId).map((r) => ({
    id: r.id,
    day: r.day,
    tick: r.tick,
    type: r.type,
    payload: r.payload,
  }));
}

/**
 * For each colonist, the number of consecutive-day pairs on which they were the featured beat
 * participant (non-unprompted beats only).
 */
export function consecutiveDayFeatures(db: Db, gameId: number): number {
  const rows = db
    .prepare(
      `SELECT b.day AS day, CAST(j.value AS INTEGER) AS colonist_id
         FROM beats b, json_each(b.participants_json) j
        WHERE b.game_id = ? AND b.seed_id != 'unprompted'`,
    )
    .all(gameId) as { day: number; colonist_id: number }[];
  const keys = new Set(rows.map((r) => `${r.colonist_id}:${r.day}`));
  let pairs = 0;
  for (const r of rows) if (keys.has(`${r.colonist_id}:${r.day + 1}`)) pairs++;
  return pairs;
}

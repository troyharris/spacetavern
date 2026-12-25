import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createRng } from '../sim/rng.js';
import { runTick } from '../sim/tick.js';
import { snapshotToSimState } from '../orchestrator/stateMapping.js';
import {
  getDailyLedger,
  insertDailyLedger,
  listDailyLedgers,
  type DailyLedgerRow,
} from './dailyLedgerRepo.js';
import { openDb } from './db.js';
import {
  appendJournal,
  createGame,
  findActiveGame,
  listGames,
  listJournal,
  loadGame,
  markGameFinished,
  saveSnapshot,
  type ColonistInput,
} from './gameRepo.js';
import { CURRENT_SCHEMA_VERSION, runMigrations } from './migrations/index.js';
import { migration001Init } from './migrations/001-init.js';
import { migration002Slice } from './migrations/002-slice.js';
import { migration003ColonistsCompositeKey } from './migrations/003-colonists-composite-key.js';
import { migration004ColonistProfile } from './migrations/004-colonist-profile.js';
import { migration005PendingDaySummaries } from './migrations/005-pending-day-summaries.js';
import { migration006AiLogAttempts } from './migrations/006-ai-log-attempts.js';
import { migration007EconomyFoundation } from './migrations/007-economy-foundation.js';
import { migration008DailyLedgers } from './migrations/008-daily-ledgers.js';
import { migration009FiniteMenu } from './migrations/009-finite-menu.js';
import { migration010GameEndings } from './migrations/010-game-endings.js';
import { migration011ColonistMemoryFoundation } from './migrations/011-colonist-memory-foundation.js';
import { migration012CastGeneration } from './migrations/012-cast-generation.js';
import { migration013DiaryCompressionQueue } from './migrations/013-diary-compression-queue.js';
import { getBeat } from './beatRepo.js';
import { listFollowups } from './followupRepo.js';

const BASE_PLAYER = { name: 'Keeper', backstory: '' };
const BASE_TAVERN = { cash: 200, reputation: 0 };
const BASE_MENU = [{ key: 'swill', name: 'cheap swill', price: 4, stock: null }];

const PHASE_1_MIGRATIONS = [
  migration001Init,
  migration002Slice,
  migration003ColonistsCompositeKey,
  migration004ColonistProfile,
  migration005PendingDaySummaries,
  migration006AiLogAttempts,
];

function migrateThroughPhase1(db: ReturnType<typeof openDb>): void {
  db.exec(`
    CREATE TABLE migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
  for (const migration of PHASE_1_MIGRATIONS) {
    const apply = db.transaction(() => {
      migration.up(db);
      db.prepare('UPDATE games SET schema_version = ?').run(migration.version);
      db.prepare('INSERT INTO migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        '2026-08-08T00:00:00.000Z',
      );
    });
    apply();
  }
}

function migrateThroughEconomyFoundation(db: ReturnType<typeof openDb>): void {
  migrateThroughPhase1(db);
  const apply = db.transaction(() => {
    migration007EconomyFoundation.up(db);
    db.prepare('UPDATE games SET schema_version = ?').run(migration007EconomyFoundation.version);
    db.prepare('INSERT INTO migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      migration007EconomyFoundation.version,
      migration007EconomyFoundation.name,
      '2026-08-08T00:00:00.000Z',
    );
  });
  apply();
}

function migrateThroughDailyLedgers(db: ReturnType<typeof openDb>): void {
  migrateThroughEconomyFoundation(db);
  const apply = db.transaction(() => {
    migration008DailyLedgers.up(db);
    db.prepare('UPDATE games SET schema_version = ?').run(migration008DailyLedgers.version);
    db.prepare('INSERT INTO migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      migration008DailyLedgers.version,
      migration008DailyLedgers.name,
      '2026-08-08T00:00:00.000Z',
    );
  });
  apply();
}

function colonistInput(
  overrides: Partial<ColonistInput> & Pick<ColonistInput, 'id' | 'name' | 'sociability'>,
): ColonistInput {
  return {
    age: 30,
    pronouns: 'they/them',
    job: 'hauler',
    wageRate: 18,
    traits: ['gregarious'],
    mood: 0,
    cash: 20,
    backstory: '',
    bioFacts: [],
    ...overrides,
  };
}

describe('migrations', () => {
  it('applies pending migrations and records versions', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const rows = db.prepare('SELECT version, name FROM migrations ORDER BY version').all() as {
      version: number;
      name: string;
    }[];
    expect(rows).toEqual([
      { version: 1, name: 'init' },
      { version: 2, name: 'slice' },
      { version: 3, name: 'colonists-composite-key' },
      { version: 4, name: 'colonist-profile' },
      { version: 5, name: 'pending-day-summaries' },
      { version: 6, name: 'ai-log-attempts' },
      { version: 7, name: 'economy-foundation' },
      { version: 8, name: 'daily-ledgers' },
      { version: 9, name: 'finite-menu' },
      { version: 10, name: 'game-endings' },
      { version: 11, name: 'colonist-memory-foundation' },
      { version: 12, name: 'cast-generation' },
      { version: 13, name: 'diary-compression-queue' },
      { version: 14, name: 'drama-foundation' },
    ]);
    expect(rows.at(-1)?.version).toBe(CURRENT_SCHEMA_VERSION);
  });

  it('reopening (re-running migrations) is a no-op', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    runMigrations(db);
    const rows = db.prepare('SELECT version FROM migrations').all();
    expect(rows).toHaveLength(CURRENT_SCHEMA_VERSION);
  });

  it('upgrades the checked-in Phase 0 database without losing world history or RNG state', () => {
    const fixturePath = fileURLToPath(new URL('./fixtures/phase0.db', import.meta.url));
    const tempDir = mkdtempSync(join(tmpdir(), 'space-tavern-phase0-'));
    const migratedPath = join(tempDir, 'migrated.db');
    copyFileSync(fixturePath, migratedPath);

    const db = openDb(migratedPath);
    try {
      runMigrations(db);
      const snapshot = loadGame(db, 7);
      expect(snapshot).toBeDefined();
      expect(snapshot?.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
      expect(snapshot?.rngPositions).toEqual({ arrivals: 3, purchases: 2 });
      expect(snapshot?.tavern).toEqual({
        cash: 200,
        reputation: 0,
        revenueToday: 0,
        drinksToday: 0,
        openingCash: 200,
        costOfGoodsToday: 0,
        restockSpendToday: 0,
        otherIncomeToday: 0,
        otherExpenseToday: 0,
        upkeep: 18,
        insolvencySinceDay: null,
        unpromptedActionsToday: 0,
        beatBudgetToday: 3,
      });
      expect(snapshot?.menu).toEqual([
        {
          key: 'swill',
          name: 'cheap swill',
          displayOrder: 0,
          unitCost: 2,
          referencePrice: 4,
          price: 4,
          stock: 24,
          pendingRestock: 0,
        },
        {
          key: 'lager',
          name: 'standard lager',
          displayOrder: 1,
          unitCost: 3,
          referencePrice: 6,
          price: 6,
          stock: 16,
          pendingRestock: 0,
        },
        {
          key: 'imported_spirit',
          name: 'imported spirit',
          displayOrder: 2,
          unitCost: 6,
          referencePrice: 10,
          price: 10,
          stock: 8,
          pendingRestock: 0,
        },
      ]);
      expect(snapshot?.economy).toEqual({
        wageIndex: 1,
        supplyCostIndex: 1,
        activeShoves: [],
        colonyEventHistory: [],
      });
      expect(snapshot?.colonists).toEqual([
        expect.objectContaining({
          id: 1,
          name: 'Okafor',
          age: 38,
          pronouns: 'she/her',
          wageRate: 18,
          portraitRef: null,
        }),
      ]);
      expect(listJournal(db, 7)).toEqual([
        {
          id: 11,
          day: 1,
          tick: 0,
          type: 'game_created',
          payload: { type: 'game_created', seed: 99, name: 'Old Tavern' },
        },
        {
          id: 12,
          day: 1,
          tick: 1,
          type: 'tick_advanced',
          payload: { type: 'tick_advanced', day: 1, tick: 1 },
        },
      ]);

      const ledger = db.prepare('SELECT MAX(version) AS version FROM migrations').get() as {
        version: number;
      };
      expect(ledger.version).toBe(CURRENT_SCHEMA_VERSION);

      const tickResult = runTick(
        snapshotToSimState(snapshot!),
        { type: 'advance' },
        createRng(snapshot!.seed, snapshot!.rngPositions),
      );
      expect(tickResult.state.menu[0]?.stock).toBeLessThanOrEqual(24);
      expect(tickResult.state.tavern.upkeep).toBe(18);
      expect(tickResult.state.economy).toEqual(snapshot?.economy);
    } finally {
      db.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('rolls migration 007 back atomically on failure and applies cleanly afterward', () => {
    const db = openDb(':memory:');
    migrateThroughPhase1(db);
    db.exec('CREATE TABLE economy (collision INTEGER)');

    expect(() => runMigrations(db)).toThrow(/economy already exists/);
    const tavernColumnsAfterFailure = db.prepare('PRAGMA table_info(tavern)').all() as {
      name: string;
    }[];
    expect(tavernColumnsAfterFailure.map((column) => column.name)).not.toContain('opening_cash');
    expect(db.prepare('SELECT version FROM migrations WHERE version = 7').get()).toBeUndefined();

    db.exec('DROP TABLE economy');
    runMigrations(db);
    runMigrations(db);

    const migrationRows = db.prepare('SELECT version FROM migrations WHERE version = 7').all() as {
      version: number;
    }[];
    expect(migrationRows).toEqual([{ version: 7 }]);
  });

  it('rolls migration 008 back atomically on failure and applies cleanly afterward', () => {
    const db = openDb(':memory:');
    migrateThroughEconomyFoundation(db);
    db.exec('CREATE TABLE daily_ledgers (collision INTEGER)');

    expect(() => runMigrations(db)).toThrow(/daily_ledgers already exists/);
    expect(db.prepare('SELECT version FROM migrations WHERE version = 8').get()).toBeUndefined();
    expect(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?")
        .get('daily_ledgers_game_day_desc'),
    ).toBeUndefined();

    db.exec('DROP TABLE daily_ledgers');
    runMigrations(db);
    runMigrations(db);

    expect(db.prepare('SELECT version FROM migrations WHERE version = 8').all()).toEqual([
      { version: 8 },
    ]);
  });

  it('rolls migration 009 back atomically on a conflicting menu row', () => {
    const db = openDb(':memory:');
    migrateThroughDailyLedgers(db);
    db.prepare(
      `INSERT INTO games
         (id, name, created_at, seed, status, day, tick, schema_version, rng_positions_json, phase)
       VALUES (1, 'Conflict', '2026-08-08T00:00:00.000Z', 1, 'active', 1, 0, 8, '{}',
               'evening')`,
    ).run();
    db.prepare(
      `INSERT INTO tavern (game_id, cash, reputation, revenue_today, drinks_today)
       VALUES (1, 210, 0, 10, 2)`,
    ).run();
    db.prepare(
      `INSERT INTO menu_items (game_id, item_key, name, price, stock)
       VALUES (1, 'swill', 'cheap swill', 5, NULL),
              (1, 'lager', 'conflicting lager', 99, 1)`,
    ).run();
    db.prepare('INSERT INTO economy (game_id) VALUES (1)').run();

    expect(() => runMigrations(db)).toThrow(/UNIQUE constraint failed/);
    expect(db.prepare('SELECT version FROM migrations WHERE version = 9').get()).toBeUndefined();
    expect(
      db
        .prepare("SELECT unit_cost, stock FROM menu_items WHERE game_id = 1 AND item_key = 'swill'")
        .get(),
    ).toEqual({ unit_cost: 0, stock: null });
    expect(db.prepare('SELECT upkeep FROM tavern WHERE game_id = 1').get()).toEqual({ upkeep: 0 });

    db.prepare("DELETE FROM menu_items WHERE game_id = 1 AND item_key = 'lager'").run();
    runMigrations(db);
    runMigrations(db);
    expect(db.prepare('SELECT version FROM migrations WHERE version = 9').all()).toEqual([
      { version: 9 },
    ]);
  });

  it('migration 010 keeps already-finished legacy rows readable with a null reason', () => {
    const db = openDb(':memory:');
    migrateThroughPhase1(db);
    db.prepare(
      `INSERT INTO games
         (id, name, created_at, seed, status, day, tick, schema_version, rng_positions_json, phase)
       VALUES (7, 'Legacy Finished', '2026-08-08T00:00:00.000Z', 5, 'finished', 4, 0, 6, '{}',
               'closed'),
              (8, 'Legacy Active', '2026-08-08T00:00:00.000Z', 6, 'active', 2, 0, 6, '{}',
               'evening')`,
    ).run();
    for (const id of [7, 8]) {
      db.prepare("INSERT INTO player (game_id, name, backstory) VALUES (?, 'Riley', '')").run(id);
      db.prepare(
        'INSERT INTO tavern (game_id, cash, reputation, revenue_today, drinks_today) VALUES (?, 50, 0, 0, 0)',
      ).run(id);
      db.prepare(
        "INSERT INTO menu_items (game_id, item_key, name, price, stock) VALUES (?, 'swill', 'cheap swill', 5, NULL)",
      ).run(id);
    }

    runMigrations(db);
    runMigrations(db);

    const finished = loadGame(db, 7);
    expect(finished?.status).toBe('finished');
    expect(finished?.finishedReason).toBeNull();
    expect(finished?.finishedDay).toBeNull();
    const active = loadGame(db, 8);
    expect(active?.status).toBe('active');
    expect(active?.finishedReason).toBeNull();
    expect(listGames(db).map((g) => [g.id, g.status])).toEqual([
      [8, 'active'],
      [7, 'finished'],
    ]);
  });

  it('markGameFinished records reason and day once, and only for active games', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createGame(db, {
      name: 'G',
      seed: 1,
      colonists: [],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });
    markGameFinished(db, gameId, 'bankruptcy', 9);
    const snapshot = loadGame(db, gameId);
    expect(snapshot?.status).toBe('finished');
    expect(snapshot?.finishedReason).toBe('bankruptcy');
    expect(snapshot?.finishedDay).toBe(9);
    expect(() => markGameFinished(db, gameId, 'bankruptcy', 10)).toThrow(/already finished/);
    expect(loadGame(db, gameId)?.finishedDay).toBe(9);
  });

  it('migrates and round-trips a schema-6 null-stock game without touching durable history', () => {
    const db = openDb(':memory:');
    migrateThroughPhase1(db);

    db.prepare(
      `INSERT INTO games
         (id, name, created_at, seed, status, day, tick, schema_version, rng_positions_json, phase)
       VALUES (42, 'Legacy Slice', '2026-08-08T00:00:00.000Z', 99, 'active', 2, 3, 6,
               '{"arrivals":4,"purchases":5,"mood":6,"beats":2}', 'evening')`,
    ).run();
    db.prepare(
      `INSERT INTO colonists
         (id, game_id, name, sociability, presence_json, job, traits_json, mood, cash,
          intoxication, backstory, bio_facts_json, age, pronouns, wage_rate, portrait_ref)
       VALUES (1, 42, 'Okafor', 90, '{"present":true,"departsAfterTick":5}', 'hauler',
               '["gregarious"]', 12, 37, 1, 'Keeps the freight moving.', '["Won at cards"]',
               38, 'she/her', 18, NULL)`,
    ).run();
    db.prepare(
      "INSERT INTO player (game_id, name, backstory) VALUES (42, 'Riley', 'New arrival')",
    ).run();
    db.prepare(
      `INSERT INTO tavern (game_id, cash, reputation, revenue_today, drinks_today)
       VALUES (42, 217, 3, 17, 4)`,
    ).run();
    db.prepare(
      `INSERT INTO menu_items (game_id, item_key, name, price, stock)
       VALUES (42, 'swill', 'cheap swill', 7, NULL)`,
    ).run();
    db.prepare(
      `INSERT INTO relationships (game_id, source_id, target_id, affinity, romance, note)
       VALUES (42, 0, 1, 7, 0, 'A cautious trust')`,
    ).run();
    db.prepare(
      `INSERT INTO journal (id, game_id, day, tick, type, payload_json)
       VALUES (77, 42, 2, 3, 'tick_advanced', '{"type":"tick_advanced","day":2,"tick":3}')`,
    ).run();
    db.prepare(
      `INSERT INTO pending_day_summaries
         (game_id, day, tick, request_json, status, journal_id, created_at, completed_at)
       VALUES (42, 1, 8, '{"daySlice":"legacy"}', 'failed', NULL,
               '2026-08-08T00:00:00.000Z', NULL)`,
    ).run();

    const durableBefore = {
      rng: db.prepare('SELECT rng_positions_json FROM games WHERE id = 42').get(),
      relationships: db
        .prepare(
          'SELECT game_id, source_id, target_id, affinity, romance, note FROM relationships WHERE game_id = 42',
        )
        .all(),
      journal: db.prepare('SELECT * FROM journal WHERE game_id = 42').all(),
      pending: db.prepare('SELECT * FROM pending_day_summaries WHERE game_id = 42').all(),
    };

    runMigrations(db);
    const snapshot = loadGame(db, 42);
    if (!snapshot) throw new Error('expected migrated snapshot');
    expect(snapshot.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(snapshot.status).toBe('active');
    expect(snapshot.finishedReason).toBeNull();
    expect(snapshot.finishedDay).toBeNull();
    expect(snapshot.tavern.upkeep).toBe(18); // Phase 2 tuning activates for migrated games too
    expect(snapshot.rngPositions).toEqual({ arrivals: 4, purchases: 5, mood: 6, beats: 2 });
    expect(snapshot.menu).toEqual([
      {
        key: 'swill',
        name: 'cheap swill',
        displayOrder: 0,
        unitCost: 2,
        referencePrice: 4,
        price: 7,
        stock: 24,
        pendingRestock: 0,
      },
      {
        key: 'lager',
        name: 'standard lager',
        displayOrder: 1,
        unitCost: 3,
        referencePrice: 6,
        price: 6,
        stock: 16,
        pendingRestock: 0,
      },
      {
        key: 'imported_spirit',
        name: 'imported spirit',
        displayOrder: 2,
        unitCost: 6,
        referencePrice: 10,
        price: 10,
        stock: 8,
        pendingRestock: 0,
      },
    ]);
    expect(snapshot.tavern).toEqual({
      cash: 217,
      reputation: 3,
      revenueToday: 17,
      drinksToday: 4,
      openingCash: 200,
      costOfGoodsToday: 0,
      restockSpendToday: 0,
      otherIncomeToday: 0,
      otherExpenseToday: 0,
      upkeep: 18,
      insolvencySinceDay: null,
      unpromptedActionsToday: 0,
      beatBudgetToday: 3,
    });
    expect(snapshot.economy).toEqual({
      wageIndex: 1,
      supplyCostIndex: 1,
      activeShoves: [],
      colonyEventHistory: [],
    });
    expect({
      rng: db.prepare('SELECT rng_positions_json FROM games WHERE id = 42').get(),
      relationships: db
        .prepare(
          'SELECT game_id, source_id, target_id, affinity, romance, note FROM relationships WHERE game_id = 42',
        )
        .all(),
      journal: db.prepare('SELECT * FROM journal WHERE game_id = 42').all(),
      pending: db.prepare('SELECT * FROM pending_day_summaries WHERE game_id = 42').all(),
    }).toEqual(durableBefore);

    snapshot.tavern = {
      ...snapshot.tavern,
      openingCash: 190,
      costOfGoodsToday: 13,
      restockSpendToday: 21,
      otherIncomeToday: 5,
      otherExpenseToday: 2,
      upkeep: 18,
      insolvencySinceDay: 2,
    };
    snapshot.menu[0] = {
      ...snapshot.menu[0]!,
      displayOrder: 0,
      unitCost: 6,
      referencePrice: 10,
      stock: null,
      pendingRestock: 9,
    };
    snapshot.economy = {
      colonyEventHistory: [],
      wageIndex: 0.875,
      supplyCostIndex: 1.125,
      activeShoves: [
        { id: 'shortage-1', index: 'supply_cost', amount: 0.125, startDay: 2, decayDays: 4 },
      ],
    };
    saveSnapshot(db, snapshot);
    expect(loadGame(db, 42)).toEqual(snapshot);
    expect({
      rng: db.prepare('SELECT rng_positions_json FROM games WHERE id = 42').get(),
      relationships: db
        .prepare(
          'SELECT game_id, source_id, target_id, affinity, romance, note FROM relationships WHERE game_id = 42',
        )
        .all(),
      journal: db.prepare('SELECT * FROM journal WHERE game_id = 42').all(),
      pending: db.prepare('SELECT * FROM pending_day_summaries WHERE game_id = 42').all(),
    }).toEqual({
      rng: durableBefore.rng,
      relationships: durableBefore.relationships,
      journal: durableBefore.journal,
      pending: durableBefore.pending,
    });
  });
});

describe('migration 011 colonist-memory-foundation', () => {
  function migrateThroughSchema10(db: ReturnType<typeof openDb>): void {
    const upToTen = [
      ...PHASE_1_MIGRATIONS,
      migration007EconomyFoundation,
      migration008DailyLedgers,
      migration009FiniteMenu,
      migration010GameEndings,
    ];
    db.exec(
      'CREATE TABLE IF NOT EXISTS migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)',
    );
    for (const migration of upToTen) {
      migration.up(db);
      db.prepare('INSERT INTO migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        'test',
      );
    }
  }

  function insertEdge(
    db: ReturnType<typeof openDb>,
    source: number,
    target: number,
    affinity: number,
  ): void {
    db.prepare(
      'INSERT INTO relationships (game_id, source_id, target_id, affinity, romance, note) VALUES (1, ?, ?, ?, 0, NULL)',
    ).run(source, target, affinity);
  }

  function kindOf(db: ReturnType<typeof openDb>, source: number, target: number): string {
    return (
      db
        .prepare(
          'SELECT kind FROM relationships WHERE game_id = 1 AND source_id = ? AND target_id = ?',
        )
        .get(source, target) as { kind: string }
    ).kind;
  }

  it('adds the columns and table with Phase 2-preserving defaults', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const columns = (table: string) =>
      (
        db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; dflt_value: string }[]
      ).reduce((acc, c) => ({ ...acc, [c.name]: c.dflt_value }), {} as Record<string, string>);
    expect(columns('colonists')['status']).toBe("'active'");
    expect(columns('relationships')['kind']).toBe("'neutral'");
    expect(columns('tavern')['unprompted_actions_today']).toBe('0');
    expect(Object.keys(columns('diaries'))).toEqual([
      'game_id',
      'colonist_id',
      'opening',
      'entries_json',
      'compressed_through_day',
      'updated_day',
    ]);
  });

  it('backfills friend/rival kinds with symmetric colonist edges and own-affinity player edges', () => {
    const db = openDb(':memory:');
    migrateThroughSchema10(db);
    db.prepare(
      `INSERT INTO games (id, name, created_at, seed, status, day, tick, phase, schema_version, rng_positions_json)
       VALUES (1, 'Legacy', 'x', 1, 'active', 1, 0, 'evening', 10, '{}')`,
    ).run();
    // mutual friends (both >= 40), one-sided friend, mutual rivals, one-sided rival, boundary 39
    insertEdge(db, 1, 2, 40);
    insertEdge(db, 2, 1, 55);
    insertEdge(db, 1, 3, 70);
    insertEdge(db, 3, 1, 39);
    insertEdge(db, 2, 3, -40);
    insertEdge(db, 3, 2, -90);
    insertEdge(db, 4, 5, -80);
    insertEdge(db, 5, 4, -10);
    // colonist -> player uses its own affinity; player -> colonist edges stay neutral
    insertEdge(db, 1, 0, 41);
    insertEdge(db, 2, 0, -41);
    insertEdge(db, 3, 0, 39);
    insertEdge(db, 0, 1, 99);

    runMigrations(db);

    expect(kindOf(db, 1, 2)).toBe('friends');
    expect(kindOf(db, 2, 1)).toBe('friends');
    expect(kindOf(db, 1, 3)).toBe('neutral');
    expect(kindOf(db, 3, 1)).toBe('neutral');
    expect(kindOf(db, 2, 3)).toBe('rivals');
    expect(kindOf(db, 3, 2)).toBe('rivals');
    expect(kindOf(db, 4, 5)).toBe('neutral');
    expect(kindOf(db, 5, 4)).toBe('neutral');
    expect(kindOf(db, 1, 0)).toBe('friends');
    expect(kindOf(db, 2, 0)).toBe('rivals');
    expect(kindOf(db, 3, 0)).toBe('neutral');
    expect(kindOf(db, 0, 1)).toBe('neutral');
  });

  it('rolls back atomically on failure and applies cleanly afterward', () => {
    const db = openDb(':memory:');
    migrateThroughSchema10(db);
    db.exec('CREATE TABLE diaries (collision INTEGER)');

    expect(() => runMigrations(db)).toThrow(/diaries already exists/);
    expect(db.prepare('SELECT version FROM migrations WHERE version = 11').get()).toBeUndefined();
    const colonistColumns = (
      db.prepare('PRAGMA table_info(colonists)').all() as { name: string }[]
    ).map((c) => c.name);
    expect(colonistColumns).not.toContain('status');

    db.exec('DROP TABLE diaries');
    runMigrations(db);
    runMigrations(db);
    expect(db.prepare('SELECT version FROM migrations WHERE version = 11').all()).toEqual([
      { version: 11 },
    ]);
  });

  it('keeps per-game schema_version and the ledger in agreement', () => {
    const db = openDb(':memory:');
    migrateThroughSchema10(db);
    db.prepare(
      `INSERT INTO games (id, name, created_at, seed, status, day, tick, phase, schema_version, rng_positions_json)
       VALUES (1, 'Legacy', 'x', 1, 'active', 1, 0, 'evening', 10, '{}')`,
    ).run();
    runMigrations(db);
    const game = db.prepare('SELECT schema_version FROM games WHERE id = 1').get() as {
      schema_version: number;
    };
    const ledger = db.prepare('SELECT MAX(version) AS version FROM migrations').get() as {
      version: number;
    };
    expect(game.schema_version).toBe(CURRENT_SCHEMA_VERSION);
    expect(ledger.version).toBe(CURRENT_SCHEMA_VERSION);
  });

  it('round-trips presentTicksToday through presence_json and reads a missing value as []', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createGame(db, {
      name: 'T',
      seed: 1,
      colonists: [colonistInput({ id: 1, name: 'Okafor', sociability: 90 })],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });
    expect(loadGame(db, gameId)?.colonists[0]?.presentTicksToday).toEqual([]);

    // A pre-Phase-3 presence_json carries no presentTicksToday key at all.
    db.prepare(
      `UPDATE colonists SET presence_json = '{"present":true,"departsAfterTick":5}' WHERE game_id = ?`,
    ).run(gameId);
    const legacy = loadGame(db, gameId)!;
    expect(legacy.colonists[0]).toMatchObject({
      present: true,
      departsAfterTick: 5,
      presentTicksToday: [],
    });

    legacy.colonists[0]!.presentTicksToday = [2, 3, 4];
    saveSnapshot(db, legacy);
    expect(loadGame(db, gameId)?.colonists[0]?.presentTicksToday).toEqual([2, 3, 4]);
  });
});

describe('dailyLedgerRepo', () => {
  function createdGame(db: ReturnType<typeof openDb>): number {
    return createGame(db, {
      name: 'Ledger Test',
      seed: 1,
      colonists: [colonistInput({ id: 1, name: 'Okafor', sociability: 90 })],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });
  }

  function ledger(gameId: number, day: number): DailyLedgerRow {
    return {
      gameId,
      day,
      openingCash: 200,
      salesRevenue: 40,
      drinksSold: 10,
      costOfGoods: 12,
      restockSpend: 7,
      upkeep: 18,
      otherIncome: 3,
      otherExpense: 6,
      closingCash: 212,
      wageIndex: 0.875,
      supplyCostIndex: 1.125,
      paydayTotal: 54,
    };
  }

  it('round-trips immutable ledgers in day order', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createdGame(db);
    const day2 = ledger(gameId, 2);
    const day1 = { ...ledger(gameId, 1), closingCash: 219 };

    insertDailyLedger(db, day2);
    insertDailyLedger(db, day1);

    expect(getDailyLedger(db, gameId, 1)).toEqual(day1);
    expect(listDailyLedgers(db, gameId)).toEqual([day1, day2]);
  });

  it('rejects a second ledger for the same game and day', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createdGame(db);
    insertDailyLedger(db, ledger(gameId, 1));

    expect(() => insertDailyLedger(db, ledger(gameId, 1))).toThrow(
      /UNIQUE constraint failed: daily_ledgers.game_id, daily_ledgers.day/,
    );
    expect(listDailyLedgers(db, gameId)).toHaveLength(1);
  });
});

describe('gameRepo', () => {
  it('regression: two games in the same database can reuse the same starter-cast colonist ids', () => {
    // Bug: colonists.id was a bare INTEGER PRIMARY KEY (global across the whole DB), but every
    // new game's hand-authored starter cast reuses ids 1-5 (docs/04) — a second game's insert
    // collided with the first's ("UNIQUE constraint failed: colonists.id"). Migration 3 makes
    // (game_id, id) the composite key, since every query already scopes by game_id.
    const db = openDb(':memory:');
    runMigrations(db);

    const gameA = createGame(db, {
      name: 'Game A',
      seed: 1,
      colonists: [colonistInput({ id: 1, name: 'Okafor', sociability: 90 })],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });
    const gameB = createGame(db, {
      name: 'Game B',
      seed: 2,
      colonists: [colonistInput({ id: 1, name: 'Okafor', sociability: 90 })],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });

    expect(gameA).not.toBe(gameB);
    expect(loadGame(db, gameA)?.colonists[0]?.name).toBe('Okafor');
    expect(loadGame(db, gameB)?.colonists[0]?.name).toBe('Okafor');
  });

  it('round-trips a created game snapshot through loadGame', () => {
    const db = openDb(':memory:');
    runMigrations(db);

    const gameId = createGame(db, {
      name: 'Outpost Tavern',
      seed: 1,
      colonists: [
        colonistInput({ id: 1, name: 'Okafor', sociability: 90, mood: 20, cash: 45 }),
        colonistInput({ id: 2, name: 'Dmitri', sociability: 70, mood: -10, cash: 30 }),
      ],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });

    const snapshot = loadGame(db, gameId);
    expect(snapshot).toEqual({
      id: gameId,
      name: 'Outpost Tavern',
      seed: 1,
      day: 1,
      tick: 0,
      phase: 'evening',
      schemaVersion: CURRENT_SCHEMA_VERSION,
      status: 'active',
      finishedReason: null,
      finishedDay: null,
      rngPositions: {},
      colonists: [
        {
          id: 1,
          name: 'Okafor',
          age: 30,
          pronouns: 'they/them',
          sociability: 90,
          present: false,
          departsAfterTick: null,
          job: 'hauler',
          wageRate: 18,
          portraitRef: null,
          traits: ['gregarious'],
          mood: 20,
          cash: 45,
          intoxication: 0,
          backstory: '',
          bioFacts: [],
          status: 'active',
          presentTicksToday: [],
        },
        {
          id: 2,
          name: 'Dmitri',
          age: 30,
          pronouns: 'they/them',
          sociability: 70,
          present: false,
          departsAfterTick: null,
          job: 'hauler',
          wageRate: 18,
          portraitRef: null,
          traits: ['gregarious'],
          mood: -10,
          cash: 30,
          intoxication: 0,
          backstory: '',
          bioFacts: [],
          status: 'active',
          presentTicksToday: [],
        },
      ],
      relationships: [],
      tavern: {
        cash: 200,
        reputation: 0,
        revenueToday: 0,
        drinksToday: 0,
        openingCash: 0,
        costOfGoodsToday: 0,
        restockSpendToday: 0,
        otherIncomeToday: 0,
        otherExpenseToday: 0,
        upkeep: 0,
        insolvencySinceDay: null,
        unpromptedActionsToday: 0,
        beatBudgetToday: 3,
      },
      menu: [
        {
          key: 'swill',
          name: 'cheap swill',
          displayOrder: 0,
          unitCost: 0,
          referencePrice: 0,
          price: 4,
          stock: null,
          pendingRestock: 0,
        },
      ],
      economy: { wageIndex: 1, supplyCostIndex: 1, activeShoves: [], colonyEventHistory: [] },
      player: { name: 'Keeper', backstory: '' },
    });
  });

  it('saveSnapshot persists day/tick/phase/rngPositions/colonist/tavern/relationship changes', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createGame(db, {
      name: 'Outpost Tavern',
      seed: 1,
      colonists: [colonistInput({ id: 1, name: 'Okafor', sociability: 90 })],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });

    const snapshot = loadGame(db, gameId);
    if (!snapshot) throw new Error('expected snapshot');
    snapshot.day = 1;
    snapshot.tick = 1;
    snapshot.phase = 'evening';
    snapshot.rngPositions = { arrivals: 2 };
    snapshot.colonists[0] = {
      ...snapshot.colonists[0]!,
      present: true,
      departsAfterTick: 3,
      mood: 15,
      cash: 41,
      intoxication: 1,
      bioFacts: ['A new fact'],
      presentTicksToday: [1, 3],
    };
    snapshot.tavern = {
      beatBudgetToday: 4,
      cash: 204,
      reputation: 1,
      revenueToday: 4,
      drinksToday: 1,
      openingCash: 199,
      costOfGoodsToday: 2,
      restockSpendToday: 7,
      otherIncomeToday: 3,
      otherExpenseToday: 1,
      upkeep: 18,
      insolvencySinceDay: 1,
      unpromptedActionsToday: 4,
    };
    snapshot.menu[0] = {
      ...snapshot.menu[0]!,
      displayOrder: 1,
      unitCost: 3,
      referencePrice: 6,
      price: 7,
      pendingRestock: 5,
    };
    snapshot.economy = {
      colonyEventHistory: [
        { day: 4, eventId: 'supply-ship-delayed' },
        { day: 9, eventId: 'new-contract' },
      ],
      wageIndex: 0.9,
      supplyCostIndex: 1.2,
      activeShoves: [{ id: 'test-shove', index: 'wage', amount: -0.1, startDay: 1, decayDays: 3 }],
    };
    snapshot.relationships = [
      {
        kindSinceDay: 0,
        sourceId: 0,
        targetId: 1,
        affinity: 5,
        romance: 0,
        note: null,
        kind: 'neutral',
      },
      {
        kindSinceDay: 6,
        sourceId: 1,
        targetId: 0,
        affinity: 45,
        romance: 0,
        note: null,
        kind: 'friends',
      },
      {
        kindSinceDay: 0,
        sourceId: 1,
        targetId: 2,
        affinity: -50,
        romance: 0,
        note: null,
        kind: 'rivals',
      },
    ];
    saveSnapshot(db, snapshot);

    const reloaded = loadGame(db, gameId);
    expect(reloaded).toEqual(snapshot);
  });

  it('appendJournal + listJournal round-trip entries in order', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createGame(db, {
      name: 'Outpost Tavern',
      seed: 1,
      colonists: [],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });

    appendJournal(db, gameId, [
      { day: 1, tick: 1, type: 'tick_advanced', payload: { day: 1, tick: 1 } },
      { day: 1, tick: 1, type: 'colonist_arrived', payload: { colonistId: 1, name: 'Okafor' } },
    ]);

    const journal = listJournal(db, gameId);
    expect(journal).toEqual([
      { id: 1, day: 1, tick: 1, type: 'tick_advanced', payload: { day: 1, tick: 1 } },
      {
        id: 2,
        day: 1,
        tick: 1,
        type: 'colonist_arrived',
        payload: { colonistId: 1, name: 'Okafor' },
      },
    ]);
  });

  it('findActiveGame returns the active game id', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    expect(findActiveGame(db)).toBeUndefined();

    const gameId = createGame(db, {
      name: 'Outpost Tavern',
      seed: 1,
      colonists: [],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });
    expect(findActiveGame(db)).toBe(gameId);
  });
});

describe('migration 012 cast-generation', () => {
  it('creates cast_generation_batches, leaves legacy games alone, and constrains status', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createGame(db, {
      name: 'Legacy',
      seed: 1,
      colonists: [],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });
    expect(db.prepare('SELECT COUNT(*) AS n FROM cast_generation_batches').get()).toEqual({ n: 0 });
    expect(findActiveGame(db)).toBe(gameId);

    const insert = (status: string) =>
      db
        .prepare(
          `INSERT INTO cast_generation_batches (game_id, batch, status, archetypes_json, created_at)
           VALUES (?, ?, ?, '[]', 'x')`,
        )
        .run(gameId, Math.floor(Math.random() * 1e9), status);
    expect(() => insert('pending')).not.toThrow();
    expect(() => insert('failed')).not.toThrow();
    expect(() => insert('bogus')).toThrow(/CHECK/);
    // games.status accepts 'generating' (no CHECK constraint on that column).
    expect(() =>
      db.prepare("UPDATE games SET status = 'generating' WHERE id = ?").run(gameId),
    ).not.toThrow();
  });

  it('is idempotent across repeated runMigrations calls', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    runMigrations(db);
    expect(db.prepare('SELECT COUNT(*) AS n FROM migrations WHERE version = 12').get()).toEqual({
      n: 1,
    });
  });
});

describe('migration 013 diary compression queue', () => {
  it('creates the queue with the contract key, status constraint, and no rows for legacy games', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const columns = (
      db.prepare('PRAGMA table_info(pending_diary_compressions)').all() as { name: string }[]
    ).map((c) => c.name);
    expect(columns).toEqual([
      'game_id',
      'colonist_id',
      'requested_day',
      'through_day',
      'request_json',
      'status',
      'created_at',
      'completed_at',
    ]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM pending_diary_compressions').get()).toEqual({
      n: 0,
    });
    db.prepare(
      `INSERT INTO games (id, name, created_at, seed, status, day, tick, phase, schema_version, rng_positions_json)
       VALUES (1, 'G', 'x', 1, 'active', 1, 0, 'evening', 13, '{}')`,
    ).run();
    const insert = (status: string, requestedDay = 1) =>
      db
        .prepare(
          `INSERT INTO pending_diary_compressions
             (game_id, colonist_id, requested_day, through_day, request_json, status, created_at)
           VALUES (1, 2, ?, 3, '{}', ?, 'x')`,
        )
        .run(requestedDay, status);
    insert('pending');
    expect(() => insert('pending')).toThrow(/UNIQUE|PRIMARY/); // one row per (game, colonist, day)
    expect(() => insert('bogus', 2)).toThrow(/CHECK/);
  });

  it('upgrades a schema-12 database without touching existing rows', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    db.exec('DROP TABLE pending_diary_compressions; DELETE FROM migrations WHERE version = 13;');
    runMigrations(db);
    runMigrations(db);
    expect(db.prepare('SELECT version FROM migrations WHERE version = 13').all()).toEqual([
      { version: 13 },
    ]);
  });
});

describe('migration 014 drama-foundation', () => {
  function migrateThroughSchema13(db: ReturnType<typeof openDb>): void {
    db.exec(
      'CREATE TABLE IF NOT EXISTS migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)',
    );
    for (const migration of [
      ...PHASE_1_MIGRATIONS,
      migration007EconomyFoundation,
      migration008DailyLedgers,
      migration009FiniteMenu,
      migration010GameEndings,
      migration011ColonistMemoryFoundation,
      migration012CastGeneration,
      migration013DiaryCompressionQueue,
    ]) {
      migration.up(db);
      db.prepare('INSERT INTO migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        'test',
      );
    }
  }

  function columns(db: ReturnType<typeof openDb>, table: string): Record<string, string | null> {
    return (
      db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; dflt_value: string }[]
    ).reduce((acc, c) => ({ ...acc, [c.name]: c.dflt_value }), {} as Record<string, string | null>);
  }

  function seedSchema13Game(db: ReturnType<typeof openDb>): void {
    db.prepare(
      `INSERT INTO games (id, name, created_at, seed, status, day, tick, phase, schema_version, rng_positions_json)
       VALUES (1, 'Legacy', 'x', 1, 'active', 9, 3, 'evening', 13, '{"scheduler":4}')`,
    ).run();
    db.prepare(
      `INSERT INTO colonists (id, game_id, name, age, pronouns, sociability, presence_json, job, wage_rate,
                              traits_json, mood, cash, intoxication, backstory, bio_facts_json)
       VALUES (1, 1, 'Okafor', 30, 'they/them', 50, '{"present":false,"departsAfterTick":null}',
               'hauler', 18, '[]', 0, 40, 0, '', '[]')`,
    ).run();
    db.prepare(
      `INSERT INTO tavern (game_id, cash, reputation, revenue_today, drinks_today) VALUES (1, 200, 0, 0, 0)`,
    ).run();
    db.prepare(
      `INSERT INTO economy (game_id, wage_index, supply_cost_index, active_shoves_json)
       VALUES (1, 1, 1, '[]')`,
    ).run();
    db.prepare(`INSERT INTO player (game_id, name, backstory) VALUES (1, 'Keeper', '')`).run();
    db.prepare(
      `INSERT INTO relationships (game_id, source_id, target_id, affinity, romance, note, kind)
       VALUES (1, 1, 0, 45, 5, NULL, 'friends')`,
    ).run();
    db.prepare(
      `INSERT INTO beats (game_id, day, tick, seed_id, participants_json, status)
       VALUES (1, 9, 4, 'price-complaint', '[1]', 'awaiting_input')`,
    ).run();
    const insertFollowup = db.prepare(
      `INSERT INTO followups (game_id, hint, participants_json, earliest_day, expires_day, status)
       VALUES (1, ?, '[1]', ?, ?, ?)`,
    );
    insertFollowup.run('no expiry', 5, null, 'live');
    insertFollowup.run('has expiry', 6, 20, 'live');
    insertFollowup.run('already consumed', 3, null, 'consumed');
  }

  it('adds the contract columns with Phase 3-preserving defaults and the follow-up index', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    expect(columns(db, 'beats')).toMatchObject({
      mode: "'decision'",
      class: null,
      followup_id: null,
    });
    expect(columns(db, 'followups')).toMatchObject({
      created_day: '0',
      source_beat_id: null,
      consumed_beat_id: null,
    });
    expect(columns(db, 'relationships')['kind_since_day']).toBe('0');
    expect(columns(db, 'tavern')['beat_budget_today']).toBe('3');
    expect(columns(db, 'economy')['colony_event_history_json']).toBe("'[]'");
    const indexed = (
      db.prepare('PRAGMA index_info(idx_followups_game_status)').all() as { name: string }[]
    ).map((c) => c.name);
    expect(indexed).toEqual(['game_id', 'status']);
  });

  it('upgrades a schema-13 game: backfills expires_day, defaults the rest, keeps every row', () => {
    const db = openDb(':memory:');
    migrateThroughSchema13(db);
    seedSchema13Game(db);
    const before = {
      journal: db.prepare('SELECT * FROM journal').all(),
      rng: db.prepare('SELECT rng_positions_json FROM games').all(),
    };

    runMigrations(db);
    runMigrations(db); // idempotent

    expect(db.prepare('SELECT version FROM migrations WHERE version = 14').all()).toEqual([
      { version: 14 },
    ]);
    expect(db.prepare('SELECT schema_version FROM games WHERE id = 1').get()).toEqual({
      schema_version: CURRENT_SCHEMA_VERSION,
    });
    expect((db.prepare('SELECT MAX(version) AS v FROM migrations').get() as { v: number }).v).toBe(
      CURRENT_SCHEMA_VERSION,
    );
    expect({
      journal: db.prepare('SELECT * FROM journal').all(),
      rng: db.prepare('SELECT rng_positions_json FROM games').all(),
    }).toEqual(before);

    // `expires_day = earliest_day + 7` only where it was null (even for non-live rows).
    const followups = listFollowups(db, 1);
    expect(followups.map((f) => [f.hint, f.status, f.expiresDay, f.createdDay])).toEqual([
      ['no expiry', 'live', 12, 0],
      ['has expiry', 'live', 20, 0],
      ['already consumed', 'consumed', 10, 0],
    ]);
    expect(followups.every((f) => f.sourceBeatId === null && f.consumedBeatId === null)).toBe(true);

    const beat = getBeat(db, 1)!;
    expect([beat.mode, beat.class, beat.followupId, beat.status]).toEqual([
      'decision',
      null,
      null,
      'awaiting_input',
    ]);

    const snapshot = loadGame(db, 1)!;
    expect(snapshot.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(snapshot.tavern.beatBudgetToday).toBe(3);
    expect(snapshot.economy.colonyEventHistory).toEqual([]);
    expect(snapshot.relationships).toEqual([
      {
        sourceId: 1,
        targetId: 0,
        affinity: 45,
        romance: 5,
        note: null,
        kind: 'friends',
        kindSinceDay: 0,
      },
    ]);
  });

  it('round-trips beat and follow-up fields written under the new columns', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    seedSchema13Game(db);
    db.prepare(
      `UPDATE beats SET mode = 'window', class = 'colonist_colonist', followup_id = 2 WHERE id = 1`,
    ).run();
    db.prepare(
      `UPDATE followups SET created_day = 8, source_beat_id = 1, consumed_beat_id = 1 WHERE id = 2`,
    ).run();
    const beat = getBeat(db, 1)!;
    expect([beat.mode, beat.class, beat.followupId]).toEqual(['window', 'colonist_colonist', 2]);
    const followup = listFollowups(db, 1).find((f) => f.id === 2)!;
    expect([followup.createdDay, followup.sourceBeatId, followup.consumedBeatId]).toEqual([
      8, 1, 1,
    ]);
  });

  it('rolls back atomically on failure and applies cleanly afterward', () => {
    const db = openDb(':memory:');
    migrateThroughSchema13(db);
    seedSchema13Game(db);
    db.exec('CREATE INDEX idx_followups_game_status ON followups (hint)'); // collides with 014

    expect(() => runMigrations(db)).toThrow(/idx_followups_game_status already exists/);
    expect(db.prepare('SELECT version FROM migrations WHERE version = 14').get()).toBeUndefined();
    expect(Object.keys(columns(db, 'beats'))).not.toContain('mode');
    expect(Object.keys(columns(db, 'followups'))).not.toContain('created_day');
    expect(Object.keys(columns(db, 'economy'))).not.toContain('colony_event_history_json');
    expect(db.prepare('SELECT expires_day FROM followups WHERE id = 1').get()).toEqual({
      expires_day: null,
    });
    expect(db.prepare('SELECT schema_version FROM games WHERE id = 1').get()).toEqual({
      schema_version: 13,
    });

    db.exec('DROP INDEX idx_followups_game_status');
    runMigrations(db);
    expect(db.prepare('SELECT version FROM migrations WHERE version = 14').all()).toEqual([
      { version: 14 },
    ]);
    expect(db.prepare('SELECT expires_day FROM followups WHERE id = 1').get()).toEqual({
      expires_day: 12,
    });
  });
});

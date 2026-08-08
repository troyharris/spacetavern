import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getAiLogById } from '../store/aiLog.js';
import { defaultDbPath, openDb } from '../store/db.js';
import { runMigrations } from '../store/migrations/index.js';

// docs/13 tooling: "Fixtures are harvested from real ai_log records (a script promotes an
// interesting logged response into a fixture) — the debugging loop feeds the test suite."
// Usage: npm run harvest -- <ai_log id>

const idArg = process.argv[2];
if (!idArg || Number.isNaN(Number(idArg))) {
  console.error('Usage: npm run harvest -- <ai_log id>');
  process.exitCode = 1;
} else {
  const dbPath = process.env['SPACE_TAVERN_DB'] ?? defaultDbPath();
  const db = openDb(dbPath);
  runMigrations(db); // idempotent — safe even against a DB that already has them applied
  const row = getAiLogById(db, Number(idArg));

  if (!row) {
    console.error(`No ai_log row with id ${idArg} in ${dbPath}`);
    process.exitCode = 1;
  } else {
    const dir = join(process.cwd(), 'src/narrator/fixtures/harvested');
    mkdirSync(dir, { recursive: true });
    const fileName = `${row.task}-${row.id}.json`;
    const fixture = {
      harvestedFrom: {
        aiLogId: row.id,
        gameId: row.gameId,
        task: row.task,
        model: row.model,
        endpoint: row.endpoint,
        attempt: row.attempt,
        isFallback: row.isFallback,
        outcome: row.outcome,
        createdAt: row.createdAt,
      },
      request: row.request,
      response: row.response,
      responseText: row.responseText,
      transportError: row.transportError,
      validationReport: row.validationReport,
    };
    writeFileSync(join(dir, fileName), JSON.stringify(fixture, null, 2) + '\n');
    console.log(
      `Harvested ai_log #${row.id} (${row.task}, ${row.outcome}) -> src/narrator/fixtures/harvested/${fileName}`,
    );
    console.log(
      'This is a starting point, not an automatic pass — review the response before promoting it into a real test fixture.',
    );
  }

  db.close();
}

import { ensureGame } from '../orchestrator/orchestrator.js';
import { defaultDbPath, openDb } from '../store/db.js';
import { runMigrations } from '../store/migrations/index.js';
import { createApp } from './app.js';

const dbPath = defaultDbPath();
const db = openDb(dbPath);
runMigrations(db);
ensureGame(db);

const app = createApp(db);
const port = Number(process.env['PORT'] ?? 3210);

app.listen(port, () => {
  console.log(`Space Tavern running at http://localhost:${port}`);
  console.log(`Database: ${dbPath}`);
});

import { join } from 'node:path';
import { createAiClient } from '../ai/client.js';
import { assertAiTasksConfigured, loadAiConfig } from '../ai/config.js';
import { defaultDataDir, defaultDbPath, openDb } from '../store/db.js';
import { runMigrations } from '../store/migrations/index.js';
import { createApp } from './app.js';

// AI is a required runtime dependency. Validate it before touching world state.
const configPath = process.env['SPACE_TAVERN_CONFIG'] ?? join(defaultDataDir(), 'config.json');
const aiConfig = loadAiConfig(configPath);
assertAiTasksConfigured(aiConfig, [
  'narrate_beat',
  'resolve_player_action',
  'daily_summary',
  'generate_colonist',
  'compress_diary',
]);
const aiClient = createAiClient(aiConfig);

const dbPath = defaultDbPath();
const db = openDb(dbPath);
runMigrations(db);

const app = createApp(db, aiClient);
const port = Number(process.env['PORT'] ?? 3210);

app.listen(port, () => {
  console.log(`Space Tavern running at http://localhost:${port}`);
  console.log(`Database: ${dbPath}`);
  console.log(`AI: configured (${configPath})`);
});

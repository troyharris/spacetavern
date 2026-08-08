import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAiClient } from '../ai/client.js';
import { loadAiConfig } from '../ai/config.js';
import { resolvePlayerAction } from '../narrator/tasks.js';
import { defaultDataDir } from '../store/db.js';
import { EVAL_SCENARIOS } from './scenarios.js';

// Layer 4 (docs/13): NOT run in CI — costs money, runs deliberately (`npm run evals`) against a
// real configured endpoint. Per task x model: first-pass validity %, after-retry %, and stance
// correctness where docs/08 makes the right answer unambiguous. Full responses are dumped to
// files for human review (docs/13 tooling: "the debugging loop feeds the test suite" — an
// interesting dump here is a candidate for `npm run harvest`).

interface ScenarioReport {
  id: string;
  task: string;
  firstAttemptOutcome: string;
  finalOutcome: 'ok' | 'failed';
  attemptCount: number;
  model?: string;
  stance?: string;
  expectedStance?: string;
  stanceCorrect?: boolean;
}

function pct(count: number, total: number): string {
  if (total === 0) return 'n/a';
  return `${Math.round((count / total) * 100)}%`;
}

async function main(): Promise<void> {
  const configPath = process.env['SPACE_TAVERN_CONFIG'] ?? join(defaultDataDir(), 'config.json');
  const config = loadAiConfig(configPath);
  const client = createAiClient(config);

  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const resultsDir = join(process.cwd(), 'eval-results', runId);
  mkdirSync(resultsDir, { recursive: true });

  const reports: ScenarioReport[] = [];

  for (const scenario of EVAL_SCENARIOS) {
    if (scenario.task !== 'resolve_player_action' || !scenario.brief) continue; // slice scenarios only

    const participantIds = scenario.brief.participants;
    const result = await resolvePlayerAction(
      client,
      scenario.brief,
      scenario.playerText ?? '',
      participantIds,
      participantIds,
    );

    const firstAttempt = result.attempts[0];
    const finalOutcome: 'ok' | 'failed' = result.outcome;
    const stanceCorrect = scenario.expectedStance
      ? result.outcome === 'ok' && result.stance === scenario.expectedStance
      : undefined;

    reports.push({
      id: scenario.id,
      task: scenario.task,
      firstAttemptOutcome: firstAttempt?.outcome ?? 'n/a (configuration failure)',
      finalOutcome,
      attemptCount: result.attempts.length,
      model: result.outcome === 'ok' ? result.model : undefined,
      stance: result.outcome === 'ok' ? result.stance : undefined,
      expectedStance: scenario.expectedStance,
      stanceCorrect,
    });

    writeFileSync(
      join(resultsDir, `${scenario.id}.json`),
      JSON.stringify(
        {
          scenario: scenario.id,
          playerText: scenario.playerText,
          expectedStance: scenario.expectedStance,
          result,
          attempts: result.attempts,
        },
        null,
        2,
      ),
    );
  }

  const total = reports.length;
  const firstPassValid = reports.filter((r) => r.firstAttemptOutcome === 'parse_ok').length;
  const finalValid = reports.filter((r) => r.finalOutcome === 'ok').length;
  const stanceChecked = reports.filter((r) => r.stanceCorrect !== undefined);
  const stanceCorrectCount = stanceChecked.filter((r) => r.stanceCorrect).length;

  console.log(`\nSpace Tavern eval run — ${runId}`);
  console.log(`Config: ${configPath}\n`);
  console.log(`Scenarios run: ${total}`);
  console.log(`First-pass valid: ${firstPassValid}/${total} (${pct(firstPassValid, total)})`);
  console.log(`Valid after full ladder: ${finalValid}/${total} (${pct(finalValid, total)})`);
  if (stanceChecked.length > 0) {
    console.log(
      `Stance correctness: ${stanceCorrectCount}/${stanceChecked.length} (${pct(stanceCorrectCount, stanceChecked.length)})`,
    );
  }
  console.log('\nPer scenario:');
  for (const r of reports) {
    const stanceNote = r.expectedStance
      ? ` stance=${r.stance ?? 'n/a'} (expected ${r.expectedStance}, ${r.stanceCorrect ? 'OK' : 'MISMATCH'})`
      : '';
    console.log(
      `  ${r.id.padEnd(24)} first=${r.firstAttemptOutcome.padEnd(16)} final=${r.finalOutcome.padEnd(8)} attempts=${r.attemptCount}${stanceNote}`,
    );
  }
  console.log(`\nFull responses written to ${resultsDir}/`);

  writeFileSync(
    join(resultsDir, '_summary.json'),
    JSON.stringify({ runId, configPath, reports }, null, 2),
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});

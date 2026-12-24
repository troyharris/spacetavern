import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AiClient } from '../ai/client.js';
import { CAST_ROSTER } from '../content/cast-roster.js';
import { CAST_BATCH_SIZE } from '../shared/effects.js';
import { rollCastArchetypes } from '../sim/cast.js';
import { createRng } from '../sim/rng.js';
import { generateColonistBatch } from '../narrator/tasks.js';

// Layer 4 cast suite (docs/13): `npm run evals -- --suite cast [--casts N]`. Runs N full casts of
// 5 sequential batches through the real `generate_colonist` ladder against the configured endpoint
// and reports first-pass validity, validity after the retry ladder, and name-uniqueness failures
// (docs/09 Contract 8). Costs money; never part of CI.

export interface CastSuiteReport {
  casts: number;
  batches: number;
  firstPassValid: number;
  validAfterRetry: number;
  nameUniquenessFailures: number;
  completeCasts: number;
  distinctNameCasts: number;
}

const DEFAULT_CASTS = 20; // docs/13: the keeper-run cast suite generates 20 casts

export async function runCastSuite(
  client: AiClient,
  options: { casts?: number; resultsDir: string },
): Promise<CastSuiteReport> {
  const casts = options.casts ?? DEFAULT_CASTS;
  mkdirSync(options.resultsDir, { recursive: true });
  const report: CastSuiteReport = {
    casts,
    batches: 0,
    firstPassValid: 0,
    validAfterRetry: 0,
    nameUniquenessFailures: 0,
    completeCasts: 0,
    distinctNameCasts: 0,
  };

  for (let cast = 1; cast <= casts; cast++) {
    const archetypes = rollCastArchetypes(createRng(cast), CAST_ROSTER);
    const names: string[] = [];
    let complete = true;

    for (let b = 0; b < archetypes.length / CAST_BATCH_SIZE; b++) {
      const result = await generateColonistBatch(client, {
        archetypes: archetypes.slice(b * CAST_BATCH_SIZE, (b + 1) * CAST_BATCH_SIZE),
        playerName: 'Eval Keeper',
        takenNames: [...names],
      });
      report.batches++;
      if (result.attempts[0]?.outcome === 'parse_ok') report.firstPassValid++;
      report.nameUniquenessFailures += result.attempts.filter((a) =>
        a.errorMessage?.includes('already taken'),
      ).length;
      writeFileSync(
        join(options.resultsDir, `cast-${cast}-batch-${b + 1}.json`),
        JSON.stringify(result, null, 2),
      );
      if (result.outcome === 'ok') {
        report.validAfterRetry++;
        names.push(...result.colonists.map((c) => c.name));
      } else {
        complete = false;
        break; // a failed batch ends this cast, exactly as the game would stop and wait for retry
      }
    }
    if (complete) {
      report.completeCasts++;
      if (new Set(names.map((n) => n.toLowerCase())).size === names.length) {
        report.distinctNameCasts++;
      }
    }
  }
  return report;
}

export function printCastReport(report: CastSuiteReport, resultsDir: string): void {
  const pct = (n: number, d: number): string => (d === 0 ? 'n/a' : `${Math.round((n / d) * 100)}%`);
  console.log(`\nCast suite — ${report.casts} casts x 5 batches`);
  console.log(
    `First-pass valid:        ${report.firstPassValid}/${report.batches} (${pct(report.firstPassValid, report.batches)})`,
  );
  console.log(
    `Valid after retry:       ${report.validAfterRetry}/${report.batches} (${pct(report.validAfterRetry, report.batches)})`,
  );
  console.log(`Name-uniqueness failures: ${report.nameUniquenessFailures} (attempts rejected)`);
  console.log(
    `Complete casts:          ${report.completeCasts}/${report.casts}; all 25 names distinct: ${report.distinctNameCasts}/${report.completeCasts}`,
  );
  console.log(`\nFull responses written to ${resultsDir}/`);
}

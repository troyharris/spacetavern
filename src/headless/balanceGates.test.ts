import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GENERATED_CAST_DAILY_UPKEEP } from '../content/tuning.js';
import {
  BASELINE_TUNING,
  ROLLED_TUNING,
  competentPolicy,
  priceResponseSample,
  runGame,
} from './economyHarness.js';
import type { EconomyTuning } from './economyHarness.js';
import {
  FAILURE_SEEDS,
  GATE_LIMITS,
  SURVIVAL_SEEDS,
  evaluateAdverseShove,
  evaluateAllGates,
  evaluateCompetentSurvival,
  evaluateDeliberateFailure,
  evaluateGenerousViability,
  evaluatePriceResponse,
  percentile,
} from './gates.js';

// Layer 3 (docs/13): the Phase 2 balance gates over the fixed seed set, for both cast sources
// (the 5-colonist starter cast and one rolled 25-colonist cast per seed; Phase 3 Step 5).
// Assertions print the diagnostics only when a gate fails (`failures` is the diff).

const SOURCES = [
  { name: 'starter cast', tuning: BASELINE_TUNING },
  { name: 'rolled 25-colonist casts', tuning: ROLLED_TUNING },
] as const;

const results = SOURCES.map((source) => ({ ...source, gates: evaluateAllGates(source.tuning) }));

it('uses at least 250 fixed seeds per survival strategy and 100 failure seeds', () => {
  expect(SURVIVAL_SEEDS).toHaveLength(250);
  expect(FAILURE_SEEDS).toHaveLength(100);
  expect(SURVIVAL_SEEDS[0]).toBe(1);
  expect(SURVIVAL_SEEDS.at(-1)).toBe(250);
});

describe.each(results)('balance gates — $name', ({ tuning, gates }) => {
  const byName = (name: string) => gates.find((g) => g.gate === name)!;

  it('price response: demand falls with price', () => {
    expect(byName('price-response').failures).toEqual([]);
  });

  it('deliberate failure: visible mistakes bankrupt every seed, with warnings first', () => {
    expect(byName('deliberate-failure').failures).toEqual([]);
  });

  it('competent play survives 84 days with a healthy cash floor', () => {
    expect(byName('competent-survival').failures).toEqual([]);
  });

  it('competent play recovers from bounded adverse shoves', () => {
    expect(byName('adverse-shove-survival').failures).toEqual([]);
  });

  it('generous pricing is viable', () => {
    expect(byName('generous-viability').failures).toEqual([]);
  });

  it('is repeatable: a second evaluation gives identical evidence', () => {
    expect(evaluateAllGates(tuning).map((g) => g.summary)).toEqual(gates.map((g) => g.summary));
  });
});

describe('balance gates — rolled-cast specifics', () => {
  it('the rolled path really is 25 colonists and 12 seats: capacity truncates admissions', () => {
    const sample = priceResponseSample([1], SURVIVAL_SEEDS.slice(0, 40), ROLLED_TUNING)[0]!;
    expect(sample.attempts).toBeGreaterThan(sample.arrivals);
    // the starter cast never fills 12 seats, so attempts equal admissions there
    const starter = priceResponseSample([1], SURVIVAL_SEEDS.slice(0, 40), BASELINE_TUNING)[0]!;
    expect(starter.attempts).toBe(starter.arrivals);
  });

  it('price response counts attempts, not admissions', () => {
    const gate = evaluatePriceResponse(ROLLED_TUNING, SURVIVAL_SEEDS.slice(0, 40));
    expect(gate.summary['arrivals100']).toBeGreaterThan(gate.summary['admitted100'] as number);
  });

  it('rolled runs record turned-away attempts per day and replay identically', () => {
    const run = () =>
      runGame({ seed: 9, policy: competentPolicy, days: 10, tuning: ROLLED_TUNING });
    const report = run();
    expect(report.days.reduce((n, d) => n + d.turnedAway, 0)).toBeGreaterThan(0);
    expect(run()).toEqual(report);
  });

  it('generated-path upkeep is data on the tuning, and the starter path keeps its own', () => {
    expect(ROLLED_TUNING.upkeep).toBe(GENERATED_CAST_DAILY_UPKEEP);
    expect(BASELINE_TUNING.upkeep).toBe(18);
  });
});

// A deliberately broken tuning proves every gate can fail (docs/13), for each cast source. Small
// seed subsets keep the runtime short; the broken economies fail on every seed.
const FEW = SURVIVAL_SEEDS.slice(0, 20);

describe.each(SOURCES)('balance gates — each gate can fail ($name)', ({ tuning }) => {
  const brokenUpkeep: EconomyTuning = { ...tuning, upkeep: 400 };
  const immortal: EconomyTuning = { ...tuning, upkeep: 0, startingCash: 100_000 };
  const noPriceMemory: EconomyTuning = {
    ...tuning,
    menu: tuning.menu.map((item) => ({ ...item, referencePrice: 0 })),
  };

  it('price response fails when posted prices stop mattering', () => {
    const result = evaluatePriceResponse(noPriceMemory, FEW);
    expect(result.passed).toBe(false);
    expect(result.failures.join('\n')).toMatch(/arrivals .* not strictly descending/);
  });

  it('deliberate failure fails when ruin is unreachable', () => {
    const result = evaluateDeliberateFailure(immortal, FAILURE_SEEDS.slice(0, 10));
    expect(result.passed).toBe(false);
    expect(result.failures[0]).toMatch(/still solvent after Day 24/);
  });

  it('deliberate failure fails when ruin comes before Day 8', () => {
    const result = evaluateDeliberateFailure(
      { ...tuning, startingCash: 10, upkeep: 400 },
      FAILURE_SEEDS.slice(0, 10),
    );
    expect(result.passed).toBe(false);
    expect(result.failures.join('\n')).toMatch(/outside 8-24/);
  });

  it('competent survival fails under crushing upkeep', () => {
    const result = evaluateCompetentSurvival(brokenUpkeep, FEW);
    expect(result.passed).toBe(false);
    expect(result.failures.join('\n')).toMatch(/bankrupt on Day/);
    expect(result.failures.join('\n')).toMatch(/5th-percentile closing cash/);
  });

  it('adverse shove survival fails under crushing upkeep', () => {
    const result = evaluateAdverseShove(brokenUpkeep, FEW);
    expect(result.passed).toBe(false);
    expect(result.failures.join('\n')).toMatch(/bankrupt on Day|nonnegative/);
  });

  it('generous viability fails under crushing upkeep', () => {
    const result = evaluateGenerousViability(brokenUpkeep, FEW);
    expect(result.passed).toBe(false);
    expect(result.failures[0]).toMatch(/survive 56 days, need/);
  });
});

describe('balance gates — helpers', () => {
  it('computes nearest-rank percentiles', () => {
    expect(percentile([5, 1, 3, 2, 4], 0.05)).toBe(1);
    expect(percentile([5, 1, 3, 2, 4], 0.5)).toBe(3);
    expect(percentile([5, 1, 3, 2, 4], 1)).toBe(5);
    expect(percentile([], 0.5)).toBeNaN();
  });
});

// The committed report is the reviewable evidence for the tuning (docs/06). Re-bless it
// deliberately: UPDATE_GOLDEN=1 npx vitest run src/headless, then review the diff.
const reportPath = fileURLToPath(new URL('./reports/economy-balance.json', import.meta.url));

describe('balance gates — committed report', () => {
  it('matches src/headless/reports/economy-balance.json', () => {
    const report = {
      reportVersion: 2,
      seeds: { survival: '1..250', failure: '1..100' },
      limits: GATE_LIMITS,
      castSources: Object.fromEntries(
        results.map(({ name, tuning, gates }) => [
          name === 'starter cast' ? 'starter' : 'rolled25',
          {
            colonistsPerGame: tuning.castFor ? tuning.castFor(1).length : tuning.cast.length,
            upkeep: tuning.upkeep,
            gates: gates.map(({ gate, passed, summary }) => ({ gate, passed, summary })),
          },
        ]),
      ),
    };
    if (process.env['UPDATE_GOLDEN']) {
      writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
      throw new Error('Balance report re-blessed — review the diff before committing, then rerun.');
    }
    expect(report).toEqual(JSON.parse(readFileSync(reportPath, 'utf-8')));
  });
});

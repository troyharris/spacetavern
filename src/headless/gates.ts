// The Phase 2 automated balance gates (docs/06 "Automated balance gates", docs/13 layer 3).
// Each gate is a pure function of a tuning + seed set that returns structured evidence; tests
// assert `failures` is empty, so a red run prints the percentile/failure diagnostics that explain
// it and a green run prints nothing.
import {
  ADVERSE_SHOVES,
  BASELINE_TUNING,
  FINAL_SHOVE_EXPIRY_DAY,
  competentPolicy,
  deliberateFailurePolicy,
  generousPolicy,
  priceResponseSample,
  runGame,
} from './economyHarness.js';
import type { BandTotals, EconomyTuning, GameReport } from './economyHarness.js';

/** The fixed seed set: seeds 1..250. Seeds are part of the contract; never regenerate them. */
export const SURVIVAL_SEEDS: readonly number[] = Array.from({ length: 250 }, (_, i) => i + 1);
export const FAILURE_SEEDS: readonly number[] = SURVIVAL_SEEDS.slice(0, 100);

export const GATE_LIMITS = {
  priceBands: [0.75, 1, 1.5],
  minAdjacentDrop: 0.15,
  failureWindow: { first: 8, last: 24 },
  competentDays: 84,
  competentP5ClosingCash: 50,
  adverseDays: 84,
  adverseMinNonNegativeFraction: 0.95,
  insolvencyClearGraceDays: 14,
  generousDays: 56,
  generousMinSurvivors: 245,
} as const;

export interface GateResult {
  gate: string;
  passed: boolean;
  failures: string[];
  /** Plain-JSON evidence committed to the report; every value is deterministic. */
  summary: Record<string, number | string | number[]>;
}

/** Nearest-rank percentile, p in (0, 1]; documented so the gate is reproducible by hand. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!;
}

function finish(gate: string, failures: string[], summary: GateResult['summary']): GateResult {
  return { gate, passed: failures.length === 0, failures, summary };
}

function pooledClosingCash(reports: readonly GameReport[]): number[] {
  return reports.flatMap((r) => r.days.map((d) => d.closingCash));
}

function dropFromCheaper(cheaper: number, dearer: number): number {
  return cheaper === 0 ? 0 : (cheaper - dearer) / cheaper;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/**
 * Price response: orders must fall strictly, by at least 15% of the cheaper band, at each step.
 * Arrivals (counted as attempts: admitted plus turned away, so the 12-seat cap never masks
 * demand) must fall strictly at each step and by at least 15% from 1.0x to 1.5x. The 0.75x->1.0x
 * arrival step is only required to be strictly descending: arrivals are capped by room capacity
 * (five colonists, an eight-tick evening, stays of 1-4 ticks), and the reference band already
 * realizes most of that cap. The `capacity` reference band (0.25x) records the evidence.
 * Rationale and the dated decision live in docs/06 and docs/13.
 */
export function evaluatePriceResponse(
  tuning: EconomyTuning = BASELINE_TUNING,
  seeds: readonly number[] = SURVIVAL_SEEDS,
): GateResult {
  const failures: string[] = [];
  const bands: BandTotals[] = priceResponseSample(GATE_LIMITS.priceBands, seeds, tuning);
  const [cheap, ref, dear] = bands as [BandTotals, BandTotals, BandTotals];
  const capacity = priceResponseSample([0.25], seeds, tuning)[0]!;
  const min = GATE_LIMITS.minAdjacentDrop;

  const steps: [string, BandTotals, BandTotals][] = [
    ['0.75x->1.0x', cheap, ref],
    ['1.0x->1.5x', ref, dear],
  ];
  for (const [label, from, to] of steps) {
    if (!(to.orders < from.orders)) {
      failures.push(`orders ${label} not strictly descending: ${from.orders} -> ${to.orders}`);
    } else if (dropFromCheaper(from.orders, to.orders) < min) {
      failures.push(
        `orders ${label} drop ${pct(dropFromCheaper(from.orders, to.orders))} < ${pct(min)}`,
      );
    }
    if (!(to.attempts < from.attempts)) {
      failures.push(
        `arrivals ${label} not strictly descending: ${from.attempts} -> ${to.attempts}`,
      );
    }
  }
  if (dropFromCheaper(ref.attempts, dear.attempts) < min) {
    failures.push(
      `arrivals 1.0x->1.5x drop ${pct(dropFromCheaper(ref.attempts, dear.attempts))} < ${pct(min)}`,
    );
  }

  return finish('price-response', failures, {
    seeds: seeds.length,
    arrivals075: cheap.attempts,
    arrivals100: ref.attempts,
    arrivals150: dear.attempts,
    admitted075: cheap.arrivals,
    admitted100: ref.arrivals,
    admitted150: dear.arrivals,
    orders075: cheap.orders,
    orders100: ref.orders,
    orders150: dear.orders,
    arrivalDrop075to100: round3(dropFromCheaper(cheap.attempts, ref.attempts)),
    arrivalDrop100to150: round3(dropFromCheaper(ref.attempts, dear.attempts)),
    orderDrop075to100: round3(dropFromCheaper(cheap.orders, ref.orders)),
    orderDrop100to150: round3(dropFromCheaper(ref.orders, dear.orders)),
    arrivalsCapacityBand025: capacity.attempts,
  });
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}

/** Deliberate failure: 2.5x prices, no restock, no correction -> bankrupt Days 8-24, warned first. */
export function evaluateDeliberateFailure(
  tuning: EconomyTuning = BASELINE_TUNING,
  seeds: readonly number[] = FAILURE_SEEDS,
): GateResult {
  const { first, last } = GATE_LIMITS.failureWindow;
  const failures: string[] = [];
  const reports = seeds.map((seed) =>
    runGame({ seed, policy: deliberateFailurePolicy, days: last, tuning }),
  );
  const finishDays: number[] = [];
  for (const r of reports) {
    if (r.outcome !== 'bankrupt' || r.finishedDay === null) {
      failures.push(`seed ${r.seed}: still solvent after Day ${last} (final cash ${r.finalCash})`);
      continue;
    }
    finishDays.push(r.finishedDay);
    if (r.finishedDay < first || r.finishedDay > last) {
      failures.push(`seed ${r.seed}: bankrupt on Day ${r.finishedDay}, outside ${first}-${last}`);
    }
    const earlier = new Set(r.warningDays.filter((d) => d < r.finishedDay!));
    if (earlier.size < 3) {
      failures.push(
        `seed ${r.seed}: only ${earlier.size} earlier warning day(s) before Day ${r.finishedDay}`,
      );
    }
  }
  return finish('deliberate-failure', failures, {
    seeds: seeds.length,
    bankrupt: finishDays.length,
    earliestFinishDay: finishDays.length ? Math.min(...finishDays) : -1,
    medianFinishDay: finishDays.length ? percentile(finishDays, 0.5) : -1,
    latestFinishDay: finishDays.length ? Math.max(...finishDays) : -1,
  });
}

/** Competent: reference prices, restock to starting stock; 84 days, p5 closing cash >= 50. */
export function evaluateCompetentSurvival(
  tuning: EconomyTuning = BASELINE_TUNING,
  seeds: readonly number[] = SURVIVAL_SEEDS,
): GateResult {
  const failures: string[] = [];
  const days = GATE_LIMITS.competentDays;
  const reports = seeds.map((seed) => runGame({ seed, policy: competentPolicy, days, tuning }));
  const lost = reports.filter((r) => r.outcome !== 'survived');
  for (const r of lost.slice(0, 10)) {
    failures.push(`seed ${r.seed}: bankrupt on Day ${r.finishedDay}`);
  }
  if (lost.length > 10) failures.push(`...and ${lost.length - 10} more bankruptcies`);
  const closing = pooledClosingCash(reports);
  const p5 = percentile(closing, 0.05);
  if (!(p5 >= GATE_LIMITS.competentP5ClosingCash)) {
    failures.push(`5th-percentile closing cash ${p5} < ${GATE_LIMITS.competentP5ClosingCash}`);
  }
  const minStock = Math.min(...reports.map((r) => r.minStock));
  if (minStock < 0) failures.push(`stock went negative (${minStock})`);
  return finish('competent-survival', failures, {
    seeds: seeds.length,
    survivors: reports.length - lost.length,
    closingCashP5: p5,
    closingCashP50: percentile(closing, 0.5),
    closingCashP95: percentile(closing, 0.95),
    day84CashP5: percentile(
      reports.map((r) => r.finalCash),
      0.05,
    ),
    minStock,
  });
}

/** Adverse shoves: the competent policy under wage -0.30/14d + supply +0.30/10d at Days 15 and 50. */
export function evaluateAdverseShove(
  tuning: EconomyTuning = BASELINE_TUNING,
  seeds: readonly number[] = SURVIVAL_SEEDS,
): GateResult {
  const failures: string[] = [];
  const days = GATE_LIMITS.adverseDays;
  const clearBy = FINAL_SHOVE_EXPIRY_DAY + GATE_LIMITS.insolvencyClearGraceDays;
  const reports = seeds.map((seed) =>
    runGame({ seed, policy: competentPolicy, days, tuning, shoves: ADVERSE_SHOVES }),
  );
  const lost = reports.filter((r) => r.outcome !== 'survived');
  for (const r of lost.slice(0, 10))
    failures.push(`seed ${r.seed}: bankrupt on Day ${r.finishedDay}`);
  if (lost.length > 10) failures.push(`...and ${lost.length - 10} more bankruptcies`);

  const nonNegative = reports.filter((r) => r.finalCash >= 0).length;
  if (nonNegative / reports.length < GATE_LIMITS.adverseMinNonNegativeFraction) {
    failures.push(
      `only ${nonNegative}/${reports.length} seeds finish nonnegative (< ${pct(GATE_LIMITS.adverseMinNonNegativeFraction)})`,
    );
  }
  let insolvencies = 0;
  let latestClear = 0;
  for (const r of reports) {
    for (const i of r.insolvencies) {
      insolvencies++;
      if (i.clearedDay === null || i.clearedDay > clearBy) {
        failures.push(
          `seed ${r.seed}: insolvency from Day ${i.startDay} cleared ${i.clearedDay ?? 'never'}, after Day ${clearBy}`,
        );
      } else {
        latestClear = Math.max(latestClear, i.clearedDay);
      }
    }
  }
  const closing = pooledClosingCash(reports);
  return finish('adverse-shove-survival', failures, {
    seeds: seeds.length,
    survivors: reports.length - lost.length,
    nonNegativeAtEnd: nonNegative,
    temporaryInsolvencies: insolvencies,
    latestInsolvencyClearDay: latestClear,
    insolvencyClearDeadline: clearBy,
    closingCashP5: percentile(closing, 0.05),
    closingCashP50: percentile(closing, 0.5),
    minStock: Math.min(...reports.map((r) => r.minStock)),
  });
}

/** Generous: 0.80x reference prices with target-stock restocking survive 56 days (>= 245/250). */
export function evaluateGenerousViability(
  tuning: EconomyTuning = BASELINE_TUNING,
  seeds: readonly number[] = SURVIVAL_SEEDS,
): GateResult {
  const failures: string[] = [];
  const days = GATE_LIMITS.generousDays;
  const reports = seeds.map((seed) => runGame({ seed, policy: generousPolicy, days, tuning }));
  const survivors = reports.filter((r) => r.outcome === 'survived').length;
  const required = Math.min(GATE_LIMITS.generousMinSurvivors, seeds.length);
  if (survivors < required) {
    const dead = reports.filter((r) => r.outcome !== 'survived').map((r) => r.finishedDay!);
    failures.push(
      `${survivors}/${seeds.length} survive ${days} days, need ${required}; finish days p5/p50/p95: ` +
        `${percentile(dead, 0.05)}/${percentile(dead, 0.5)}/${percentile(dead, 0.95)}`,
    );
  }
  const closing = pooledClosingCash(reports);
  return finish('generous-viability', failures, {
    seeds: seeds.length,
    survivors,
    closingCashP5: percentile(closing, 0.05),
    closingCashP50: percentile(closing, 0.5),
    closingCashP95: percentile(closing, 0.95),
  });
}

export function evaluateAllGates(tuning: EconomyTuning = BASELINE_TUNING): GateResult[] {
  return [
    evaluatePriceResponse(tuning),
    evaluateDeliberateFailure(tuning),
    evaluateCompetentSurvival(tuning),
    evaluateAdverseShove(tuning),
    evaluateGenerousViability(tuning),
  ];
}

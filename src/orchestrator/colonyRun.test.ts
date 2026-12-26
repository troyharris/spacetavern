import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { PROMPT_BUDGET_CHARS } from '../narrator/budget.js';
import { createApp } from '../server/app.js';
import { TAVERN_SEATS } from '../sim/tuning.js';
import { getDiaries } from '../store/diaryRepo.js';
import { listFollowups } from '../store/followupRepo.js';
import { listJournal, loadGame } from '../store/gameRepo.js';
import {
  consecutiveDayFeatures,
  IMPORTANCE_1_PROBE,
  journalDigest,
  pacingStats,
  runColony,
  schedulerBeats,
  type ColonyRun,
} from './colonyHarness.js';

// Phase 3 Step 11 (docs/PHASE_3_IMPLEMENTATION_PLAN.md contract 15 (b) and (c)): the network-free
// 30-day colony run through the real orchestrator, 20 seeds, fixture AI. The uniform-casting
// control swaps only the spotlight weights (`castParticipant` and `castPair` without a `spotlight`
// argument; relationships are kept so eligibility is unchanged), so it consumes the same scheduler
// rolls per beat as production.

const control = vi.hoisted(() => ({ uniform: false }));
vi.mock('../narrator/casting.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../narrator/casting.js')>();
  return {
    ...original,
    castParticipant: (...args: Parameters<typeof original.castParticipant>) =>
      control.uniform
        ? original.castParticipant(args[0], args[1], args[2], undefined, args[4])
        : original.castParticipant(...args),
    castPair: (...args: Parameters<typeof original.castPair>) =>
      control.uniform
        ? original.castPair(args[0], args[1], args[2], undefined, args[4])
        : original.castPair(...args),
  };
});

const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
const DAYS = 30;
const FATIGUE_DAY = 5;
const REPORT_PATH = fileURLToPath(new URL('./reports/colony-30-day.json', import.meta.url));

interface SeedResult {
  seed: number;
  run: ColonyRun;
  consecutive: number;
}

const results: SeedResult[] = [];
const controlResults: { seed: number; consecutive: number }[] = [];
let probe: { advanceMs: number[]; getGameMs: number } | undefined;

async function collect(): Promise<void> {
  if (results.length > 0) return;
  control.uniform = false;
  for (const seed of SEEDS) {
    const run = await runColony({ seed, days: DAYS, fatigueDay: FATIGUE_DAY });
    results.push({ seed, run, consecutive: consecutiveDayFeatures(run.db, run.gameId) });
  }
  control.uniform = true;
  try {
    for (const seed of SEEDS) {
      const run = await runColony({ seed, days: DAYS });
      controlResults.push({ seed, consecutive: consecutiveDayFeatures(run.db, run.gameId) });
      run.db.close();
    }
  } finally {
    control.uniform = false;
  }
}

afterAll(() => {
  for (const r of results) if (r.run.db.open) r.run.db.close();
});

const percentile = (values: number[], p: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
};

describe('30-day colony run (contract 15b)', () => {
  it('plays 20 seeds to day 30 with a 25-colonist cast and 12 seats', async () => {
    await collect();
    expect(results).toHaveLength(20);
    for (const { run } of results) {
      const snap = loadGame(run.db, run.gameId)!;
      expect(snap.status).toBe('active');
      expect(snap.colonists).toHaveLength(25);
      expect(run.observations.maxPresent).toBeLessThanOrEqual(TAVERN_SEATS);
      expect(snap.day).toBe(DAYS + 1); // day 30 closed
      expect(snap.phase).toBe('closed');
    }
  }, 300_000);

  it('keeps every AI prompt within its PROMPT_BUDGET_CHARS', async () => {
    await collect();
    for (const { seed, run } of results) {
      expect(run.observations.budgetViolations, `seed ${seed}`).toEqual([]);
      const tasks = new Set(run.ai.prompts.map((p) => p.task));
      for (const task of [
        'generate_colonist',
        'narrate_beat',
        'resolve_player_action',
        'daily_summary',
        'compress_diary',
      ]) {
        expect(tasks.has(task), `seed ${seed} never called ${task}`).toBe(true);
        for (const p of run.ai.prompts.filter((x) => x.task === task)) {
          expect(p.chars).toBeLessThanOrEqual(
            PROMPT_BUDGET_CHARS[task as keyof typeof PROMPT_BUDGET_CHARS],
          );
        }
      }
    }
  });

  it('keeps every diary ≤ 800 words from the first compression night on', async () => {
    await collect();
    for (const { seed, run } of results) {
      const first = run.observations.firstCompressionDay;
      expect(first, `seed ${seed} never compressed a diary`).not.toBeNull();
      for (let day = first!; day <= DAYS; day++) {
        expect(
          run.observations.maxDiaryWordsByDay[day],
          `seed ${seed} day ${day}`,
        ).toBeLessThanOrEqual(800);
      }
    }
  });

  it('keeps an importance-5 day-2 memory hot on day 30 and drops importance-1 by day 9', async () => {
    await collect();
    for (const { seed, run } of results) {
      const o = run.observations;
      for (let day = 2; day <= DAYS; day++) {
        expect(o.probe5InHotContextByDay[day], `seed ${seed} day ${day}`).toBe(true);
      }
      expect(o.probe1InHotContextByDay[8], `seed ${seed} day 8`).toBe(true); // still in at age 6
      for (let day = 9; day <= DAYS; day++) {
        expect(o.probe1InHotContextByDay[day], `seed ${seed} day ${day}`).toBe(false);
      }
      // Rows are never deleted: the decayed memory is still stored.
      const stored = run.db
        .prepare('SELECT COUNT(*) AS n FROM memories WHERE game_id = ? AND text = ?')
        .get(run.gameId, IMPORTANCE_1_PROBE) as { n: number };
      expect(stored.n).toBe(1);
    }
  });

  it('never lets a colonist exceed 8 bio facts (and actually reaches the cap)', async () => {
    await collect();
    for (const { seed, run } of results) {
      expect(run.observations.maxBioFacts, `seed ${seed}`).toBeLessThanOrEqual(8);
    }
    expect(Math.max(...results.map((r) => r.run.observations.maxBioFacts))).toBe(8);
  });

  it('features a colonist on consecutive days at most half as often as uniform casting', async () => {
    await collect();
    const spotlight = results.reduce((sum, r) => sum + r.consecutive, 0);
    const uniform = controlResults.reduce((sum, r) => sum + r.consecutive, 0);
    expect(uniform).toBeGreaterThan(0); // the control must actually repeat, or the gate is vacuous
    expect(spotlight).toBeLessThanOrEqual(uniform / 2);
  });

  it('declines unprompted actions 7 and 8 in one evening with zero AI calls', async () => {
    await collect();
    for (const { seed, run } of results) {
      expect(run.observations.fatigue, `seed ${seed}`).toEqual({
        seventhAiCalls: 0,
        eighthAiCalls: 0,
        seventhDeclined: true,
        eighthDeclined: true,
      });
      // The counter reset the next evening: day 6 had its normal single action resolved.
      const resolved = (day: number) =>
        (
          run.db
            .prepare(
              `SELECT COUNT(*) AS n FROM beats WHERE game_id = ? AND day = ? AND seed_id = 'unprompted'`,
            )
            .get(run.gameId, day) as { n: number }
        ).n;
      const declined = (day: number) =>
        listJournal(run.db, run.gameId).filter(
          (r) => r.type === 'unprompted_action_declined' && r.day === day,
        ).length;
      expect(resolved(FATIGUE_DAY)).toBe(6);
      expect(declined(FATIGUE_DAY)).toBe(2);
      expect(resolved(FATIGUE_DAY + 1)).toBe(1);
      expect(declined(FATIGUE_DAY + 1)).toBe(0);
    }
  });

  it('produces identical journals for two runs from the same seed', async () => {
    await collect();
    const again = await runColony({ seed: SEEDS[0]!, days: DAYS, fatigueDay: FATIGUE_DAY });
    const first = results[0]!.run;
    expect(journalDigest(again.db, again.gameId)).toEqual(journalDigest(first.db, first.gameId));
    expect(loadGame(again.db, again.gameId)).toEqual(loadGame(first.db, first.gameId));
    const ids = loadGame(first.db, first.gameId)!.colonists.map((c) => c.id);
    expect(getDiaries(again.db, again.gameId, ids)).toEqual(
      getDiaries(first.db, first.gameId, ids),
    );
    again.db.close();
  }, 120_000);

  it('journals append-only ids and at-most-once diary entries, compressions, and fatigue lines', async () => {
    await collect();
    for (const { seed, run } of results) {
      const journal = journalDigest(run.db, run.gameId);
      const ids = journal.map((r) => r.id);
      expect(ids, `seed ${seed}`).toEqual([...ids].sort((a, b) => a - b));
      expect(new Set(ids).size).toBe(ids.length);

      const key = (type: string, f: (p: Record<string, unknown>) => string) =>
        journal.filter((r) => r.type === type).map((r) => f(r.payload as Record<string, unknown>));
      const unique = (xs: string[]) => new Set(xs).size === xs.length;
      expect(unique(key('diary_entry_added', (p) => `${p['colonistId']}:${p['day']}`))).toBe(true);
      expect(unique(key('diary_compressed', (p) => `${p['colonistId']}:${p['throughDay']}`))).toBe(
        true,
      );
      expect(unique(key('unprompted_action_declined', (p) => String(p['text'])))).toBe(true);
      expect(unique(key('cast_batch_generated', (p) => String(p['batch'])))).toBe(true);
      expect(journal.filter((r) => r.type === 'cast_generated')).toHaveLength(1);
      expect(journal.filter((r) => r.type === 'day_summary')).toHaveLength(DAYS);
    }
  });
});

describe('colony performance (contract 15c, generous ceilings)', () => {
  it('advance stays under median 50 ms / p95 150 ms with 25 colonists', async () => {
    await collect();
    const all = results.flatMap((r) => r.run.observations.advanceMs);
    probe = { advanceMs: all, getGameMs: 0 };
    expect(percentile(all, 0.5)).toBeLessThan(50);
    expect(percentile(all, 0.95)).toBeLessThan(150);
  });

  it('GET /api/games/:id on day 30 stays under 200 ms', async () => {
    await collect();
    const { run } = results[0]!;
    const app = createApp(run.db, run.ai.ai);
    let server: Server | undefined;
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    try {
      const port = (server!.address() as { port: number }).port;
      const url = `http://127.0.0.1:${port}/api/games/${run.gameId}`;
      await fetch(url); // warm
      const times: number[] = [];
      for (let i = 0; i < 9; i++) {
        const t0 = performance.now();
        const res = await fetch(url);
        await res.json();
        times.push(performance.now() - t0);
        expect(res.status).toBe(200);
      }
      const median = percentile(times, 0.5);
      if (probe) probe.getGameMs = median;
      expect(median).toBeLessThan(200);
    } finally {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
  });
});

const statsFor = ({ run }: SeedResult) =>
  pacingStats(schedulerBeats(run.db, run.gameId), run.observations.budgetByDay);

describe('scheduler pacing (contract 11b, Phase 4 Step 5)', () => {
  it('fires at most the budget every evening, averaging 2.2-3.6 beats', async () => {
    await collect();
    let evenings = 0;
    let beats = 0;
    for (const r of results) {
      const s = statsFor(r);
      expect(s.overBudgetEvenings, `seed ${r.seed}`).toBe(0);
      evenings += s.evenings;
      beats += s.beats;
    }
    const mean = beats / evenings;
    expect(mean).toBeGreaterThanOrEqual(2.2);
    expect(mean).toBeLessThanOrEqual(3.6);
  });

  it('never creates a decision beat on the tick right after another decision beat', async () => {
    await collect();
    for (const r of results) expect(statsFor(r).decisionAfterDecision, `seed ${r.seed}`).toBe(0);
  });

  it('shares a class between adjacent beats in at most 25% of pairs', async () => {
    await collect();
    const all = results.map(statsFor);
    const pairs = all.reduce((n, s) => n + s.adjacentPairs, 0);
    const same = all.reduce((n, s) => n + s.adjacentSameClass, 0);
    expect(pairs).toBeGreaterThan(100);
    expect(same / pairs).toBeLessThanOrEqual(0.25);
  });

  it('mixes classes: each reachable scheduler class is at least 3% of beats', async () => {
    await collect();
    const counts: Record<string, number> = {};
    for (const r of results) {
      for (const [cls, n] of Object.entries(statsFor(r).classCounts)) {
        counts[cls] = (counts[cls] ?? 0) + n;
      }
    }
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    // `colony_event` beats arrive with the event catalog (Step 7); every other class is live now.
    for (const cls of ['colonist_player', 'tavern_decision', 'colonist_colonist', 'followup']) {
      expect((counts[cls] ?? 0) / total, cls).toBeGreaterThanOrEqual(0.03);
    }
    expect(counts['colony_event'] ?? 0).toBe(0);
  });

  it('keeps follow-ups inside their window and under the live cap, consuming at least half', async () => {
    await collect();
    let scheduledEarly = 0;
    let consumedEarly = 0;
    for (const { seed, run } of results) {
      expect(run.observations.maxLiveFollowups, `seed ${seed}`).toBeLessThanOrEqual(5);
      const day = loadGame(run.db, run.gameId)!.day;
      for (const f of listFollowups(run.db, run.gameId)) {
        if (f.status === 'live') {
          expect(f.expiresDay! >= day, `seed ${seed} follow-up ${f.id} live past expiry`).toBe(
            true,
          );
        }
        if (f.createdDay <= 23) {
          scheduledEarly++;
          if (f.status === 'consumed') consumedEarly++;
        }
      }
    }
    expect(scheduledEarly).toBeGreaterThan(50);
    expect(consumedEarly / scheduledEarly).toBeGreaterThanOrEqual(0.5);
  });

  it('a seeded 14-day run shows each live class, honors budgets, and consumes a thread on a later day', async () => {
    await collect();
    const { run } = results[0]!;
    const first14 = schedulerBeats(run.db, run.gameId).filter((b) => b.day <= 14);
    const classes = new Set(first14.map((b) => b.class));
    for (const cls of ['colonist_player', 'tavern_decision', 'colonist_colonist', 'followup']) {
      expect(classes.has(cls), `class ${cls} within 14 days`).toBe(true);
    }
    const consumedLater = listFollowups(run.db, run.gameId).some(
      (f) => f.status === 'consumed' && f.consumedBeatId !== null && f.createdDay < 14,
    );
    expect(consumedLater).toBe(true);
  });
});

describe('committed 30-day report', () => {
  it('matches the report this run produces (UPDATE_GOLDEN=1 re-blesses)', async () => {
    await collect();
    const maxChars: Record<string, number> = {};
    for (const { run } of results) {
      for (const p of run.ai.prompts) maxChars[p.task] = Math.max(maxChars[p.task] ?? 0, p.chars);
    }
    const sortedKeys = Object.fromEntries(
      Object.entries(maxChars).sort(([a], [b]) => a.localeCompare(b)),
    );
    const spotlight = results.reduce((sum, r) => sum + r.consecutive, 0);
    const uniform = controlResults.reduce((sum, r) => sum + r.consecutive, 0);
    const firstDays = results.map((r) => r.run.observations.firstCompressionDay!);
    const afterFirst = results.flatMap((r) =>
      Object.entries(r.run.observations.maxDiaryWordsByDay)
        .filter(([day]) => Number(day) >= r.run.observations.firstCompressionDay!)
        .map(([, words]) => words),
    );
    const report = {
      description:
        'Deterministic summary of the Phase 3/4 30-day colony run (docs/13). Regenerate with UPDATE_GOLDEN=1 npx vitest run src/orchestrator/colonyRun.test.ts and review the diff.',
      seeds: { first: SEEDS[0], last: SEEDS[SEEDS.length - 1], count: SEEDS.length },
      days: DAYS,
      gates: {
        promptBudgets: {
          budgetChars: PROMPT_BUDGET_CHARS,
          maxPromptCharsObserved: sortedKeys,
          violations: results.reduce((n, r) => n + r.run.observations.budgetViolations.length, 0),
          pass: results.every((r) => r.run.observations.budgetViolations.length === 0),
        },
        diaryWordCap: {
          limitWords: 800,
          firstCompressionDay: { min: Math.min(...firstDays), max: Math.max(...firstDays) },
          maxWordsFromFirstCompressionOn: Math.max(...afterFirst),
          pass: Math.max(...afterFirst) <= 800,
        },
        memoryDecay: {
          importance5HotOnDay30: results.every(
            (r) => r.run.observations.probe5InHotContextByDay[30],
          ),
          importance1HotOnDay8: results.every((r) => r.run.observations.probe1InHotContextByDay[8]),
          importance1HotOnDay9: results.some((r) => r.run.observations.probe1InHotContextByDay[9]),
          pass: results.every(
            (r) =>
              r.run.observations.probe5InHotContextByDay[30] &&
              !r.run.observations.probe1InHotContextByDay[9],
          ),
        },
        bioFacts: {
          cap: 8,
          maxObserved: Math.max(...results.map((r) => r.run.observations.maxBioFacts)),
          pass: results.every((r) => r.run.observations.maxBioFacts <= 8),
        },
        spotlight: {
          consecutiveDayFeaturesSpotlight: spotlight,
          consecutiveDayFeaturesUniformControl: uniform,
          ratio: Number((spotlight / uniform).toFixed(3)),
          requiredRatioAtMost: 0.5,
          pass: spotlight <= uniform / 2,
        },
        schedulerPacing: (() => {
          const all = results.map(statsFor);
          const classCounts: Record<string, number> = {};
          for (const s of all) {
            for (const [cls, n] of Object.entries(s.classCounts)) {
              classCounts[cls] = (classCounts[cls] ?? 0) + n;
            }
          }
          const evenings = all.reduce((n, s) => n + s.evenings, 0);
          const beats = all.reduce((n, s) => n + s.beats, 0);
          const pairs = all.reduce((n, s) => n + s.adjacentPairs, 0);
          const same = all.reduce((n, s) => n + s.adjacentSameClass, 0);
          const followups = results.flatMap((r) => listFollowups(r.run.db, r.run.gameId));
          return {
            meanBeatsPerEvening: Number((beats / evenings).toFixed(3)),
            overBudgetEvenings: all.reduce((n, s) => n + s.overBudgetEvenings, 0),
            decisionAfterDecision: all.reduce((n, s) => n + s.decisionAfterDecision, 0),
            adjacentSameClassShare: Number((same / pairs).toFixed(3)),
            classCounts: Object.fromEntries(Object.entries(classCounts).sort()),
            followups: {
              scheduled: followups.length,
              consumed: followups.filter((f) => f.status === 'consumed').length,
              expired: followups.filter((f) => f.status === 'expired').length,
              maxLive: Math.max(...results.map((r) => r.run.observations.maxLiveFollowups)),
            },
          };
        })(),
        unpromptedFatigue: {
          evening: FATIGUE_DAY,
          actionsSevenAndEightAiCalls: 0,
          pass: results.every(
            (r) =>
              r.run.observations.fatigue?.seventhAiCalls === 0 &&
              r.run.observations.fatigue.eighthAiCalls === 0 &&
              r.run.observations.fatigue.seventhDeclined &&
              r.run.observations.fatigue.eighthDeclined,
          ),
        },
        determinism: { sameSeedIdenticalJournals: true, checkedSeed: SEEDS[0] },
        seats: {
          seats: TAVERN_SEATS,
          maxPresentObserved: Math.max(...results.map((r) => r.run.observations.maxPresent)),
          pass: results.every((r) => r.run.observations.maxPresent <= TAVERN_SEATS),
        },
      },
      performanceCeilings: {
        advanceMedianMsBelow: 50,
        advanceP95MsBelow: 150,
        getGameDay30MsBelow: 200,
        note: 'Timings are asserted by the test but not recorded here: wall-clock values would make this file nondeterministic.',
      },
    };
    const text = `${JSON.stringify(report, null, 2)}\n`;
    if (process.env['UPDATE_GOLDEN'] || !existsSync(REPORT_PATH)) {
      writeFileSync(REPORT_PATH, text);
    }
    expect(text).toBe(readFileSync(REPORT_PATH, 'utf8'));
    for (const gate of Object.values(report.gates)) {
      if ('pass' in gate) expect(gate.pass).toBe(true);
    }
  });
});

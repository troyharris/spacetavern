# Phase 3 Closeout — The Colony

Date: 2026-12-24
Verdict: **Pass — Phase 3 is complete, by keeper instruction.** The keeper reported the Step 12
manual playtest as passed on 2026-12-24 (reported to the implementing agent in chat; the agent did
not run it and has no session evidence of it, as in the Phase 2 closeout).

## Automated evidence

| Gate                                                                   | Result | Evidence                                                                             |
| ---------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------ |
| Step 11 prerequisite (30-day run, crash matrix, `phase2.db`)           | Pass   | Commit `3fdc00b`.                                                                    |
| 30-day colony run, 20 seeds (budgets, diaries, decay, bio facts, etc.) | Pass   | `src/orchestrator/colonyRun.test.ts`, `src/orchestrator/reports/colony-30-day.json`. |
| Performance ceilings (`advance`, `GET /api/games/:id` on day 30)       | Pass   | Same test; asserted, not recorded.                                                   |
| Economy gates for starter and rolled 25-colonist casts                 | Pass   | `src/headless/balanceGates.test.ts`.                                                 |
| Crash matrix incl. Phase 3 seams; Phase 0/1/2 fixture DBs              | Pass   | `crashMatrix.test.ts`, `fixtureCompat.test.ts`.                                      |
| Network-free generation, 20 consecutive seeds to an active game        | Pass   | `src/orchestrator/castGeneration.test.ts`.                                           |
| `npm run ci`                                                           | Pass   | 51 files, 948 tests, build green (2026-12-24).                                       |

## Not run

- **Live cast eval** (`npm run evals -- --suite cast`, 20 consecutive live casts): **not run.** It is
  keeper-run, costs money, and no result is recorded here. The roadmap exit's "generation passes
  validation across ≥20 consecutive casts" is evidenced only by the network-free fixture run until
  the keeper records a live result below.
- Live-model evals for the daily-summary change (Step 7).

Live cast eval result: _pending keeper — record here when run._

## Manual checklist (keeper-reported passed, 2026-12-24)

- [x] New game generates 25 distinct, tonally consistent colonists; restart mid-generation resumes.
- [x] A full evening shows a busy but legible room, including at least one turned-away line.
- [x] Unprompted actions resolve in fiction; the cap produces a fatigue line, not an error.
- [x] Personnel files are readable, keyboard-reachable, usable at ~375 px, and reveal no diary.
- [x] After ~10 days narration references earlier events believably (hot context working).
- [x] Pacing still feels good with the larger cast.

## Golden / snapshot notes

Step 11 changed no sim golden or prompt snapshot; it added `colony-30-day.json` (re-blessed once,
two max-prompt-size values moved because fixture bio-fact text became content-derived).

## Known follow-up (not pulled forward)

`trackBeatWork` (`src/orchestrator/inFlight.ts`) leaves a rejected beat-resolution promise unhandled;
a thrown SQLite error there would terminate the process (state recovers on restart). Candidate
hardening for Phase 5.

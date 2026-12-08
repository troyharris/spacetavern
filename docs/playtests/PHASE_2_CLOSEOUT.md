# Phase 2 Closeout — The Business

Date: 2026-12-08
Verdict: **Pass — Phase 2 is complete.** The keeper accepted the price-response gate revision and reported the manual playtest as passed on 2026-12-08 (reported by the keeper; the per-item checklist below was not individually recorded).

## Automated evidence (run 2026-12-08)

| Gate                                                                  | Result | Evidence                                                                                                                                             |
| --------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Step 11 prerequisite (clean tree, harness + tuning committed)         | Pass   | Commit `4169863`; working tree clean at start of Step 12.                                                                                            |
| Balance gates (price response, failure, competent, adverse, generous) | Pass\* | `src/headless/balanceGates.test.ts`, report `src/headless/reports/economy-balance.json`. \*Price-response arrivals gate is revised; see Open gate 1. |
| Slumlord run goes bankrupt in fiction, with warnings, via real play   | Pass   | `src/orchestrator/slumlordRun.test.ts` (2.5× prices, no restock, no forced cash, mid-run restart, finished-game restart refuses all mutations).      |
| Payday, shove recovery, mid-shove restart                             | Pass   | `src/orchestrator/paydays.test.ts` (Step 7 script).                                                                                                  |
| Close → ledger/warning → management → restock → open over HTTP        | Pass   | `src/server/app.test.ts` (management, between-days views, insolvency/finished-game routes).                                                          |
| Migration/crash matrix; Phase 0 and Phase 1 fixture DBs               | Pass   | `src/orchestrator/crashMatrix.test.ts`, `fixtureCompat.test.ts`.                                                                                     |
| `npm run ci`                                                          | Pass   | Format, lint, typecheck, tests, and build all green (see the Step 12 report for counts).                                                             |

No migration, golden journal, or prompt snapshot changed in Step 12. Live evals: **not run** (no
prompt or schema change).

## Human gates (closed 2026-12-08)

1. **Price-response gate revision — ACCEPTED by the keeper.** Step 11 proposed relaxing the 0.75×→1.0×
   arrivals step from ≥15% to "strictly descending" (measured 4.1%; capacity-limited). Details and
   evidence are in `06-ECONOMY_SPEC.md` (2026-12-08) and `13-TEST_STRATEGY.md`. Until accepted, the
   literal "all balance gates" requirement is not met. Options: accept the revision; or raise cast
   sociability / lower reference traffic (rejected in Step 11: bankrupts 31/250 competent seeds).
2. **Manual playtest — reported PASSED by the keeper.** It needs a live, qualified model (ADR-0007), a keyboard-only
   pass, and a narrow-viewport pass, which an automated session cannot honestly substitute for.

## Manual checklist (to be run by a human, then recorded here)

- [ ] New game → play an evening → close day: ledger and any insolvency notice read clearly.
- [ ] Management screen: change prices and restock; refresh and restart the server; plan persists.
- [ ] Open day: restock cost charged once; stock and prices match what was planned.
- [ ] Payday (Day 7): wages visible in the ledger; colonist cash behaves plausibly.
- [ ] Slumlord run (2.5× prices, no restock): warnings escalate, bankruptcy ending reads in fiction.
- [ ] Finished game: browse the list, open it, journal/ledger/summary/ending readable; no mutating
      controls; restart the server and confirm the same.
- [ ] Keyboard only: every management control reachable, focus visible, Enter/Space work.
- [ ] Narrow viewport (~375px): ledger and management tables remain usable.
- [ ] Narration never contradicts authoritative prices, stock, or totals.

## Deferred (not pulled forward)

None discovered during Step 12.

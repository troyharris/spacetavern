# Phase 2 Planning Handoff — The Business

Status: Complete 2026-08-08; decisions published in `PHASE_2_IMPLEMENTATION_PLAN.md` and owning specs
Prepared: 2026-08-08

Phase 1 is formally closed. Phase 2 may now be planned, but its open product, tuning, schema, and
balance choices must be made explicit before code changes begin. This file is an entrypoint, not an
implementation plan and not authority to pull later-phase systems forward.

## Read first

1. `15-IMPLEMENTATION_ROADMAP.md` — Phase 2 outcome and exit gate.
2. `06-ECONOMY_SPEC.md` — owning product/economy contract.
3. `02-CORE_GAME_LOOP.md` and `03-SIMULATION_SPEC.md` — between-day and deterministic pipelines.
4. `10-DATA_MODEL.md` and accepted ADRs 0002/0003 — authority, transactions, migrations, and
   infinite-game compatibility.
5. `11-TECHNICAL_ARCHITECTURE.md` and `12-UI_AND_ART_DIRECTION.md` — module boundaries and the
   ledger/between-days surfaces.
6. `13-TEST_STRATEGY.md` — headless balance, persistence, and migration gates.
7. `14-MVP_SCOPE.md` — binding scope; Phase 2 must not absorb Phase 3 or Phase 4 breadth.
8. `OPEN_QUESTIONS.md` — the resolved Phase 2 planning record and remaining later-phase questions.

## Verified Phase 1 baseline

- Eight ticks per evening, one fixed-price drink, infinite stock, no upkeep/paydays/bankruptcy.
- SQLite schema version 6 with forward-only registered migrations; the next migration is version 7.
- Simulation reducers are pure; orchestrator is the only world-state writer; one tick is one
  transaction; AI/network work stays outside transactions.
- Authoritative menu prices already enter beat briefs, so Phase 2 player-set prices have a direct
  grounding path into narration.
- `money_delta` and `inventory_delta` exist in the effect vocabulary, but Phase 2 must make their
  application agree with finite stock, ledger accounting, clamps, audit entries, and fixtures.
- Baseline verification at closeout: `npm run ci`, 22 test files and 424 tests, passed.

See `playtests/PHASE_1_CLOSEOUT.md` for the human verdict and final finding dispositions.

## Binding Phase 2 scope

- Three-drink menu with unit cost, reference price, player-set price, and finite stock.
- Between-days price setting and restock ordering; arrival next morning unless an allowed economy
  shove says otherwise.
- Legible demand response, affordability, drink choice, stock-out behavior, and revenue/cost flow.
- Daily upkeep, seven-day paydays, wage and supply-cost indices, and bounded index shoves.
- Insolvency grace, in-fiction warnings, bankruptcy ending, and finished-game browsing.
- Between-days management UI, end-of-day ledger, warnings, and relevant shared/server schemas.
- Forward-only migrations and persistence/crash coverage for every new state transition.
- Layer-3 headless balance harness with deliberate-failure, competent-survival, and anti-death-
  spiral strategies.

## Planning decisions resolved before implementation

Step 0 resolved the former Phase 2 section of `OPEN_QUESTIONS.md`. The accepted implementation plan
and owning specs now name:

- exact state fields, ledger entries, journal payloads, API schemas, and migration sequence;
- deterministic ordering for restock arrival, ledger settlement, wages, indices, and bankruptcy;
- the demand formula and all initial tuning constants as data, not inline algorithm values;
- the UI flow from closed day → ledger/warnings → price/restock controls → open next day;
- how balance-only index shoves are injected without implementing Phase 4's global-event system;
- exact automated acceptance ranges for each balance strategy;
- compatibility behavior for Phase 1 games whose single menu item has `stock = null`;
- focused tests per boundary and the final CI/manual verification checklist.

Any consequential decision not already owned by a spec should update that spec or receive an ADR
before implementation. Any schema work starts with migration 7 and preserves old games/journals.

## Keep out of Phase 2

- Generated 25-colonist cast, off-screen cast simulation, diaries/compression, and unprompted free
  text (Phase 3).
- Full global-event scheduling, colonist-to-colonist beats, intervention windows, follow-ups, and
  authored event breadth (Phase 4). Phase 2 may use narrow deterministic/harness economy shoves,
  but must not smuggle in the Phase 4 scheduler.
- Settings polish, release packaging, portraits, mortality, marriage, or catastrophe systems.

## Completed planning deliverable

`PHASE_2_IMPLEMENTATION_PLAN.md` divides the work into vertical, testable boundaries rather than a
single economy rewrite. Each step names owning modules/docs, migrations, shared/API changes,
network-free tests, compatibility checks, and its demoable result. Step 0 was accepted on
2026-08-08; runtime work may proceed from Step 1 in order.

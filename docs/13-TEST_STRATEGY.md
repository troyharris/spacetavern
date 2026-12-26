# 13 — Test Strategy

Status: Draft v0.1 (2026-07-19)

Testing philosophy: the deterministic core gets conventional rigorous tests; the AI boundary gets contract tests against fixtures (fast, free, run always) plus a small live eval harness (slow, costs money, run deliberately). Nothing in CI depends on a network or a model being well-behaved.

## Layer 1 — Sim unit & property tests (fast, exhaustive)

The pure sim (`03`) is the easiest thing in the game to test and the most important:

- **Golden-seed tests:** run N evenings from a fixed seed; assert exact journal output. Any sim change that alters behavior shows up as a golden diff — reviewed, then re-blessed deliberately.
- **Invariant/property tests:** money conservation across the loop; stock never negative; clamps hold (no score outside bounds); presence coherence (nobody buys a drink who isn't in the room); determinism (same seed + same actions ⇒ identical journal, twice).
- **Reducer tests:** every effect type applied against edge-case states (absent colonist, capped scores, expired flags).

## Layer 2 — Contract tests at the AI boundary (fast, no network)

- **Validator suite:** for each task schema, a battery of response fixtures — valid, subtly wrong (out-of-range deltas → clamped), structurally wrong (unknown effects → dropped), hostile (attempts to reference absent colonists, oversized text, effect floods) — asserting exact validator outcomes and journal records.
- **Canonical scenario fixtures:** the worked examples from `08` (the punch, the pass, the airstrike, free-drinks-forever) as recorded response fixtures run through the full pipeline: brief → (fixture response) → validation → apply → state assertions. These are the game's signature behaviors pinned as tests.
- **Prompt snapshot tests:** brief + context assembly produces stable prompts (diffs reviewed like goldens); guards against silent context bloat.
- **Failure-workflow tests:** mock validation errors, transport errors, and timeouts; assert exactly two automatic attempts, zero substitute narration/effects, persisted retry state, successful explicit retry, and correct journal/ai_log records.

## Layer 3 — Headless full-game harness (fast, no network)

A scripted player (random-ish policy + scripted free-text choices from a fixture bank) plays whole in-memory games with a **stub AI** (returns fixture responses):

- **Economy balance runs** (`src/headless/`, run by `npm test`): fixture/no AI with at least 250
  fixed seeds per survival strategy. The harness lives outside `src/sim/` because it reads
  `src/content/`; it drives the production reducers only (`runTick`, `runEndOfDay`,
  `replaceManagementPlan`, `openManagedDay`, `applyEconomyShove`) and checks invariants after every
  tick and close. Seeds are 1..250 (1..100 for deliberate failure); percentiles are nearest-rank
  and "closing cash" is pooled over every (seed, day) close. The committed evidence is
  `src/headless/reports/economy-balance.json`; re-bless deliberately with
  `UPDATE_GOLDEN=1 npx vitest run src/headless` and review the diff. A deliberately broken tuning
  fixture proves every gate can fail. Since Phase 3 Step 5 (2026-12-24) every gate runs for two cast
  sources — the 5-colonist starter cast and one rolled 25-colonist cast per seed
  (`rolledCast`, `ROLLED_TUNING`) — and the report has a block per source; for rolled casts the
  price-response gate counts arrival attempts (admitted plus turned away) because 12 seats truncate
  admissions. Thresholds are identical for both sources. The
  initial Phase 2 acceptance gates are:
  - **Price response:** identical states at 0.75×, 1.0×, and 1.5× reference prices produce strictly
    descending aggregate arrivals and orders over the fixed sample. Orders differ by at least 15%
    at each adjacent step; arrivals by at least 15% from 1.0× to 1.5× (the 0.75×→1.0× arrival
    step is capacity-limited and need only descend — revision dated 2026-12-08 in `06`, accepted
    by the keeper 2026-12-08).
  - **Deliberate failure:** prices at 2.5× reference with no restocking or correction bankrupt
    100/100 seeds between Days 8 and 24, with earlier insolvency warnings in every run.
  - **Competent survival:** reference prices and target-stock restocking survive 84 days for
    250/250 seeds; fifth-percentile closing cash is at least 50 scrip and stock is never negative.
  - **Adverse shove survival:** the competent policy receives simultaneous wage −0.30 for 14 days
    and supply-cost +0.30 for 10 days starting on Day 15, then another pair on Day 50. All 250 seeds
    survive 84 days, at least 95% finish nonnegative, and every temporary insolvency clears within
    14 days after the final shove expires.
  - **Generous viability:** prices at 0.80× reference with target-stock restocking survive 56 days
    for at least 245/250 seeds.
- **Pacing runs:** beat-budget distribution over many evenings; spotlight rotation actually rotates.
- **Phase 3 colony gates** (network-free, fixture AI):
  - **Economy:** all five Phase 2 gates still pass for the starter cast and also for rolled
    25-colonist casts (one cast per seed); for those casts the price-response gate counts arrival
    attempts (admitted plus turned away). Tuning moves data only; a gate revision needs evidence in
    `06` and here plus keeper acceptance.
  - **30-day colony run** over ≥ 20 seeds: every AI task prompt stays within `PROMPT_BUDGET_CHARS`;
    after the first compression night every diary is ≤ 800 words; an importance-5 memory from day 2
    is still in hot context on day 30; an importance-1 memory from day 2 is out of hot context by
    day 9; bio facts never exceed 8; a colonist is featured on consecutive days at most half as
    often as in a uniform-casting control over the same 20 seeds; unprompted actions 7 and 8 in one
    evening are declined with zero AI calls; two runs from one seed produce identical journals.
  - **Performance** (generous ceilings): `advance` median < 50 ms and p95 < 150 ms with 25
    colonists; `GET /api/games/:id` < 200 ms on day 30.
  - **Generation:** 20 consecutive seeds roll valid archetype sets and run through fixture
    generation to an active game. The live counterpart (Layer 4) is keeper-run.
- **Persistence crash tests:** kill/reload mid-tick and mid-pending-beat; assert resumed state (the `10` transaction guarantees, actually exercised).
- **Migration tests:** open checked-in fixture DBs from prior schema versions; migrate; preserve games/colonists/journal/RNG, verify the per-game version matches the ledger, then play a day. All prior-phase fixtures (`phase0.db`, `phase1.db`, and since Phase 3 Step 11 the schema-10 `phase2.db`) also play, close, manage, reopen, and are force-finished (`fixtureCompat.test.ts`).
- **Crash matrix (Phase 2 Step 10, extended in Phase 3 Step 11; `crashMatrix.test.ts`):** a state-driven script plays whole economic days; one injected failure per transaction seam (mid-tick sale, plan, open/restock receipt, close/ledger, payday, insolvency start, bankruptcy, summary before/after the AI call), then reopen-and-resume must equal an uninterrupted run, journals stay append-only, and ledgers/receipts/upkeep/wages/endings/summaries each occur at most once.

## Layer 4 — Live model evals (slow, costs money, run deliberately)

Not CI — a `npm run evals` harness against real endpoints, run before releases and when prompts/models change:

- **Contract compliance rate:** per task × model: % valid on first attempt, after retry (target: >95% first-pass with structured-output mode; tracked over time in a simple report).
- **Scenario judgment set:** ~20 canonical briefs (incl. tone-boundary probes and deflection cases) with rubric-based checks — some automatable (stance correctness, effect plausibility ranges), some human-reviewed side-by-side.
- **Cast suite (Phase 3):** `npm run evals -- --suite cast` generates 20 consecutive casts live; each must complete within the automatic retry ladder. Keeper-run at Phase 3 Step 12; costs money; never in CI.
- **Model qualification:** the same harness qualifies any new model/endpoint config before it's recommended — this is what keeps "model-agnostic" honest rather than aspirational.

## Layer 5 — Playtesting (human)

A one-page checklist per milestone: is an evening fun? does pacing drag? do consequences feel fair? do deflections break immersion? Findings land in `OPEN_QUESTIONS.md` or tuning data. The slice's exit criterion (Tier 1, `00`) is explicitly a playtest verdict, not a test suite.

## Tooling & discipline

- Vitest (or equivalent — locked in ADR-0001's stack) for layers 1–3; all runnable without network access in seconds via fixture AI; CI = layers 1–3 green.
- Fixtures are harvested from real `ai_log` records (a script promotes an interesting logged response into a fixture) — the debugging loop feeds the test suite.
- Coverage focus: sim reducer and validator at ~100%; UI tested lightly (render + interaction smoke) — the game logic lives server-side by design.

## Scope tiers

- **Slice:** layers 1–2 substantially, layer 3 crash tests, eval harness skeleton with the 4 canonical scenarios.
- **MVP:** all layers; economy balance runs gating release; model qualification report.
- **Future:** automated tone-regression evals, fuzzing the free-text pipeline with adversarial corpora.

## Assumptions

- Stub-AI harness (fixtures) is representative enough for pacing/economy work; live evals cover model behavior drift.

## Resolved (dated)

- 2026-07-20 — Golden journals stored in-repo: `src/sim/golden/evening-seed-1.json` (sim golden), plus vitest `toMatchSnapshot` files under `src/narrator/__snapshots__/` for prompt-assembly snapshots. Both re-blessed deliberately (`UPDATE_GOLDEN=1 npx vitest run` for the former; `vitest run -u` for the latter), diffs reviewed before committing.
- 2026-07-20 — Layer 4 eval harness implemented (`npm run evals`, `src/evals/`): the four canonical scenarios plus two tone-boundary probes (explicit-content, absurdist), reporting first-pass validity, after-retry validity, and stance correctness where docs/08 makes the right answer unambiguous. Full responses dumped per run for human review; not in CI. Fixture harvesting (`npm run harvest -- <ai_log id>`) promotes a real logged response into `src/narrator/fixtures/harvested/`.

- 2026-07-20 — Crash coverage injects failures at the former tick/beat transaction seam and before/during/after daily-summary AI work. HTTP tests explicitly close idle/all connections and SQLite, and repeatedly start/stop listeners to guard against CI open handles.
- 2026-08-08 — ADR-0007 replaces offline-degradation coverage with required-AI retry coverage. Fixture AI remains the network-free test double; it is not a playable runtime mode.
- 2026-12-08 — Phase 2 Step 11 added the layer-3 economy harness (`src/headless/`), the five
  balance gates, and the committed balance report; evidence and the one proposed gate revision are
  in `06`. The tuning moved two sim constants (`PURCHASE_PRICE_MIN`, the `ARRIVAL_PRICE_*` curve);
  no golden or prompt snapshot changed, one formula-table assertion in `tick.test.ts` moved with
  the floor.
- 2026-12-08 — Phase 2 Step 10 added the crash matrix and the Phase 1 migration fixture (see Layer 3 bullets above).
- 2026-08-08 — Phase 2 fixes the five economy acceptance gates above. They are initial tuning
  targets, not permission to weaken a failing assertion; evidence for any proposed range change
  must be documented in `06` and here before the test changes.

## Unresolved

- Rubric detail for human-reviewed evals (draft at slice time) — the automated stance-correctness check covers the unambiguous cases; nuanced prose-quality judgment is still human-reviewed from the eval run's dumped files.
- 2026-12-08 — Phase 3 Step 0 fixed the colony gates, performance ceilings, and the cast eval suite
  above. Golden and snapshot re-blessing continues to be deliberate: the sim golden moves in the
  off-screen-step step (mood values and the new journal entry only); prompt snapshots move in the
  hot-context/budget step; each re-bless lists every changed file and why. The migration corpus adds
  a schema-10 `phase2.db` in Phase 3 Step 11.
- 2026-12-24 — Phase 3 Step 6 shipped the cast eval suite (`src/evals/castSuite.ts`):
  `npm run evals -- --suite cast [--casts N]` (default 20) runs full 5-batch casts through the real
  ladder and reports first-pass validity, validity after retry, name-uniqueness rejections, and
  complete / all-distinct casts, dumping each batch response. It has **not** been run live (keeper-run
  at Step 12). Network-free coverage: batch validation, sequential lifecycle, crash seams
  (before/after batch commit, during and after finalize), the real two-attempt ladder with explicit
  retry, and 20 seeds to an active game.
- 2026-12-24 — Phase 3 Step 7 tests (network-free): `narrator/diary.test.ts` (eligibility, the
  line-validation ladder, split, idempotent apply, budgets), `orchestrator/diaries.test.ts` (atomic
  summary + diary + compression row, a 12-day run with one compression per overflowing diary, restart
  mid-compression and after apply identical to an uninterrupted run, failed → nightly reset → success,
  startup resumes only `pending`, old pending rows, diary absent from `GET /api/games/:id`, `/beat`,
  and the games list, diary only in the participant's prompt), and migration 013 in `store.test.ts`.
  Live evals were not run for the daily-summary change.
- 2026-12-24 — Phase 3 Step 11 implemented the colony run, the crash-matrix additions, and the
  `phase2.db` corpus entry (all network-free). `orchestrator/colonyRun.test.ts` plays 20 seeds
  (1–20) for 30 days through the real orchestrator with a deterministic fixture AI
  (`orchestrator/colonyHarness.ts`: schema-valid, budget-respecting cast batches, summaries with
  45-word diary lines, compressions, and unprompted resolutions that add three bio facts each) and
  asserts every gate above, plus the 25-colonist cast, 12-seat bound, append-only journal ids, and
  at-most-once cast batches/diary entries/compressions/fatigue lines. The uniform-casting control
  re-plays the same 20 seeds with `castParticipant` called without its spotlight argument (same
  single scheduler roll). The committed `orchestrator/reports/colony-30-day.json` records
  per-gate results (never wall-clock values); the test diffs against it and
  `UPDATE_GOLDEN=1 npx vitest run src/orchestrator/colonyRun.test.ts` re-blesses it deliberately.
  `crashMatrix.test.ts` gained Phase 3 seams: before/after batch commit, during/after finalize,
  the summary-with-diaries commit (failure before finalize, after the prepared commit, and a
  rolled-back success transaction), compression before/after apply, and unprompted create,
  fatigue-line, resolve-apply, and withdraw (rollbacks proved with SQLite abort triggers; a crash
  between create and resolve reverts to `awaiting_input` with the counter not refunded). Each
  injected failure → reopen → resume equals an uninterrupted run. `fixtureCompat.test.ts` runs the
  schema-10 `phase2.db` (mid-evening, pending-summary, and finished games) to the current schema,
  plays and closes days, resumes the pending summary once, and reopens.
- 2026-12-25 — Phase 4 Step 0 accepted the Phase 4 gates (`PHASE_4_IMPLEMENTATION_PLAN.md`, Contract 11):
  - **Economy gate 6 (colony-event survival)** with the real catalog (`06`); gates 1–5 run unchanged with
    no events, for both cast sources.
  - **30-day drama run** (network-free, ≥ 20 seeds, real orchestrator, fixture AI): evenings fire ≤
    their budget with a mean in [2.2, 3.6]; no decision beat on the tick after another; adjacent
    scheduler beats share a class in ≤ 25% of pairs; each of the five classes is ≥ 3% of beats; no
    follow-up lives past expiry, ≥ 50% of those scheduled by day 23 are consumed, the live count never
    exceeds 5; ≥ 90% of seeds see a colony event, with a `colony-news` beat on ≥ 80% of event days; a
    scripted romance sub-run reaches `lovers` and then `partners` 7+ days later, refusing an early
    step (`too_soon`) and a third party (`already_committed`); all prompts stay within
    `PROMPT_BUDGET_CHARS`; two runs from one seed give identical journals. Phase 3 colony gates and
    performance ceilings hold unchanged.
  - **Canonical fixtures grow monotonically** to the four Phase 1 scenarios plus six: the brawl window,
    the intervention, the missing crate, the company rep, the romance landing, and the supply ship.
  - **Layer 4.** `npm run evals -- --suite contract` reports first-pass and after-retry validity per
    task; the target is ≥ 95% first-pass for `narrate_beat` (all four variants), `resolve_player_action`,
    `daily_summary`, and `draft_player_backstory`. Keeper-run at Step 11; costs money; never in CI.
  - **Goldens.** The sim golden moves only if a step changes starter-evening output (it should not); each
    re-bless lists the files and why. The migration corpus adds a schema-13 `phase3.db` in Step 10.
- 2026-12-25 — Phase 4 Step 5 added the scheduler tests and the pacing gates that are reachable
  before colony events exist. `narrator/scheduler.test.ts` pins budget mapping at 0.25/0.75, each
  guard in order with its draw count, the fire probability and tick-8 guarantee, cooldown, class
  repeat, seed recency, once-per-evening, follow-up eligibility, and the window downgrade.
  `orchestrator/beats.test.ts` covers legacy-row handling, atomic consumption, and a restart at every
  tick. `colonyRun.test.ts` asserts the Contract 11(b) pacing bullets over the same 20×30-day run
  (budget honored, mean 2.2–3.6, no decision-after-decision, ≤ 25% same-class neighbors, each live
  class ≥ 3%, follow-ups inside their window, live count ≤ 5, ≥ 50% consumed). The `colony_event`
  class share and the colony-event bullets arrive with Step 7. The colony fixture AI now schedules a
  follow-up on about a third of resolutions so those bullets are exercised. **Scope note:** the
  Phase 3 spotlight gate now excludes follow-up beats from its consecutive-day count, because a
  follow-up's participants are fixed by the thread rather than drawn by casting; the control still
  swaps only the spotlight weights (`castParticipant` and `castPair`, relationships kept). The
  ratio is 0.493 against the 0.5 limit, deliberately re-blessed in `colony-30-day.json`.
  Canonical fixtures **the missing crate** and **the company rep** live in
  `orchestrator/schedulerFixtures.test.ts`.
- 2026-12-25 — Phase 4 Step 6 added the romance tests. `sim/relationships.test.ts` pins every
  `relationship_step` gate at its boundary (keeper pair uses only the colonist→player edge; colonist pairs
  need both; missing edge reads 0/0), one partner at a time including the keeper, `too_soon`, derived
  estrangement and its stickiness, the rivals exit, `kindSinceDay` stamping, and a scripted
  `neutral → lovers → partners → estranged` arc. `sim/effects.test.ts` asserts a refused step journals
  no `effect_applied`; `narrator/validate.test.ts` covers the validator rules; `shared/effects.test.ts`
  holds the `oneOf` parity entry and old-row readability. The canonical fixture **the romance landing**
  lives in `orchestrator/romanceFixtures.test.ts`. Also hardened `server/app.test.ts`, whose Step 5-era
  assumptions (a decision beat always opens as `awaiting_input`; no beat on the last tick) made it flaky
  (about 1 run in 8).

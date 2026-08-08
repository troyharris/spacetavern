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

- **Economy balance runs:** hundreds of simulated weeks across strategies (greedy prices, generous, neglectful); assert bankruptcy happens when it should and not when it shouldn't (anti-death-spiral targets from `06`).
- **Pacing runs:** beat-budget distribution over many evenings; spotlight rotation actually rotates.
- **Persistence crash tests:** kill/reload mid-tick and mid-pending-beat; assert resumed state (the `10` transaction guarantees, actually exercised).
- **Migration tests:** open checked-in fixture DBs from prior schema versions; migrate; preserve games/colonists/journal/RNG, verify the per-game version matches the ledger, then play a day.

## Layer 4 — Live model evals (slow, costs money, run deliberately)

Not CI — a `npm run evals` harness against real endpoints, run before releases and when prompts/models change:

- **Contract compliance rate:** per task × model: % valid on first attempt, after retry (target: >95% first-pass with structured-output mode; tracked over time in a simple report).
- **Scenario judgment set:** ~20 canonical briefs (incl. tone-boundary probes and deflection cases) with rubric-based checks — some automatable (stance correctness, effect plausibility ranges), some human-reviewed side-by-side.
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

## Unresolved

- Rubric detail for human-reviewed evals (draft at slice time) — the automated stance-correctness check covers the unambiguous cases; nuanced prose-quality judgment is still human-reviewed from the eval run's dumped files.

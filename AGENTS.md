# Space Tavern Agent Guide

Space Tavern is a local-first, text-first tavern simulation set on a remote space colony. The
deterministic simulation owns the world; AI narrates events and may propose only bounded,
validated effects. SQLite is the continuously persisted world: there is no save/load or undo.

This file is the operational guide for coding agents. The numbered documents in `docs/` and the
accepted ADRs remain the product and architecture specification.

## Start Here

Before changing behavior, read the documents that own it:

- `docs/15-IMPLEMENTATION_ROADMAP.md` — phase order, current work, and exit gates
- `docs/14-MVP_SCOPE.md` — binding in/out lists for the slice and MVP
- `docs/11-TECHNICAL_ARCHITECTURE.md` — module boundaries and runtime protocols
- `docs/03-SIMULATION_SPEC.md` — deterministic simulation rules
- `docs/09-AI_CONTRACTS.md` — task schemas, effect vocabulary, validation, and retry workflows
- `docs/10-DATA_MODEL.md` — persistence and transaction rules
- `docs/13-TEST_STRATEGY.md` — required test layers and golden discipline
- `docs/01-DESIGN_PILLARS.md` — tie-breakers when multiple designs seem reasonable
- `docs/decisions/` — accepted, binding architectural decisions
- `docs/GLOSSARY.md` — canonical domain language
- `docs/OPEN_QUESTIONS.md` — assumptions that are not decisions yet

Read the more specific numbered spec for any system you touch. Do not infer a decision from an
unresolved question. When implementation and documentation disagree, stop and flag the conflict
instead of silently choosing one.

## Commands

Requires Node.js 20 or newer.

```sh
npm install
npm run dev:server       # API at http://localhost:3210
npm run dev:ui           # UI at http://localhost:5173; proxies /api to :3210
npm start                # build and serve at http://localhost:3210
npm test                 # network-free Vitest layers 1-3 (fixture AI)
npm run lint
npm run typecheck
npm run build
npm run ci               # lint + typecheck + tests + build; the CI contract
npm run evals            # live model calls; costs money; never part of CI
npm run harvest -- <ai_log-id>
```

Golden updates are deliberate review operations, not routine fixes:

```sh
UPDATE_GOLDEN=1 npx vitest run  # update sim golden journals
npx vitest run -u               # update prompt snapshots
```

Always inspect and explain golden/snapshot diffs before committing them. Never re-bless a golden
only to make a failing test pass.

## Dependency and Module Boundaries

The intended dependency flow is:

```text
ui -> shared <- server -> orchestrator -> {sim, narrator, store}
                                      narrator -> ai
```

- `src/sim/`: pure deterministic state transitions. It imports nothing outside itself, performs
  no I/O, never mutates input state, and never reads clocks, environment, database, or network.
  Every random decision uses the seeded, stream-split RNG and persists its position.
- `src/narrator/`: assembles briefs/prompts and validates model responses into allowed actions.
  It owns AI task contracts and the versioned effect vocabulary.
- `src/ai/`: thin OpenAI-compatible transport only. It knows no game rules.
- `src/store/`: SQLite access, transactions, repositories, migrations, journal, and AI logs. It
  contains no game logic.
- `src/orchestrator/`: coordinates ticks, pending beats, AI work, end-of-day, and persistence. It
  is the only database writer and should stay explicit and thin.
- `src/server/`: HTTP routes and static serving only; no game rules.
- `src/ui/`: renders committed server state and calls the typed API. Do not duplicate game rules
  client-side; UI code may import only from `src/shared/` outside its own directory.
- `src/shared/`: zod boundary schemas and inferred wire types. All untrusted inputs are validated
  here or by a task-specific narrator schema.
- `src/headless/`: network-free layer-3 economy harness and balance gates. It may import
  `sim`, `content`, and `shared`; nothing imports it. It drives production reducers only.
- `src/content/`: authored seeds, ambient templates, world bible, and tunable data. Put tuning
  values in data/constants, not inline in algorithms.

Only the server entrypoint should call the orchestrator's public API; lower-level modules never
import upward into it. ESLint enforces the most important import restrictions; treat a boundary
violation as an architecture bug, not something to suppress.

## Non-Negotiable Runtime Invariants

- The simulation is authoritative. All world-state changes pass through sim reducers.
- AI can propose only effects in the closed, versioned vocabulary. Unknown or illegal changes are
  rejected; numeric excesses are clamped and audited as specified in `docs/09-AI_CONTRACTS.md`.
- Absent capabilities are intentionally impossible. Do not add arbitrary state patches or special
  per-verb shortcuts around the effect vocabulary.
- One tick is one transaction. Commit sim changes and journal entries atomically, and render only
  committed state.
- AI/network calls always happen outside database transactions. Their validated effects land in a
  later transaction linked to the originating journal entry.
- Pending decision beats are persisted before waiting for input. Refresh, quit, and restart must
  resume the same committed moment.
- The journal is append-only. Never update or delete historical entries.
- Only the orchestrator writes world state. SQLite runs in WAL mode with one writer.
- AI is a required runtime dependency. Missing configuration fails startup. Exhausted calls apply
  no substitute narration or effects: the exact beat, player input, or closed day remains
  persisted behind an explicit retry control. Automatic retries stay bounded.
- No provider or model names may appear outside `config.example.json` or a game's `config.json`.
  Game code refers only to task and endpoint configuration keys.
- Every API, persistence, and AI boundary validates with the canonical zod schemas.

## Product and Narrative Rules

- Design pillars are tie-breakers: simulation truth, persistent consequences, a living room every
  tick, free-text agency, a legible small-number economy, and solo-maintainer clarity.
- A tick must never feel empty. Ambient arrivals, departures, orders, and flavor are authored
  content and require no AI call; narrated drama remains paced and scarce.
- Free-text actions are answered in fiction. Possible actions are played honestly; oversized but
  plausible actions may be reframed; impossible or out-of-tone actions are deflected with zero
  mechanical effects. Never return an “invalid command” style response.
- Tone is restrained 1980s working-class science fiction: mature themes are allowed, explicit sex
  and gratuitous gore are not. The register is good television, not shock-driven grimdark.
- Keep the MVP text-only. Portraits, backdrops, death, departure, marriage, catastrophe, and other
  items in the scope out-lists remain out until the roadmap explicitly brings them in.
- Do not start a later phase before the previous phase's documented exit criteria pass. The slice's
  fun/playtest gate is real and cannot be replaced by a green automated suite.

## Change Discipline

- Preserve the user's unrelated working-tree changes. Inspect before editing and keep patches
  scoped to the task.
- A new runtime or development dependency requires a dated note in ADR-0001 or a new ADR. There are
  no “small” dependency exceptions.
- Every schema change requires a forward-only transactional migration in
  `src/store/migrations/`, registration in the migration index, and migration/persistence tests.
  Never rewrite an already-released migration.
- Extending an AI effect or task requires the schema, prompt, validator/rules, reducer/application,
  versioning, fixtures, and tests to advance together.
- Extend `src/shared/` schemas before or with API changes; update both server and UI consumers.
- Preserve journal and effect-version readability for old games. Infinite games must survive app
  upgrades.
- Resolved questions move from `docs/OPEN_QUESTIONS.md` into the owning spec with a dated note.
  Consequential choices get an ADR. Do not leave implementation-only decisions undocumented.
- Keep canonical fixtures; fixture coverage grows monotonically. Do not delete a scenario because a
  new implementation finds it inconvenient.
- Prefer direct, boring code and narrow interfaces over abstractions that add machinery. This is a
  one-human-plus-agents codebase.

## Testing Expectations

Tests are proportional to the changed boundary:

- Sim changes: reducer/unit tests, invariants, determinism, and golden-seed coverage where journal
  output changes.
- AI/narrator changes: valid, clamped, structurally invalid, and hostile response fixtures; prompt
  snapshots; bounded retry and persisted-failure behavior; exact applied-state and audit-journal
  assertions.
- Orchestrator/store changes: transaction, pending-beat, crash/reopen, journal, AI-log, and migration
  tests as applicable.
- Server/shared changes: request/response validation and route tests.
- UI changes: focused render/interaction smoke tests where practical, plus manual verification of
  the affected flow and accessibility behavior.
- Economy/scheduler changes: headless multi-day balance or pacing runs, not only isolated examples.

Run the narrowest relevant tests while iterating, then run `npm run ci` before handing off a
completed code change. Live evals are opt-in because they require an endpoint, incur cost, and are
not deterministic; run them only when explicitly appropriate for prompt/model qualification work.

## Definition of Done

A change is done when code, schemas, migrations, tests, fixtures, and owning docs agree; all
relevant network-free checks pass; continuous persistence and deterministic replay remain intact; and
the change stays inside the current roadmap phase and scope lists. Report any unrun live eval,
manual playtest, or unresolved product decision plainly.

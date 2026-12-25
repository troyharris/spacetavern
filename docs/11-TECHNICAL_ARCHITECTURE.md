# 11 — Technical Architecture

Status: Draft v0.1 (2026-07-19)

A local-first web app: one process serves the game to a browser at localhost. TypeScript end-to-end (`decisions/ADR-0001-technology-stack.md`). The architecture optimizes for pillar P6: a solo developer with AI coding agents must be able to hold the whole system in their head.

## System diagram

```
┌─────────────── Browser (localhost) ───────────────┐
│  React UI — evening log, roster, ledger, input    │
└───────────────────────┬───────────────────────────┘
                        │ HTTP + SSE (typed API, shared schemas)
┌───────────────────────┴───────────────────────────┐
│                 Node server (one process)          │
│                                                    │
│  orchestrator  — the ONLY writer; runs the tick    │
│      │            protocol, owns transactions      │
│  ┌───┴────┐  ┌──────────┐  ┌─────────┐  ┌───────┐ │
│  │ sim    │  │ narrator │  │ ai      │  │ store │ │
│  │ (pure) │  │ (briefs, │  │ client  │  │(SQLite│ │
│  │        │  │ prompts, │  │ (OpenAI-│  │ WAL)  │ │
│  │        │  │ validate)│  │ compat) │  │       │ │
│  └────────┘  └──────────┘  └────┬────┘  └───────┘ │
│  content/ — event seeds, templates, world bible,   │
│             tuning data (versioned data files)     │
└─────────────────────────────────┼──────────────────┘
                                  │ HTTPS
                    OpenAI-compatible endpoint(s)
                    (config: base URL + task→model map)
```

## Module boundaries (the rules that keep it maintainable)

- **`sim/`** — pure functions, zero I/O, zero imports from other modules. `(state, action, rng) → (state', journalEntries)`. The only module allowed to change world state, and it can't even persist it. Fully unit-testable in memory.
- **`narrator/`** — turns sim output into beat briefs and prompts; validates AI responses (schema → rules → clamps) into applicable actions. Imports sim _types_ only. Owns prompt templates and the effect vocabulary.
- **`ai/`** — one thin client speaking the OpenAI-compatible API; per-task config `{baseUrl, model, structuredOutputMode, timeout}`. Knows nothing about the game. The bounded same-model retry lives here; interpretation of failures lives in narrator/orchestrator.
- **`store/`** — SQLite access, transactions, migrations, journal/ai_log writers. No game logic.
- **`orchestrator/`** — the conductor: tick protocol (`02`), pending-beat lifecycle, end-of-day sequence, background tasks (diary compression). The only module that touches everything; kept thin and boring.
- **`server/`** — HTTP layer (routes, SSE for in-flight narration status), serves the built UI. No game logic.
- **`ui/`** — React app; renders committed state + streams; all mutations go through typed API calls. No game rules duplicated client-side.
- **`shared/`** — zod schemas + inferred types for state, effects, API. The single source of type truth; server validates everything at the boundary regardless of client.
- **`content/`** — authored data: event seeds, ambient templates, world bible, tuning values. Editable without touching code; versioned in git.

Dependency direction: `ui → shared ← server → orchestrator → {sim, narrator, store}`, `narrator → ai`. Nothing imports orchestrator; sim imports nothing.

## Key protocols

- **Tick:** UI posts `advance` → orchestrator runs the sim and deterministically prepares beat casting in memory → one transaction commits the tick snapshot/journal, beat brief or empty-room reschedule, and final RNG positions → only then does async narration begin; effects commit as a follow-up transaction linked in the journal.
- **Pending input:** decision beats persist as pending state (`10`); any later session (post-refresh, post-quit) resumes them identically.
- **End of day:** deterministic rollover, immutable ledger, warnings or bankruptcy, journal rows,
  and pending-summary work commit first; AI runs outside the transaction. Startup/repeated close
  requests resume the idempotent work until exactly one ledger and summary are committed. A finished
  game schedules no next beat but keeps a failed final summary retryable.
- **Between days:** one typed management mutation transactionally replaces the full menu plan. The
  open mutation atomically receives and charges its fixed quote before entering evening phase.
- **Cast generation (Phase 3):** `POST /api/games` writes the game (`status = 'generating'`), the player, rolled archetypes as five batch rows, and RNG positions in one transaction, returns `{ id }`, then runs the batches sequentially outside transactions, tracked in `inFlight.ts`. A single idempotent transaction finalizes the game. `GET /api/games/:id/setup` reports progress (and resumes a pending, not-in-flight batch); `POST /api/games/:id/setup/retry` retries a failed batch (409 if none failed); `GET /api/games/:id` answers 409 `game_generating` meanwhile.
- **Background maintenance:** diary compression is a durable queue (`pending_diary_compressions`), started after the daily summary completes, sequential per game, never blocking `openDay`; failures are reset to `pending` once per successful nightly close; the startup integrity check resumes only `pending` rows.
- **Required-AI failure mode:** configuration is validated before the database opens. If a configured model later fails, deterministic state remains committed but story progress pauses in a persisted retry state. A status chip and task-specific retry control make the failure explicit; no substitute prose is generated (ADR-0007).

## Configuration

One required config file + env for secrets: `{ endpoints: {default: {baseUrl, apiKey?}}, tasks: {narrate_beat: {model, endpoint?, structuredOutput?, timeoutMs?}, ...} }`. No model name appears anywhere outside config (core principle). A configured endpoint may be bearerless (for example, a local server); absence of an API key simply omits the header. Local endpoints (e.g. Ollama) are config-only.

## Failure handling (application level)

- AI failures: two bounded attempts, then a persisted player-triggered retry state (`09`).
- DB failures: fail loud and stop (the world's integrity outranks uptime); WAL + single-writer makes this rare.
- Crash recovery: transactions guarantee last-committed-tick consistency; startup integrity check verifies pending-beat coherence.
- Background tasks (diary compression) are queued in-DB, idempotent, retried nightly — never block play. Cast generation is story-bearing: it keeps explicit player retry (ADR-0007).

## Distribution & runtime

`npx`-style single command (or `npm i && npm start`) launches server + opens browser. Node LTS. DB and config live in a per-user data directory. No Docker requirement, no external services beyond the AI endpoint.

## Scope tiers

- **Slice:** all modules exist with narrow interfaces (walking skeleton), single endpoint config, SSE optional (polling acceptable).
- **MVP:** required-AI setup polish, retry/error UX, background task queue, packaged start command.
- **Future:** hostable multi-user variant (would add auth + per-user key handling — explicitly out of scope now), Tauri wrapper.

## Assumptions

- One Node process; no workers needed at this scale (25 colonists is small data).
- SSE (not WebSockets) suffices for the one-way narration stream.

## Unresolved

- Streaming narration post-slice: worth building once beats stream token-by-token, or does polling stay good enough through MVP?

## Resolved (dated)

- 2026-07-19 — Monorepo layout: single package (not npm workspaces), decided at Phase 0 scaffold. See `docs/OPEN_QUESTIONS.md` and ADR-0001's dated note.
- 2026-07-20 — API surface finalized for the slice: `GET/POST /api/games`, `GET /api/games/:id`, `POST /api/games/:id/{advance,respond,pass,retry-beat,close-day,open-day}`, `GET /api/games/:id/beat` (poll). See `src/shared/api.ts` (source of truth) and `src/server/app.ts`. The `retry-beat` endpoint was added by ADR-0007 on 2026-08-08.
- 2026-07-20 — Narration lands via polling, not SSE (both were allowed — "SSE optional (polling acceptable)"). The UI polls `GET /api/games/:id/beat` every ~800ms while a beat is `narrating`/`resolving` (`src/ui/Bar.tsx`); the async work itself runs via an in-memory tracked-promise map (`src/orchestrator/inFlight.ts`) so a poll never double-fires an AI call, and a crash/restart's "nothing in flight" is exactly the signal the startup integrity check needs.
- 2026-07-20 — Tick-time beat preparation and durable daily summaries use the atomic/resumable protocols above; failure-injection tests cover rollback, post-commit recovery, AI-call failure, and pre-finalization failure.
- 2026-08-08 — ADR-0007 removes runtime fallback/offline play. Missing configuration fails startup; exhausted calls persist explicit retry states without narration or effects.
- 2026-08-08 — Phase 2 extends the typed API with `PUT /api/games/:id/management`, whose body is
  `{ items: [{ itemKey, price, restockQuantity }] }`. It requires exactly one line for each known
  item, rejects missing/duplicate/unknown lines, replaces the whole plan, and is valid only for an
  active closed game with a completed summary. Unchanged requests are idempotent. Game views add
  `game.status`, `game.finishedReason`, and `game.finishedDay`; `menu[]` entries expose `key`, `name`,
  `displayOrder`, `unitCost`, `referencePrice`, `price`, `stock`, `pendingRestock`, and
  `restockUnitCost`; `economy` exposes `wageIndex`, `supplyCostIndex`, and `nextPaydayDay`; the latest
  `ledger` exposes all raw fields plus `grossMargin` and `cashMovement`; `insolvency` exposes
  `sinceDay` and `recoveryDaysRemaining` or is null; and `ending` exposes reason, day, and authored
  player-facing text or is null. Game-list rows add `status`. Canonical shared Zod schemas validate
  every request and response at server and UI boundaries.
- 2026-12-08 — Phase 3 Step 0 accepted these API and runtime additions (`PHASE_3_IMPLEMENTATION_PLAN.md`):
  - `POST /api/games/:id/act`, `GET /api/games/:id/setup`, `POST /api/games/:id/setup/retry`,
    `GET /api/games/:id/personnel`, `GET /api/games/:id/journal?day=N` (shapes in `08`, above, and
    `12`). All validate through shared zod schemas at both ends.
  - **Personnel** returns per colonist `id, name, age, pronouns, job, traits, status, present,
moodWord, bioFacts, backstory, relationshipToKeeper { kind, word }, lastSeenDay, portraitRef:
null`. It never returns cash, mood number, affinity number, memories, or diary text; it is
    read-only and available for active and finished games. `moodWord` and `affinityWord` live in
    `content/glimpses.ts`.
  - **Bounded journal.** `GET /api/games/:id` returns only player-facing journal lines with `day ≥
game.day − 1`; `GET /api/games/:id/journal?day=N` returns one day's lines; the log's "Earlier
    days" control prepends them. `findLatestDaySummary` becomes a typed repository query.
  - **Config.** `generate_colonist` (strong tier, 60 s) and `compress_diary` (cheap tier, 60 s)
    join the required startup task list (`src/server/index.ts`, `config.example.json`), making five
    required tasks. Model names appear only in config files.
  - **Module placement.** `rollCastArchetypes` is pure sim (`sim/cast.ts`); roster data is passed in
    from `content/cast-roster.ts`. `buildDaySlice`, prompt budgets, and diary eligibility live in the
    narrator. The new background runners live in the orchestrator. The dependency direction is
    unchanged and `sim/` still imports nothing.
  - **Performance ceilings** (generous, to avoid flakes): `advance` median < 50 ms and p95 < 150 ms
    with 25 colonists; `GET /api/games/:id` < 200 ms on day 30.

- 2026-12-24 — Phase 3 Step 6 implemented the cast-generation lifecycle as described above.
  `orchestrator/castGeneration.ts` runs the batches; `inFlight.ts` tracks one runner per game.
  `GET /setup`, `POST /games`, and the startup integrity check all call `startCastGeneration`, which is a
  no-op while a runner is in flight or a batch is `failed`. `POST /api/games` no longer creates the
  starter cast over HTTP; `createNewGame` (starter cast) remains the test, dev, and golden path.
- 2026-12-24 — Phase 3 Step 7 implemented background diary compression (`orchestrator/diaryCompression.ts`,
  tracked in `inFlight.ts`): the runner starts after the summary-success transaction commits and is
  never awaited by `closeDay`/`openDay`. It drains `pending` rows oldest first, sequentially per game;
  a new start chains behind a running one so a row queued as it finishes is not stranded. A thrown
  error leaves the `pending` row as the crash signal. The startup integrity check starts the runner
  only when no daily summary is unfinished (a pending summary starts it itself on completion), and
  only `pending` rows run; `failed` rows wait for the next successful close.

- 2026-12-24 — Phase 3 Step 10 implemented `GET /personnel` and `GET /journal?day=N` and bounded the
  game payload. `GET /api/games/:id` returns player-facing journal lines with `day ≥ game.day − 1`
  via `listJournalSince` (type filter in SQL); `/journal?day=N` accepts an integer `1 ≤ N ≤ game.day`
  (else 400 `invalid day`) and returns that day's player-facing lines. `findLatestDaySummary` now
  calls `findDaySummaryText` (`json_extract` on `day_summary`, latest id wins). Personnel
  `lastSeenDay` is derived, with no new column or migration: the game's current day for a present
  colonist, otherwise the latest `colonist_arrived` journal day (`lastArrivalDays`), else null. The
  response schema is `.strict()` so a stray cash/mood/affinity/diary field fails the boundary. The
  shared journal index (`game_id, id`) is sufficient at day 30; no index migration was added.
- 2026-12-25 — Phase 4 Step 0 accepted these runtime and API additions (`PHASE_4_IMPLEMENTATION_PLAN.md`):
  - **Per-tick protocol.** `advance` runs the sim tick, then `planBeatForTick` (pure scheduler in
    `narrator/scheduler.ts`, rolls supplied by the caller, pacing data in `content/pacing.ts`), and one
    transaction commits the tick, the fired beat (status `narrating`, with class, mode, participants,
    brief, and follow-up link), any follow-up consumption, and RNG positions. `planEvening` draws the
    evening's beat budget at close, game creation, and cast finalize and creates no beat row. Narration
    starts only after commit and is tracked in `inFlight.ts`.
  - **Window/closing protocol.** A `window_open` beat does not block `advance`. Advancing with one open
    runs the tick, moves the beat to `closing`, and commits in one transaction; closing narration then
    starts after commit. `closeDay` with an open window answers `beat_pending` (defensive). Intervention
    reuses `POST /api/games/:id/act` and the existing resolution runner (`08`). `findLiveBeat` blocks on
    `narrating`, `opening_failed`, `awaiting_input`, `resolving`, `closing`, and `closing_failed`;
    `findOpenWindow` returns the open window. `POST /retry-beat` retries `opening_failed` and
    `closing_failed`. Crash recovery re-runs `narrating`/`closing` lazily, reverts `resolving` to
    `awaiting_input`, and waits for explicit retry on the two failed states.
  - **API.** `pendingBeatView` gains `mode` and the three new statuses; `GET /api/games/:id` and
    `GET /beat` return the live beat, otherwise the open window. The game view gains
    `colonyBulletin: { headline, effects } | null`. New route `POST /api/backstory/draft { playerName,
concept }` → 200 `{ backstory }` or 502 `{ error: 'ai_unavailable' }`, validated by shared schemas.
  - **Config.** `draft_player_backstory` joins the required startup task list and `config.example.json`
    (six required tasks). Model names stay in config files only.
  - **Module placement** is unchanged: the colony catalog and seeds are content passed in as data; the
    sim imports nothing.

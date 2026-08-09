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
- **Required-AI failure mode:** configuration is validated before the database opens. If a configured model later fails, deterministic state remains committed but story progress pauses in a persisted retry state. A status chip and task-specific retry control make the failure explicit; no substitute prose is generated (ADR-0007).

## Configuration

One required config file + env for secrets: `{ endpoints: {default: {baseUrl, apiKey?}}, tasks: {narrate_beat: {model, endpoint?, structuredOutput?, timeoutMs?}, ...} }`. No model name appears anywhere outside config (core principle). A configured endpoint may be bearerless (for example, a local server); absence of an API key simply omits the header. Local endpoints (e.g. Ollama) are config-only.

## Failure handling (application level)

- AI failures: two bounded attempts, then a persisted player-triggered retry state (`09`).
- DB failures: fail loud and stop (the world's integrity outranks uptime); WAL + single-writer makes this rare.
- Crash recovery: transactions guarantee last-committed-tick consistency; startup integrity check verifies pending-beat coherence.
- Background tasks (diary compression) are queued in-DB, idempotent, retried nightly — never block play.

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

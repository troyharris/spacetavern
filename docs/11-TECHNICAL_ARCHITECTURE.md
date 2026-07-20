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
- **`narrator/`** — turns sim output into beat briefs and prompts; validates AI responses (schema → rules → clamps) into applicable actions. Imports sim *types* only. Owns prompt templates and the effect vocabulary.
- **`ai/`** — one thin client speaking the OpenAI-compatible API; per-task config `{baseUrl, model, structuredOutputMode, timeout, fallback}`. Knows nothing about the game. Retry ladder lives here; interpretation of failures lives in narrator/orchestrator.
- **`store/`** — SQLite access, transactions, migrations, journal/ai_log writers. No game logic.
- **`orchestrator/`** — the conductor: tick protocol (`02`), pending-beat lifecycle, end-of-day sequence, background tasks (diary compression). The only module that touches everything; kept thin and boring.
- **`server/`** — HTTP layer (routes, SSE for in-flight narration status), serves the built UI. No game logic.
- **`ui/`** — React app; renders committed state + streams; all mutations go through typed API calls. No game rules duplicated client-side.
- **`shared/`** — zod schemas + inferred types for state, effects, API. The single source of type truth; server validates everything at the boundary regardless of client.
- **`content/`** — authored data: event seeds, ambient templates, world bible, tuning values. Editable without touching code; versioned in git.

Dependency direction: `ui → shared ← server → orchestrator → {sim, narrator, store}`, `narrator → ai`. Nothing imports orchestrator; sim imports nothing.

## Key protocols

- **Tick:** UI posts `advance` → orchestrator runs sim step in memory → commits transaction → if a beat needs narration, responds with committed sim results + `beat_pending`; narration proceeds async and lands via SSE; effects commit as a follow-up transaction linked in the journal.
- **Pending input:** decision beats persist as pending state (`10`); any later session (post-refresh, post-quit) resumes them identically.
- **Offline/AI-down mode:** the app runs fully without an endpoint — ambient play, ledger, summaries via deterministic fallbacks; beats downgrade per `09`. A status chip in the UI shows degraded narration. This is a first-class mode (used by tests and demos), not an error page.

## Configuration

One config file + env for secrets: `{ endpoints: {default: {baseUrl, apiKey}}, tasks: {narrate_beat: {model, endpoint?, fallbackModel?}, ...}, game: {tuning overrides} }`. No model name appears anywhere outside config (core principle). Sensible defaults ship for OpenAI and OpenRouter shapes; local endpoints (e.g. Ollama) are config-only.

## Failure handling (application level)

- AI failures: ladder + degradation in `09`; never blocks a tick.
- DB failures: fail loud and stop (the world's integrity outranks uptime); WAL + single-writer makes this rare.
- Crash recovery: transactions guarantee last-committed-tick consistency; startup integrity check verifies pending-beat coherence.
- Background tasks (diary compression) are queued in-DB, idempotent, retried nightly — never block play.

## Distribution & runtime

`npx`-style single command (or `npm i && npm start`) launches server + opens browser. Node LTS. DB and config live in a per-user data directory. No Docker requirement, no external services beyond the AI endpoint.

## Scope tiers

- **Slice:** all modules exist with narrow interfaces (walking skeleton), single endpoint config, SSE optional (polling acceptable).
- **MVP:** fallback models, offline mode polish, background task queue, packaged start command.
- **Future:** hostable multi-user variant (would add auth + per-user key handling — explicitly out of scope now), Tauri wrapper.

## Assumptions

- One Node process; no workers needed at this scale (25 colonists is small data).
- SSE (not WebSockets) suffices for the one-way narration stream.

## Unresolved

- Exact API surface (finalized alongside slice implementation).

## Resolved (dated)

- 2026-07-19 — Monorepo layout: single package (not npm workspaces), decided at Phase 0 scaffold. See `docs/OPEN_QUESTIONS.md` and ADR-0001's dated note.

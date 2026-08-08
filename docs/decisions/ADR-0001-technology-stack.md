# ADR-0001 — Technology Stack

Status: Accepted · 2026-07-19

## Context

Solo developer building a local-first, text-heavy browser game, working heavily with AI coding agents. The stack must maximize agent effectiveness (mainstream, well-documented, strongly typed), support a pure deterministic sim core, a local server with SQLite, and a browser UI — with minimal operational surface (core principle: clarity and maintainability for a solo dev; pillar P6).

## Decision

**TypeScript end-to-end.**

- **Runtime:** Node.js (current LTS)
- **Database:** SQLite in WAL mode via a synchronous driver (`better-sqlite3` class; exact package pinned at Phase 0)
- **Server:** minimal HTTP framework (Express-class; kept thin — no game logic in routes) + SSE for narration streaming
- **Frontend:** **React** with Vite tooling
- **Schema/validation:** zod as the single source of type truth in `shared/`, inferred static types throughout
- **Testing:** Vitest for all offline layers
- **Formatting/linting:** Prettier + ESLint, default-ish configs

## Alternatives considered

- **Python backend (FastAPI) + TS frontend** — fine sim ergonomics, but splits the codebase into two languages, halving shared types and doubling the agent context burden. Rejected.
- **Svelte/SolidJS frontend** — genuinely nice for this UI shape, but React's training-corpus depth and ecosystem make it the safer choice for agent-driven maintenance; the UI layer is deliberately thin either way. Rejected in favor of React.
- **Next.js / full-stack frameworks** — server components and framework conventions add magic where we want explicitness; we're serving one SPA and an API from one process. Rejected.
- **Tauri/Electron desktop packaging** — heavier build/distribution machinery; localhost browser is sufficient and simpler. Deferred (revisitable post-MVP without architectural change).
- **Postgres / embedded document DBs** — operational overkill vs. SQLite's one-file world, which also _is_ the persistence story (ADR-0003). Rejected.

## Consequences

- One language, one process, one file of state: the smallest honest surface for a solo dev + agents.
- Shared zod schemas give end-to-end type safety and double as the AI-contract validators (`09`).
- Synchronous SQLite driver pairs naturally with the one-tick-one-transaction discipline (`10`).
- React commits us to its ecosystem weight; mitigated by keeping all game logic server-side and the UI thin.
- Node LTS + browser is the only runtime requirement for players; no Docker, no services.
- Exact package versions are pinned at Phase 0 scaffold time; adding any further dependency requires a note here or a new ADR (pillar P6).

## Dated notes

- 2026-07-19 — Phase 0 scaffold: pinned `express`, `better-sqlite3`, `zod`, `react`, `react-dom`
  (+ dev tooling: `vite`, `vitest`, `tsx`, `eslint`/`typescript-eslint`, `prettier`); single-package
  layout (see `docs/11` monorepo-layout resolution).

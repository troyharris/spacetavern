# Space Tavern

One paragraph: local-first, AI-narrated tavern sim on a space colony; deterministic sim is
authoritative, AI proposes bounded effects; SQLite DB is the world (no save/load).

## Commands

npm run dev:server + npm run dev:ui (two terminals; UI on :5173 proxies to :3210) ·
npm start (build + serve) · npm test · npm run ci (what CI runs) ·
UPDATE_GOLDEN=1 npx vitest run (re-bless goldens — review the diff before committing) ·
npm run evals (layer 4, live model calls, costs money, not in CI) ·
npm run harvest -- <ai_log id> (promote a logged AI response into a fixture)

## Architecture rules (violations are bugs)

- Dependency direction: ui → shared ← server → orchestrator → {sim, narrator, store}; narrator → ai.
  Nothing imports orchestrator; **sim imports nothing** (ESLint enforces this).
- sim/ is pure: zero I/O, never mutates input state, all randomness via the streamed seeded RNG,
  never reads clock/env/network.
- One tick = one transaction. Only the orchestrator writes to the DB. AI calls happen OUTSIDE
  transactions (async, tracked via src/orchestrator/inFlight.ts; polled by the UI).
- Journal is append-only; RNG positions persist in the snapshot so quit/reopen resumes identically.
- All boundaries validate through the zod schemas in src/shared/.
- No model or provider names anywhere outside config files (config.example.json, a game's
  config.json).

## Docs are the spec

docs/15 roadmap (current phase) · docs/11 architecture · docs/03 sim · docs/10 data model ·
docs/09 AI contracts · docs/13 test strategy · docs/01 pillars (tie-breakers) ·
docs/decisions/ ADRs (binding). When code and docs disagree, stop and flag it.

## Process rules (from docs/15 cross-phase rules)

- New dependency ⇒ dated note in ADR-0001 (or a new ADR). No exceptions.
- Every schema change ships a forward-only migration in src/store/migrations/.
- Golden tests are re-blessed deliberately (review diff), never blindly.
- Resolved open questions move from docs/OPEN_QUESTIONS.md into the owning spec with a dated note.

# Open Questions & Deferred Ideas

A living document — edit freely, triage at every phase boundary (`15-IMPLEMENTATION_ROADMAP.md`). When a question is resolved, move the answer into the owning spec (with a dated note here) or write an ADR if it's consequential. Numbered specs stay stable; this file churns.

## Open questions (owning doc in parentheses)

### Design

- [ ] MVP colony flavor: one authored setting or light seeded variation? (`00`, `14`)

### Technical

- [ ] Structured output: explicit per-endpoint config vs. capability detection (leaning: explicit config). (`09`)
- [ ] Streaming narration post-slice: worth it once beats stream token-by-token, or does polling stay good enough through MVP? (`09`, `11`)

### Tuning (expected to be resolved by slice/Phase-2 iteration, not debate)

- None open.

## Deferred ideas (parking lot — no commitment implied)

- Generative portrait pipeline (ADR-0006 records the deferral and revisit criteria)
- Player stat block (mood/health/fatigue for the bartender)
- Multi-turn conversations inside a beat
- Player-configurable tone (grim ↔ light)
- Colonist credit tabs; food & lodging; smuggled goods; company contracts
- Colony population growth; children; multi-generation play
- Festivals, karaoke night, jukebox with era-appropriate track names
- Rumor propagation system (colonists learn things secondhand, wrongly)
- Weather/season modifiers on the colony
- Hostable multi-user deployment; mod support / event-pack format
- Ambient audio design; CRT shader toggle
- In-app game export/import
- Localization

## Resolved (dated)

- 2026-07-19 — Twelve interview decisions locked; see `decisions/` ADRs 0001–0006. Notables: sim-authoritative constrained effects (ADR-0002), continuous persistence/no save-scumming (ADR-0003), OpenAI-compatible provider boundary (ADR-0004), quality-first tiering (ADR-0005), text-only MVP/portraits deferred (ADR-0006), bankruptcy-only MVP ending (`06`, `14`), slice = one evening/5 colonists (`14`).
- 2026-07-19 — Monorepo layout: single npm package, not workspaces (Phase 0 scaffold; see `11` and ADR-0001's dated note).
- 2026-07-20 — Currency name: **"scrip"**. Resolved during Phase 1 slice implementation (the purchase loop needed a word); centralized as `PLAYER_INPUT_MAX_CHARS`-style shared constant (`CURRENCY_NAME` in `content/tuning.ts`) so a future rename is one edit. Moved into `GLOSSARY.md` and `06-ECONOMY_SPEC.md`. Company name still open.
- 2026-07-20 — Slice ships polling, not SSE, for in-flight narration (docs/11 already allowed either — "SSE optional (polling acceptable)"). The UI polls `GET /api/games/:id/beat` every ~800ms while a beat is narrating/resolving. Noted in `11-TECHNICAL_ARCHITECTURE.md`; SSE remains a live option for streaming narration later, not a blocker.
- 2026-07-20 — `ai_log` stores full request/response JSON at slice (not template refs + variables) — a dated, deliberate call for this local single-player app, where the debugging/fixture-harvesting value outweighs the size cost. Noted in `10-DATA_MODEL.md`. Revisit if `ai_log` ever needs to be shared or exported.
- 2026-07-20 — Golden journals stored in-repo (not regenerated) — the sim golden fixture (`src/sim/golden/evening-seed-1.json`) and the narrator's prompt-assembly snapshots (vitest `toMatchSnapshot`, `src/narrator/__snapshots__/`) both live in-repo, re-blessed deliberately. Noted in `13-TEST_STRATEGY.md`.
- 2026-08-08 — AI is a required runtime dependency (ADR-0007). Runtime fallback models, template beat/resolution prose, deterministic daily-summary substitutes, and offline play are removed. Each task has one same-model retry; terminal failure preserves explicit player-retry state.
- 2026-08-08 — Phase 1 closed on the eight-tick evening (16:00–24:00); see `02` and
  `playtests/PHASE_1_CLOSEOUT.md`.
- 2026-08-08 — Phase 1 finalized the generic persistence split: hot authoritative/query fields
  are relational; bounded structured content and audit payloads use JSON. Phase 2 subsequently
  applied that policy to the exact economy columns and migrations recorded in `10`.
- 2026-08-08 — Phase 2 Step 0 accepted the between-days-only management flow; demand, arrival,
  item-choice, accounting, payday, shove, and insolvency formulas and initial tuning; migrations
  007–010 and the Phase 1 compatibility backfill; the typed journal/API/UI contracts; and five
  measurable balance gates. These decisions are published in `02`, `03`, `04`, `06`, `09`, `10`,
  `11`, `12`, and `13`; the accepted session plan is `PHASE_2_IMPLEMENTATION_PLAN.md`.
- 2026-12-08 — Phase 3 Step 0 resolved five questions, moved into their owning specs: diaries are hidden from the player (`05`, `12`); colonist↔colonist `friends`/`rivals` kinds are symmetric, with hysteresis (`05`); the unprompted soft cap is an authored fatigue line with no visible meter (`08`); there are no shift schedules, everyone is off-shift in the evening (`03`); the memory decay schedule is 60/30/14/7 days per point for importance 4/3/2/1 with importance 5 permanent (`05`). Also decided: 12 tavern seats (`03`), 5 sequential generation batches of 5 (`09`, `11`).
- 2026-12-25 — Phase 4 Step 0 resolved six questions, moved into their owning specs (`PHASE_4_IMPLEMENTATION_PLAN.md`): decision beats have **no timeout** and wait indefinitely (`08`); global colony events are **news-only** — an authored bulletin plus a room-reaction beat, never a decision (`07`); the live follow-up cap is **5** (`07`, `09`); romance orientation is **narrator-implicit**, with no new colonist field (`04`, `05`); witness effects are **effect-driven only** (`03`); and the candidate-weight formula is fixed (`07`). Also decided: romance reaches `lovers` and `partners` via the gated `relationship_step` effect (`effects/v2`, `09`); marriage stays out.

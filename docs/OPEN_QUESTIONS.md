# Open Questions & Deferred Ideas

A living document — edit freely, triage at every phase boundary (`15-IMPLEMENTATION_ROADMAP.md`). When a question is resolved, move the answer into the owning spec (with a dated note here) or write an ADR if it's consequential. Numbered specs stay stable; this file churns.

## Open questions (owning doc in parentheses)

### Design

- [ ] Evening length: exactly how many ticks per evening, and what real-time session length are we targeting? (`02`) — current assumption: 8 ticks.
- [ ] Should decision beats time out (auto-"let it pass" after N ticks) or wait indefinitely? (`08`)
- [ ] Can the player change prices / order stock mid-evening, or between days only? (`02`, `06`) — current assumption: between days only.
- [ ] Player transparency: can the player read colonist diaries, or only bio facts + relationship kinds? (mystery vs. information) (`05`, `12`)
- [ ] Do global colony events demand immediate decisions at MVP, or are they news-only until post-MVP? (`07`)
- [ ] Cap on simultaneously live follow-ups (proposal: 5). (`07`)
- [ ] Romance orientation/preferences: explicit generated fields or narrator-implicit within tone rules? (`04`, `05`)
- [ ] Are `kind` threshold transitions symmetric (require both directions)? (`05`)
- [ ] How does the unprompted-action soft cap present in-fiction without feeling like a meter? (`08`)
- [ ] MVP colony flavor: one authored setting or light seeded variation? (`00`, `14`)

### Technical

- [ ] Structured output: explicit per-endpoint config vs. capability detection (leaning: explicit config). (`09`)
- [ ] Streaming narration post-slice: worth it once beats stream token-by-token, or does polling stay good enough through MVP? (`09`, `11`)
- [ ] JSON columns vs. relational columns final split (finalize at slice; bias: relational for hot sim queries). (`10`)
- [ ] Shift schedules: modeled at MVP, or all colonists off-shift in the evening? (`03`)
- [ ] Witness effects: how much is deterministic vs. effect-driven? (`03`)

### Tuning (expected to be resolved by slice/Phase-2 iteration, not debate)

- [ ] Arrival-score formula and coefficients. (`03`)
- [ ] Demand-curve shape. (`06`)
- [ ] Memory importance-decay schedule. (`05`)
- [ ] Candidate-weight formula for the scheduler. (`07`)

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

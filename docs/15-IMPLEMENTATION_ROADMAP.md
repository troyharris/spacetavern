# 15 — Implementation Roadmap

Status: Active v0.7 (Phases 1–3 complete; Phase 4 in progress)

Phases are sequential, each with a demoable outcome and explicit exit criteria. No phase starts until the previous phase's exit criteria pass. Estimates are deliberately omitted — phases are scoped by _doneness_, not dates; a solo dev with AI agents should treat each phase as a stretch of focused sessions.

## Phase 0 — Walking skeleton

Scaffold the real architecture at minimum width: repo, TypeScript config, module boundaries from `11` (sim/narrator/ai/store/orchestrator/server/ui/shared/content as folders with narrow interfaces), SQLite with migrations scaffold, one schema in `shared/`, CI running layer-1 tests, one end-to-end thread: click advance → sim tick (one colonist arrives) → journal row → line renders in the browser.

**Exit:** the thread works; quit/reopen resumes; golden-seed test exists; `npm start` works from a clean clone.

## Phase 1 — Vertical slice ("one good evening")

**Status: Complete — 2026-08-08.** See `playtests/PHASE_1_CLOSEOUT.md` for the accepted
human verdict, automated evidence, and disposition of the final playtest findings.

Everything in `14-MVP_SCOPE.md` Tier 1: the 5-colonist evening, ambient life, one narrated decision beat with the full contract and validation ladder, daily summary, terminal skin v0, required-AI retry workflows, canonical fixtures.

**Exit:** slice exit criteria from `14` — including the human one: an evening is actually fun. **Decision gate:** playtest verdict here can send us back to redesign pacing/loop before any breadth is built.

## Phase 2 — The business (economy + stakes)

**Status: Complete — 2026-12-08.** The contract and session boundaries are in
`PHASE_2_IMPLEMENTATION_PLAN.md`; implementation proceeds in order; the scheduler (Step 5) and romance arcs (Step 6) landed 2026-12-25. Steps 0–11 are complete (2026-12-08; Step 11 delivered the layer-3 balance harness and tuning); Step 12 closed the phase; the exit evidence is in `playtests/PHASE_2_CLOSEOUT.md`. **Phase 3 is next.**

Full economy loop from `06`: menu of 3, pricing, stock/restock, upkeep, paydays, wage/supply indices, between-days screen, ledger UI, insolvency → bankruptcy ending. Headless balance harness (layer 3) with anti-death-spiral runs.

**Exit:** balance runs green across strategies; a deliberate slumlord run goes bankrupt in-fiction with warnings; a competent run survives index shoves.

## Phase 3 — The colony (full cast + memory)

**Status: Complete — 2026-12-24.** Contracts and session boundaries are in `PHASE_3_IMPLEMENTATION_PLAN.md`; the exit evidence is in `playtests/PHASE_3_CLOSEOUT.md` (manual playtest keeper-reported passed; the live 20-cast eval is not yet run and is recorded there as pending). **Phase 4 is next.** One scheduled beat per evening stays; the full scheduler is Phase 4.

Cast generation task (25 colonists, validated), off-screen daily simulation, memory hierarchy in full (memories with decay, diaries, nightly lines, compression background task), personnel files UI, spotlight rotation, unprompted player actions with soft cap.

**Exit:** a 30-day headless game holds bounded prompt sizes and coherent hot context; generation passes validation across ≥20 consecutive casts; performance stays snappy.

## Phase 4 — The drama (full event system)

**Status: In progress — contract accepted 2026-12-25 (Step 0).** Contracts and session boundaries are in `PHASE_4_IMPLEMENTATION_PLAN.md`; implementation starts at Step 1 and proceeds in order. The Phase 3 live cast eval is still pending (keeper-run, recorded in `playtests/PHASE_3_CLOSEOUT.md`) and is not a Phase 4 prerequisite.

Complete taxonomy from `07`: global colony events with economy shoves, tavern decisions, colonist↔colonist beats with intervention windows, follow-ups, ~20 authored seeds, class mixing and pacing polish. Romance arcs to `partners`. AI-drafted backstories.

**Exit:** multi-evening playtests show arcs that continue and land; pacing distribution matches design; the four canonical scenarios plus 6 new ones pass as fixtures; eval harness reports ≥95% first-pass contract compliance on the qualified models.

## Phase 5 — MVP hardening & release

Required-AI setup/error polish, AI-status chip, accessibility baseline, settings screen, packaged start command, migration framework proven (ship one real migration), model qualification for ≥2 endpoint configs, docs for players (README: setup, keys, costs). Cut-check against `14`'s out-list.

**Exit:** MVP in/out lists satisfied exactly; layers 1–5 green; a stranger installs from README alone and plays three days.

— **MVP ships here.** —

## Post-MVP phases (ordered, revisitable)

**Phase 6 — Mortality.** Death/departure as high-tier contracts, funerals and grief modifiers, replacement colonist arrivals with vacancy hooks, colonist marriage. (The `04`/`05` machinery this needs is why it's one phase.)

**Phase 7 — Catastrophe & long arcs.** Colony-ending events (second ending), multi-day authored arcs, festivals, richer colony storylines.

**Phase 8 — The look.** Pixel-art backdrop pipeline (user-supplied art), portrait pool, then the generative portrait experiment (`decisions/ADR-0006`), audio.

## Cross-phase rules

- Golden tests re-blessed consciously at every phase; fixtures grow monotonically (nothing canonical gets deleted).
- Every phase that touches the schema ships its migration; fixture DBs from each phase join the migration test corpus.
- `OPEN_QUESTIONS.md` is triaged at each phase boundary; resolved items move into specs with a dated note; new ADRs written when phases force consequential choices.
- No new dependencies without an ADR note (pillar P6).

## Assumptions

- Solo developer + AI coding agents; phases sized to be individually abandonable-and-resumable.
- Playtesting recruits are informal (friends/online) until MVP.

## Resolved (dated)

- 2026-08-08 — Phase 1 playtests did not call for cast breadth before stakes. The documented
  order stands: Phase 2 economy next, then Phase 3 cast and memory breadth.
- 2026-12-08 — Phase 3 Step 0 published the accepted contracts into `03`–`05`, `06`–`14`, ADR-0005, and ADR-0007, and moved the resolved open questions out of `OPEN_QUESTIONS.md`. Phase 2's closeout (`playtests/PHASE_2_CLOSEOUT.md`, verdict Pass) is the entry gate.
- 2026-12-25 — Phase 4 Step 0 published the accepted contracts into `03`–`14`, the glossary, ADR-0005, and `OPEN_QUESTIONS.md` (six questions resolved). Phase 3's closeout (`playtests/PHASE_3_CLOSEOUT.md`, verdict Pass) is the entry gate.

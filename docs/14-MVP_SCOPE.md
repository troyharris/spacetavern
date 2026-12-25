# 14 — MVP Scope

Status: Draft v0.1 (2026-07-19)

Precise in/out lists for the two build targets. "Out" is as binding as "in": anything on an out-list needs an explicit scope decision to move. Tier definitions come from `00-PRODUCT_VISION.md`; phase ordering from `15-IMPLEMENTATION_ROADMAP.md`.

## Tier 1 — Vertical slice ("one good evening")

**Purpose:** prove the loop is fun and the AI contract holds before building breadth. Exit criterion: a stranger plays one evening and wants another; the four canonical fixtures pass; quit/reopen mid-beat resumes perfectly.

**Closed 2026-08-08:** the exit criterion passed. The accepted evidence and final finding
dispositions are recorded in `playtests/PHASE_1_CLOSEOUT.md`.

### In

- One evening (8 ticks), hand-authored cast of ~5 colonists
- Tick loop: arrivals, departures, purchases (1 drink, fixed price, infinite stock), mood drift
- Ambient template rendering — every tick shows life
- **One** narrated colonist↔player decision beat per evening (authored seeds), resolved from free text through the full contract: schema validation, clamps, effects, journal
- Daily summary (AI-required; persisted explicit retry on failure)
- Continuous persistence: quit/reopen anywhere, incl. mid-pending-beat
- Games list; new game with player name + backstory (write-your-own only)
- Terminal skin v0 (log, room panel, input, advance)
- Required AI configuration; beat, resolution, and summary failures preserve exact retryable work
- Test layers 1–2 + crash tests; eval skeleton

### Out (slice)

Economy dynamics (prices/stock/upkeep/paydays/indices), bankruptcy, colonist↔colonist beats, global events, unprompted free text, follow-ups, diaries/memory decay, cast generation, AI-drafted backstory, settings UI.

## Tier 2 — MVP release ("the game, honest and complete")

**Purpose:** the smallest thing worth calling the game: full cast, real economy with stakes, emergent drama, infinite continuable sandbox.

### In

- Generated cast of 25 (validated generation task) + player character
- Full economy: 3 drinks, pricing, stock/restock, upkeep, paydays, wage & supply indices, event shoves
- **Bankruptcy** (insolvency grace → game over) — the only ending
- Full event taxonomy: ambient, global colony events, tavern decisions, colonist↔player, colonist↔colonist with intervention windows; scheduler with pacing budget & spotlight rotation; follow-ups; ~20 authored seeds
- Unprompted player actions with soft cap; full deflection policy; AI-drafted backstory option
- Full relationship model (affinity + romance + kinds incl. player romance arcs up to `partners`), memories with decay, diaries with nightly lines + compression
- Multiple concurrent games; finished games browsable
- Per-task model config, required-AI setup/error polish, persisted retry controls, AI-status chip
- Full screen inventory (`12`); accessibility baseline
- Test layers 1–5; economy balance runs green; model qualification for ≥2 endpoint configs
- Packaged one-command start; migration framework proven by ≥1 real migration

### Out (MVP) — the discipline list

- **Deaths and departures** (and therefore replacement generation) — post-MVP Phase 5
- **Marriage** (player or colonist) — `partners` is the MVP ceiling; proposals post-MVP
- Colony catastrophes / second ending
- Portraits of any kind; pixel-art backdrops (art pipeline is future work)
- Player stat block (mood/health)
- Multi-turn conversations within a beat; streaming narration (unless trivial)
- Colonist credit tabs, food/lodging, smuggling
- Tone configuration; localization; mobile; hostable deployment; mod support
- In-app export/import of games

## Cut-line rationale (why these lines)

- **Death out of MVP:** death without funerals, grief webs, and replacements would be a stat change wearing a trench coat — worse than absence. It ships when it can matter (Phase 5).
- **Marriage out, romance in:** the arc machinery (romance scores, follow-ups, slow burn) is MVP; the ceremony is a content milestone that needs death/departure-grade event support.
- **Economy fully in:** bankruptcy is the only stake; a stakes-free MVP would misrepresent the game (interview decision: bankruptcy-only MVP).
- **25 colonists in:** the roster size is the fantasy; the off-screen/coarse split (`03`) is what makes it affordable, and MVP must prove that split works.

## Assumptions

- MVP is a public-enough release for feedback (itch/GitHub), not a commercial launch.

## Unresolved

- Whether MVP ships with one authored colony flavor or light seed variation (colony/company names).

## Resolved (dated)

- 2026-12-08 — Phase 3 Step 0 settled the MVP cast and memory scope (`PHASE_3_IMPLEMENTATION_PLAN.md`): 12 tavern seats, no shift schedules (everyone off-shift in the evening), a coarse off-screen daily step, `neutral`/`friends`/`rivals` kinds, memory decay, hidden diaries with nightly compression, spotlight rotation, unprompted actions with a 6-per-evening soft cap, and personnel files without diary text. One scheduled beat per evening remains until Phase 4. Legacy 5-colonist games stay at 5.
- 2026-12-25 — Phase 4 Step 0 settled the drama scope (`PHASE_4_IMPLEMENTATION_PLAN.md`): five scheduler classes with decision/autonomous/window modes; a 2–4 beat evening budget; 21 authored seeds plus two system seeds; follow-ups with a live cap of 5; authored colony events with fixed economy shoves, a bulletin, and a room-reaction beat; romance to `lovers` and `partners` (and `estranged`) via the gated `relationship_step` effect; and AI-drafted backstory. **Still out:** marriage, `family`, `set_flag`/health/injury/death/departure, AI-proposed economy shoves, decision variants owned by colony events, multi-day authored arcs, multi-turn beats, orientation fields, and the settings/qualification work of Phase 5.

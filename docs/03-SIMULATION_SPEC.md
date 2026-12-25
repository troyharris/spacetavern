# 03 — Simulation Spec

Status: Draft v0.1 (2026-07-19)

The simulation is a pure, deterministic, seeded state machine: `(state, action, rng) → (state', journal entries)`. It has no knowledge of AI, HTTP, or the UI. All randomness flows from a per-game seeded RNG so any bug is reproducible from the journal. (Pillar P1; `decisions/ADR-0002-simulation-authority.md`.)

## Time model

- Unit: the **tick** = one in-game hour, only during tavern open hours.
- Days advance after the last open hour via the end-of-day step.
- Calendar: simple day counter (Day 1, 2, …) with paydays on Days 7, 14, 21, and so on.
- Off-screen time (tavern closed) is not ticked hourly; it is folded into the end-of-day step.

## Two levels of simulation detail

**On-screen (in the tavern, hourly):** full detail — position on the roster of present colonists, per-tick purchase decisions, mood, participation in beats.

**Off-screen (rest of the colony, daily):** coarse — daily mood/health drift, wage income on paydays, relationship decay/growth from co-working (small, rule-based), flags advancing (e.g. an injury healing). Off-screen colonists never trigger AI calls. This keeps 25 colonists affordable and honest: depth where the player is looking (anti-pillar: simulation maximalism).

## Per-tick pipeline (deterministic, in order)

1. **Departures.** Each present colonist checks stay-duration and state (broke, upset, shift starting) → may leave.
2. **Arrivals.** Each colonist who was absent at the start of the tick and is off-shift evaluates an arrival probability. A colonist who departs in step 1 cannot re-enter during the same tick. Phase 2 multiplies the existing sociability/mood base by the menu-price, reputation, and affordability terms defined exactly in `06-ECONOMY_SPEC.md`; later relationship and colony modifiers compose with that base:
   - base sociability (trait) and habit (regulars weight higher)
   - disposable cash vs. current price level
   - mood (low mood can drive drinking _or_ isolation, per trait)
   - relationships: friends already present pull, enemies present push
   - tavern reputation and standing with the player
   - colony modifiers (post-disaster mourning, payday surge)
3. **Purchases.** For each present colonist, choose one affordable posted item by deterministic weighted draw, keeping out-of-stock items eligible, then roll its order probability using `06`'s exact formula. A successful stocked order decrements stock, moves the posted price from colonist to tavern, records replacement cost as cost of goods, and emits `drink_ordered`. A successful attempt against empty stock moves no cash, changes no intoxication, reduces reputation by one, and emits `stock_out`.
4. **State drift.** Small bounded mood changes (drinking, company, ambient events), intoxication tick-up (bounded; feeds beat flavor), timers/flags advance.
5. **Beat eligibility.** The sim computes _candidate_ beats with weights (who's present, tensions, flags, economy signals) and hands them to the scheduler (`07-EVENT_SYSTEM.md`). The sim proposes; the scheduler paces; the AI narrates.

## End-of-day pipeline

1. Send all patrons home and reset intoxication.
2. Charge upkeep and close the current day's immutable tavern ledger.
3. Pay colonist wages on paydays. This is an external company inflow and never reduces tavern cash.
4. Evaluate insolvency and bankruptcy from closing tavern cash.
5. Remove expired economy shoves, decay active contributions, and calculate bounded indices for the next day.
6. Advance to the next day in `closed` phase and reset its daily tallies. The orchestrator commits this output and pending summary work atomically before making the summary AI call (`02`, `10`). Phase 3 inserts the coarse off-screen colonist step between wages (3) and the solvency check (4) without changing this economy ordering (see Resolved, 2026-12-08).

## Determinism rules

- Single seeded RNG per game, stream-split by subsystem (arrivals, purchases, mood, scheduler; Phase 3 adds `cast` and `offscreen`) so adding a draw in one system doesn't shift another's sequence.
- The sim never reads the wall clock, environment, or network.
- AI-originated changes enter the sim only as validated **effects** (`09-AI_CONTRACTS.md`) applied through the same reducer as everything else, atomically, with journal entries.
- Given the journal (which records applied effects and RNG stream positions), any state is reproducible.

## State ownership (authoritative fields)

Money (tavern, colonists), stock, prices, presence (who is in the tavern), mood, health flags, relationship scores, economy indices, day/tick counters, active flags/timers. The AI can _propose_ deltas to a subset of these via effects; it can _author_ only narrative text, memory text, and bio text.

## What the sim explicitly does not do

- Generate prose (templates used for ambient rendering live in a content layer above the sim, keyed by journal entry types).
- Decide beat _content_ — only candidates and weights.
- Talk to the database directly: the sim is pure; the server persists `state'` and journal output transactionally per tick.

## Scope tiers

- **Slice:** arrivals/departures/purchases with fixed prices, mood drift, single-beat candidates, ~5 colonists, no off-screen step, no paydays.
- **MVP:** everything above, with the Phase 3 scope in Resolved (12 seats, 25-colonist roster, off-screen step, no shifts, no health system).
- **Future:** health system depth, shift schedules per job, colony population growth, weather/season modifiers.

## Assumptions

- Intoxication is a bounded 0–5 scale affecting mood, spending, and beat flavor — not a full physiology model.
- Stay duration is 1–4 ticks drawn at arrival, modified by events.

## Resolved (dated)

- 2026-07-20 — `departsAfterTick` is inclusive: it is the last tick on which a colonist remains present. Arrival assigns `arrival_tick + stay - 1`, so the configured 1–4 tick duration is exact at both boundaries.
- 2026-08-08 — Arrival candidates are colonists who were already absent when the tick began. A colonist who leaves in the departures phase cannot re-enter until a later tick.
- 2026-08-08 — Phase 2 fixes payday and deterministic close ordering, finite-stock choice and
  stock-out behavior, and the price/reputation/affordability arrival path. Exact formulas and
  tuning are owned by `06`; persistence atomicity is owned by `10`.
- 2026-12-07 — Step 7 activates paydays and index decay in the end-of-day pipeline (steps 3 and 5);
  edge semantics are recorded in `06`.

## Unresolved

- None (witness effects resolved 2026-12-25: effect-driven only; see Resolved).
- 2026-12-08 — Phase 3 Step 0 accepted the contracts in `PHASE_3_IMPLEMENTATION_PLAN.md`; the
  sim-owned parts are recorded here.
  - **Shift schedules:** none. Every colonist is treated as off-shift in the evening (resolves the
    open question; per-job shifts stay in the Future tier).
  - **Tavern capacity:** `TAVERN_SEATS = 12` (`sim/tuning.ts`). Arrival draws keep their current
    interleaved order, so RNG positions are unchanged when the room is not full. Would-be arrivals
    (arrival roll succeeded) beyond the free seats are ranked by `roll / p` ascending; the first
    `freeSeats` are admitted and the rest each emit `colonist_turned_away { colonistId, name }`.
    A turned-away colonist stays absent this tick and may try again next tick. With 12 or fewer
    present after admissions, results are byte-identical to the uncapped rule.
  - **Off-screen daily step:** `runEndOfDay(state, rng)` gains an `rng` and runs a new step after
    payday wages and before solvency evaluation, on RNG stream `'offscreen'`. It never touches
    tavern cash. Each present colonist appends the tick to `SimColonist.presentTicksToday`
    (persisted in `presence_json`; missing reads as `[]`). In order: (1) mood: one draw `r` per
    colonist in id order, `mood += round((r*2-1)*4) + traitBias + (payday ? 3 : 0)`, clamped
    −100..100, traitBias melancholy −2, homesick −1, gregarious +1; (2) co-presence: +1 affinity
    on both directed edges for every colonist pair sharing ≥ 2 `presentTicksToday` ticks (edge
    created if absent); (3) co-work: one draw per same-job pair in (a < b) order, `r < 0.10` ⇒ +1
    affinity both edges; (4) decay: a colonist↔colonist edge with 0 < |affinity| ≤ 15 that gained
    nothing today moves 1 toward 0 (player edges never drift); (5) drift never pushes an edge above
    +30 and never changes an edge already above +30; (6) clear `presentTicksToday` and recompute
    relationship kinds (`05`). It emits the bookkeeping entry `offscreen_day_simulated { day,
moodShifts, relationshipShifts }`. Mood drift runs after the existing end-of-day relax. All
    constants live in `sim/tuning.ts`. Starter-cast goldens move in the step that adds this; the diff
    is reviewed, not blessed blindly.
    _Implemented 2026-12-13 (Phase 3 Step 3), `src/sim/offscreen.ts`._ `moodShifts` lists only
    colonists whose mood changed; `relationshipShifts` has one entry per directed-edge change in
    order co-presence, co-work, decay (an edge can appear under two reasons, each with its running
    from/to). The entries are journaled after `day_ledger_closed` and before the solvency
    entries; `relationship_kind_changed` entries follow the off-screen entry. Because drift stops at
    +30 and decay acts only inside ±15, off-screen drift alone never creates or ends a
    `friends`/`rivals` kind; transitions come from AI effects, and drift only recomputes them.
  - **Health/status:** Phase 3 adds `colonists.status` (`active` only) and no health flags or
    injuries; the "flags advancing" clause above stays Future.
- 2026-12-24 — Phase 3 Step 4 implemented Contracts 1 and 2:
  - Capacity is in `runTick`: every arrival and stay draw still happens in colonist order, then
    candidates are ranked by `roll / p` (ties by colonist id) and admitted up to
    `TAVERN_SEATS − present`. Turned-away entries follow the arrival entries in the tick's journal
    order. Ties and seated-colonist counts are unit-tested; the starter golden is byte-identical.
  - `rollCastArchetypes(rng, roster)` (`sim/cast.ts`; roster data in `content/cast-roster.ts`)
    draws only from stream `'cast'` in the contract order. Trait draws use a shrinking pool: a
    conflicting pick is discarded and redrawn, so the 2–3 trait count is always met. Nothing
    consumes the archetypes yet (Step 6 persists them and runs generation).
  - `JOB_ITEM_BONUS` (`sim/tuning.ts`) replaces the hard-coded job branch in `menuItemWeight`;
    the five starter jobs weight exactly as before. Unlisted jobs get no bonus.
- 2026-12-25 — Phase 4 Step 0 accepted the sim-owned Phase 4 contracts (`PHASE_4_IMPLEMENTATION_PLAN.md`):
  - **Witness effects: effect-driven only** (resolves the open question). There is no deterministic
    witness step; non-participants change only through validated effects.
  - **Colony-event roll in the close pipeline.** `runEndOfDay(state, rng, colonyEvents = [])` gains a
    last step, run only when there is no ending and after advancing to the new day, on a new RNG
    stream `'events'`. Constants (in `sim/tuning.ts`): `COLONY_EVENT_FIRST_DAY` 4,
    `COLONY_EVENT_MIN_GAP_DAYS` 3, `COLONY_EVENT_P_PER_DAY` 0.04, `COLONY_EVENT_MAX_P` 0.5. Before day 4
    or within the minimum gap there is no roll and no draw. Otherwise one draw `r` fires the event iff
    `r < min(0.5, 0.04 × (gap − 2))`, where `gap` is the days since the last event (or the new day, if
    none). A firing picks from events with `minDay ≤ newDay` that did not fire in the last 14 days,
    weighted by catalog weight (×0.5 for adverse events while insolvent), by a second draw using a
    sim-local cumulative-weight helper. Each catalog shove is applied with the existing
    `applyEconomyShove` (`id = '{eventId}-d{newDay}-{i}'`, `startDay = newDay`), then
    `colony_event_announced` is journaled and the event is appended to
    `SimEconomy.colonyEventHistory` (last 10). The catalog is passed in as data; the starter golden's
    Day 1 close does not move.
  - **Relationship kinds v2** (`05`): `kindSinceDay` on relationships, `recomputeKinds(relationships,
day)`, and the new `relationship_step` application are sim-owned; AI never sets a kind.
  - Determinism: the `'events'` stream joins `arrivals`, `purchases`, `mood`, `scheduler`, `cast`, and
    `offscreen`, and its position persists with the close.

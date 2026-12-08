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
6. Advance to the next day in `closed` phase and reset its daily tallies. The orchestrator commits this output and pending summary work atomically before making the summary AI call (`02`, `10`). Phase 3 will integrate the coarse off-screen colonist step without changing this economy ordering.

## Determinism rules

- Single seeded RNG per game, stream-split by subsystem (arrivals, purchases, scheduler) so adding a draw in one system doesn't shift another's sequence.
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
- **MVP:** everything above.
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

- Whether colonist shift schedules are modeled at MVP or all colonists are simply "off-shift in the evening."
- How strongly witness effects (seeing a beat happen) alter non-participants' state deterministically vs. via effects.

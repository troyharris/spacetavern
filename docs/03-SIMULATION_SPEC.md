# 03 — Simulation Spec

Status: Draft v0.1 (2026-07-19)

The simulation is a pure, deterministic, seeded state machine: `(state, action, rng) → (state', journal entries)`. It has no knowledge of AI, HTTP, or the UI. All randomness flows from a per-game seeded RNG so any bug is reproducible from the journal. (Pillar P1; `decisions/ADR-0002-simulation-authority.md`.)

## Time model

- Unit: the **tick** = one in-game hour, only during tavern open hours.
- Days advance after the last open hour via the end-of-day step.
- Calendar: simple day counter (Day 1, 2, …) with paydays every N days (**assumption: N=7**).
- Off-screen time (tavern closed) is not ticked hourly; it is folded into the end-of-day step.

## Two levels of simulation detail

**On-screen (in the tavern, hourly):** full detail — position on the roster of present colonists, per-tick purchase decisions, mood, participation in beats.

**Off-screen (rest of the colony, daily):** coarse — daily mood/health drift, wage income on paydays, relationship decay/growth from co-working (small, rule-based), flags advancing (e.g. an injury healing). Off-screen colonists never trigger AI calls. This keeps 25 colonists affordable and honest: depth where the player is looking (anti-pillar: simulation maximalism).

## Per-tick pipeline (deterministic, in order)

1. **Departures.** Each present colonist checks stay-duration and state (broke, upset, shift starting) → may leave.
2. **Arrivals.** Each colonist who was absent at the start of the tick and is off-shift evaluates an arrival score → probability of entering this hour. A colonist who departs in step 1 cannot re-enter during the same tick:
   - base sociability (trait) and habit (regulars weight higher)
   - disposable cash vs. current price level
   - mood (low mood can drive drinking _or_ isolation, per trait)
   - relationships: friends already present pull, enemies present push
   - tavern reputation and standing with the player
   - colony modifiers (post-disaster mourning, payday surge)
3. **Purchases.** Each present colonist may order per the demand model in `06-ECONOMY_SPEC.md`: `P(order) = f(price vs. reference, colonist cash, mood, trait)`. Orders decrement stock, move cash, and emit journal entries. Empty stock refuses the order and emits a `stock_out` journal entry (reputation consequence).
4. **State drift.** Small bounded mood changes (drinking, company, ambient events), intoxication tick-up (bounded; feeds beat flavor), timers/flags advance.
5. **Beat eligibility.** The sim computes _candidate_ beats with weights (who's present, tensions, flags, economy signals) and hands them to the scheduler (`07-EVENT_SYSTEM.md`). The sim proposes; the scheduler paces; the AI narrates.

## End-of-day pipeline

1. Tavern ledger: revenue − cost of goods sold − daily upkeep; restock orders arrive/settle.
2. Economy indices update (`06-ECONOMY_SPEC.md`); wages paid on paydays.
3. Off-screen daily step for all colonists (drift, flags, coarse relationship changes).
4. Journal rollup marks the day complete → feeds the AI daily summary.
5. Bankruptcy check.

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

- Payday every 7 days.
- Intoxication is a bounded 0–5 scale affecting mood, spending, and beat flavor — not a full physiology model.
- Stay duration is 1–4 ticks drawn at arrival, modified by events.

## Resolved (dated)

- 2026-07-20 — `departsAfterTick` is inclusive: it is the last tick on which a colonist remains present. Arrival assigns `arrival_tick + stay - 1`, so the configured 1–4 tick duration is exact at both boundaries.
- 2026-08-08 — Arrival candidates are colonists who were already absent when the tick began. A colonist who leaves in the departures phase cannot re-enter until a later tick.

## Unresolved

- Exact arrival-score formula and coefficients (tuning data, to be iterated in the slice).
- Whether colonist shift schedules are modeled at MVP or all colonists are simply "off-shift in the evening."
- How strongly witness effects (seeing a beat happen) alter non-participants' state deterministically vs. via effects.

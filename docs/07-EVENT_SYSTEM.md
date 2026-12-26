# 07 — Event System

Status: Draft v0.1 (2026-07-19); Phase 4 contract accepted 2026-12-25

Terminology (see `GLOSSARY.md`): a **beat** is a narrated dramatic moment in a tick; an **event** is the broader category including global colony events. The scheduler paces beats; the sim proposes candidates; the AI writes them (pillars P1, P3).

## Event taxonomy

| Class                   | Example                                                                                      | Player input?                         | AI call              |
| ----------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------- | -------------------- |
| **Ambient**             | "Someone's welding torch flickers past the porthole. Okafor orders another swill."           | no                                    | none — template pool |
| **Global colony event** | supply ship delayed; accident in shaft 2; company inspection announced                       | sometimes (a decision variant exists) | narrate + effects    |
| **Tavern decision**     | health inspector at the door; two haulers want to run a card game; company rep demands a cut | yes — free text                       | narrate + resolve    |
| **Colonist↔player**     | a regular confides in you; someone's had too many; a complaint about prices                  | yes — free text                       | narrate + resolve    |
| **Colonist↔colonist**   | an argument flares; a quiet reconciliation; flirtation across the bar                        | optional intervention window          | narrate + effects    |

Ambient content is _real content_: a curated, tagged template pool rendered from journal entries (arrivals, orders, weather, mood) with variable substitution. It costs nothing and guarantees P3 ("every tick shows life").

## The scheduler (deterministic)

Runs each tick after the sim step:

1. **Budget check.** Each evening has a pacing budget (**assumption: 2–4 narrated beats**, drawn per-day from the seed, weighted toward 3). One narrated beat max per tick; never two heavy beats back-to-back (a cooldown tick after decision-class beats).
2. **Candidate collection.** From the sim: tension pairs present (low/high affinity extremes, high romance), extreme moods, active flags (grieving, indebted, insolvency warnings), economy signals, and scheduled follow-ups whose day has come.
3. **Selection.** Weighted draw from candidates with: class mixing (don't repeat the same class twice in a row), spotlight rotation (recently-featured colonists are down-weighted), and story-continuation bonus (follow-ups outrank fresh threads).
4. **Casting & briefing.** The chosen candidate becomes a **beat brief**: class, participants, the sim facts that caused it, relevant hot context, and the effect budget the resolution may spend (`09-AI_CONTRACTS.md`). The brief — not the model — defines what the beat is _about_.

Global colony events are scheduled at day granularity (end-of-day roll, weighted by recent-event drought and economy state) and surface either as morning news or as an in-evening beat.

## Follow-ups: how storylines continue

Resolutions may include a `schedule_followup` effect: `{hint, participants, earliest_day, expires_day}`. Follow-ups are first-class candidates with priority — this is the mechanism that turns one-off beats into arcs (the rejected pass that warms over weeks; the debt that comes due). Expired follow-ups die silently. The hint text is AI-authored, length-capped, and included in the eventual beat brief.

At Phase 4, daily summaries receive the currently live follow-up hints relevant to that day. A summary may emphasize or foreshadow a specific future thread only when that thread has a persisted live follow-up; it cannot create story debt by prose alone because `daily_summary` has no effects. It may still describe uncertainty already present in the day's events, but must not promise that an unscheduled thread will recur.

**Continuity acceptance scenario:** a resolution schedules a follow-up about a missing crate with an earliest and expiry day; the end-of-day summary can ground its closing hook in that persisted record; when eligible, the scheduler gives the thread its continuation bonus and eventually consumes it in a later beat (or expires it explicitly and silently). Crash/reopen at every boundary preserves the same hint, eligibility, and status.

## Decision beats and intervention windows

- **Decision beats** pause the tick awaiting player free text (`08-PLAYER_ACTIONS.md`). The player may always explicitly _let it pass_ — inaction is a valid, consequential choice (narrated as such).
- **Colonist↔colonist beats** resolve autonomously by default, but some expose an intervention window: the narration ends with the situation open ("Dmitri's fist is already clenched—"), and the player has one tick to act unprompted before the follow-up beat auto-resolves it next tick.

## Authored vs. generated content

Beat _briefs_ are structured data; narration is generated. A library of **authored event seeds** (hand-written brief templates: the inspector, the card game, payday brawls, homesick karaoke night) gives quality floors and tone anchors, mixed with **systemic candidates** derived purely from sim state. MVP target: **assumption — ~20 authored seeds** across classes, growable as pure content.

## Failure behavior

If narration or resolution fails after the bounded retry ladder (`09-AI_CONTRACTS.md`), no prose or effects are substituted. The exact committed beat remains pending, the failure is logged, and the player explicitly retries. A failed opening has its own retry state; a failed response returns to the same question with the attempted input retained (ADR-0007).

## Scope tiers

- **Slice:** ambient pool + one colonist↔player beat class from authored seeds; scheduler is a stub (fire one beat mid-evening).
- **MVP:** full taxonomy, full scheduler, follow-ups, ~20 authored seeds, global events.
- **Future:** multi-day authored arcs, catastrophe events, colony-wide festivals, rumor propagation.

## Assumptions

- 2–4 narrated beats/evening; one per tick max; ~20 authored seeds at MVP.
- Intervention windows are one tick long.

## Unresolved

- None for the Phase 4 scope (see Resolved, 2026-12-25: global events are news-only, the live follow-up cap is 5, and the candidate-weight formula is fixed).

## Resolved (dated)

- 2026-08-08 — Daily-summary foreshadowing becomes mechanically grounded when the full follow-up scheduler lands in Phase 4: specific promised continuations must correspond to persisted live follow-ups, and eligible follow-ups must actually re-enter scheduling. Phase 1 summaries remain recap-only and cannot schedule work.
- 2026-12-08 — Phase 3 Step 0: **one scheduled beat per evening stays.** The full scheduler (2–4
  beats, colonist↔colonist beats, intervention windows, follow-up consumption, global events,
  authored-seed breadth) is Phase 4. Phase 3 adds spotlight rotation to casting: hints still filter
  first (fallback to all present colonists unchanged), then each eligible colonist gets weight
  `max(0.1, min(1, (day − lastFeaturedDay) / 3)) / (1 + featuresInLast7Days)`, with weight 1 for a
  never-featured colonist. The pick reuses the existing single `'scheduler'` roll via
  `weightedPick`, so no new RNG draw is added. Features are counted from the `beats` table and
  unprompted beats never count. Unprompted actions create a beat with `seed_id = 'unprompted'` and
  brief class `unprompted` (`08`); they are not scheduler output.
- 2026-12-24 — Phase 3 Step 8: spotlight rotation implemented. `featuredHistory` (`beatRepo.ts`) counts fired non-`unprompted` beats strictly before the casting day (count window: the 7 days before it; last-featured day is all-time); `castParticipant` applies the weights through `weightedPick` using the existing single `'scheduler'` roll, so draw order and RNG positions are unchanged.
- 2026-12-25 — Phase 4 Step 0 accepted the contracts in `PHASE_4_IMPLEMENTATION_PLAN.md`
  (Contracts 1–4, 6). Where this note and the older prose above differ, this note wins.
  - **Classes and modes.** Scheduler classes are `colonist_player`, `tavern_decision`,
    `colonist_colonist`, `colony_event`, and `followup` (`unprompted` is not scheduler output). Every
    beat has a **mode**: `decision` (2 calls: opening, then the keeper's resolution), `autonomous`
    (1 call: the whole beat, closed), or `window` (2 calls: an opening that stops at the brink, then
    either the keeper's intervention or an automatic closing). Mode is fixed per class
    (`colonist_player`, `tavern_decision` → decision; `colony_event` → autonomous; `colonist_colonist`
    → the seed's mode; `followup` → decision if it includes the keeper or casts exactly one colonist,
    otherwise autonomous). A window seed cast at tick 8 is downgraded to autonomous.
  - **Intervention windows.** The window is one tick. A `window_open` beat does **not** block
    `advance`; the keeper may type an intervention (resolved through the existing resolution path) or
    advance, which closes the window in that tick's transaction and narrates the closing. The closing
    occupies the tick's one beat slot, so no scheduler beat fires on that tick. Interventions do not
    count against the unprompted soft cap. A failed intervention falls back to `awaiting_input` and
    behaves like a decision beat.
  - **Scheduler.** Each evening draws a budget of 2, 3, or 4 beats (0.25 / 0.50 / 0.25). From tick 2
    onward, each tick the scheduler decides whether to fire with probability
    `min(1, remaining / (8 − tick + 1))` (so it always fires at tick 8 while budget remains). Never a
    decision-mode beat on the tick right after another decision-mode beat. Candidates: the day's
    `colony-news` beat, then eligible follow-ups, then eligible authored seeds. Candidate weight
    (resolves the weight-formula question): a seed is `weight × 0.25 if its class repeats the last
class fired today × 0.5 if it fired in the last 3 days × boost factor if its colony event is
today's`; a follow-up is `3` (× 0.25 on a class repeat); `colony-news` is `4`. Spotlight rotation
    from Phase 3 is unchanged. Exact order of draws and constants live in the plan's Contract 3 and
    `content/pacing.ts`.
  - **Seed library.** 21 authored seeds across `colonist_player`, `tavern_decision`, and
    `colonist_colonist` (resolves "~20"), plus two system seeds that are never ordinary candidates:
    `colony-news` and `continuing-thread`. Seeds may cast none, one, or a pair of colonists, with
    authored gates; some tavern-decision seeds are boosted ×3 by a matching colony event.
  - **Follow-ups.** Live cap **5** (resolves the cap question). `schedule_followup` is clamped
    (earliest day within 14, expiry within 14 of earliest, default earliest + 7), limited to one per
    response, and consumed by the scheduler (`followup_consumed`) or silently expired at close
    (`followup_expired`). Daily summaries receive up to 5 live follow-ups as the only threads they may
    foreshadow.
  - **Colony events** (resolves "global events: news-only"). The sim rolls an authored event at close;
    the player sees an authored bulletin between days; next evening a high-priority `colony-news`
    autonomous beat narrates the room's reaction. Events never ask for a decision. The AI never moves
    the economy; only the catalog's fixed shoves do (`06`).
  - **Witness effects** (resolves the `03` question): effect-driven only. There is no deterministic
    witness step; non-participants change only through effects the narrator proposes and the validator
    allows.
- 2026-12-25 — Phase 4 Step 5 implemented the scheduler exactly as Contract 3 specifies
  (`narrator/scheduler.ts`, `content/pacing.ts`, `orchestrator/beats.ts`). `planEvening` replaced
  `scheduleNextBeat` and `planBeatForTick` replaced `prepareBeatFiring`; leftover legacy `scheduled`
  rows are ignored and expired at close. Notes where the code had to choose:
  - **`colony-news` is wired but inert.** `planBeatForTick` passes `colonyEvent: null` until Step 7
    rolls the day's event; the candidate, its weight, and its one cast draw are unit-tested.
  - **Follow-up eligibility.** `expires_day` null (only possible for rows no migration backfilled)
    reads as unbounded. A follow-up beat's participants are its present colonist participants; the
    keeper is never a beat participant. The consuming transaction fails loudly if the follow-up is
    no longer `live`.
  - **Zero-participant beats.** Tavern-decision seeds that cast nobody produce a brief with empty
    hot context; the UI prompt reads "SOMEONE IS WAITING" until a later UI step words it for them.
  - **Spotlight scope.** The Phase 3 consecutive-day gate counts only spotlight-cast beats;
    follow-up beats are excluded because the thread, not casting, chooses their participants
    (`13`).

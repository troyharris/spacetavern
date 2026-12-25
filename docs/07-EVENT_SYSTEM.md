# 07 — Event System

Status: Draft v0.1 (2026-07-19)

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

- Whether global events can also demand immediate decisions at MVP or are news-only until post-MVP.
- Candidate weight formula details (slice tuning).
- How many follow-ups may be live simultaneously (cap needed to avoid arc pileup — proposal: 5).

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

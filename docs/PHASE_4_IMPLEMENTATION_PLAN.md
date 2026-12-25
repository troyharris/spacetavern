# Phase 4 Implementation Plan — The Drama

Status: Accepted 2026-12-25 (Step 0 published it into the owning specs)
Prepared: 2026-12-24
Predecessor: `PHASE_3_IMPLEMENTATION_PLAN.md` (complete; closeout in `playtests/PHASE_3_CLOSEOUT.md`)

This plan divides Phase 4 into session-sized, testable steps. Each numbered step is meant to be
done in a fresh chat after the step before it is accepted and green. A step is complete only when
its code, schemas, migrations, tests, fixtures, and owning docs agree.

The contracts below were proposed on 2026-12-24, after the keeper settled four product decisions
(see "Keeper decisions"). Step 0 published them into the owning numbered specs on 2026-12-25, and
they are now binding. Runtime work begins at Step 1.

The implementing agent should make almost no product or architecture decisions. Where this plan
gives an exact constant, table, route, or ordering, use it. Where this plan conflicts with the code
or a binding doc in a way it does not already flag, stop and report (see `AGENTS.md`).

## Keeper decisions (2026-12-24)

1. **Colony events are authored and rolled by the sim.** An authored catalog with fixed, bounded
   economy shoves. The sim rolls an event at close. Players see an authored bulletin between days,
   and the next evening a high-priority beat narrates the room's reaction. The event itself never
   asks for a decision, though tavern-decision seeds may be boosted by an active event. The AI
   never moves the economy indices: `push_economy_index` stays out of every playable task.
2. **Romance reaches `lovers` and `partners` for both keeper↔colonist and colonist↔colonist
   pairs**, and a pair can become `estranged`. Each person has at most one lover or partner at a
   time. Marriage stays out.
3. **Romance orientation is left to the narrator.** There is no new colonist field and no
   cast-generation change. Romance scores and the narrator's judgment, within the tone rules,
   decide who is interested.
4. **Romance milestones use a new gated effect**, `relationship_step`, which bumps the vocabulary
   to `effects/v2`. The AI proposes the moment and the sim applies it only if the gates are met;
   otherwise it is refused and journaled. Briefs list only the steps that are currently available,
   so the narration and the sim stay in agreement.

## Verified baseline (read from the code on 2026-12-24)

- Schema version is 13; the next migration is **014**. Migrations are listed explicitly in
  `src/store/migrations/index.ts`.
- **Beats.** Every scheduled beat is a colonist↔player decision beat. `scheduleNextBeat`
  (`src/orchestrator/beats.ts`) runs at close, in `createNewGame`, and at cast finalize. It draws
  `tickRoll` and `seedRoll` from `'scheduler'` and inserts one `scheduled` row at tick 3–6.
  `prepareBeatFiring` takes one `castRoll` and casts a single participant with `castParticipant`
  (`src/narrator/casting.ts`, spotlight-weighted). The `narrateBeat` system prompt
  (`src/narrator/tasks.ts`) always says "end mid-moment, awaiting their response". Beat statuses
  (`src/store/beatRepo.ts`) are `scheduled | narrating | opening_failed | awaiting_input |
resolving | resolved | expired`. `findLiveBeat` treats `narrating`, `opening_failed`,
  `awaiting_input`, and `resolving` as live, and `advance`/`closeDay` refuse while one is live.
  `expireUnfiredBeat` expires a day's leftover `scheduled` row at close.
- `BEAT_SEEDS` (`src/content/beat-seeds.ts`) has 3 seeds: `confides-in-you`, `had-too-many`, and
  `price-complaint`, all `class: 'colonist_player'`. `CastingHints` supports `traits`, `moodBelow`,
  `moodAbove`, and `minIntoxication`, and `eligibleParticipants` falls back to all present
  colonists. `UNPROMPTED_SEED` has class `unprompted` and is not in `BEAT_SEEDS`.
- **Follow-ups.** `schedule_followup` is validated only for participant existence
  (`mustExistRefs` in `src/narrator/validate.ts`). There are no day clamps and no live cap, and
  `expiresDay` is nullable. `persistAppliedEffects` inserts a `followups` row with status `live`
  (`src/store/followupRepo.ts`, `insertFollowup` and `listFollowups` only). Nothing reads,
  consumes, or expires follow-ups. The envelope's `followupHint` is parsed and never applied. The
  table is `followups(id, game_id, hint, participants_json, earliest_day, expires_day, status)`
  (migration 002).
- **Kinds.** `deriveKind` and `recomputeKinds(relationships)` (`src/sim/relationships.ts`, no day
  parameter) produce `neutral | friends | rivals` (`SimRelationshipKind`). The player
  pseudo-colonist id is `PLAYER_ID = 0`.
- **Romance.** `relationship_delta` with `dimension: 'romance'` exists and is clamped to 0..100.
  The brief's keeper line shows affinity, romance, and kind; peer lines show kind and affinity
  only.
- **Economy shoves.** `applyEconomyShove` (`src/sim/economy.ts`) requires `startDay ===
state.day`, `|amount| ≤ SHOVE_MAX_MAGNITUDE = 0.3`, and `decayDays` 1..30. It is harness-only.
  `runEndOfDay(state, rng)` (`src/sim/endOfDay.ts`) has no content parameter.
- **Vocabulary.** `EFFECTS_VERSION = 'effects/v1'` is in `src/shared/effects.ts` and mirrored in
  `src/sim/effects.ts`. `EFFECT_TYPES` has 10 entries, with zod and provider JSON-schema `oneOf`
  parity tests. `effect_applied.effectsVersion` is `z.string()`.
- **Unprompted actions.** `actUnprompted` gates in the order `game_finished`, `evening_over`,
  `beat_pending`. `/pass` on an unprompted beat answers 409 `use_withdraw`, and
  `/withdraw` exists.
- `src/server/index.ts` requires 5 tasks at startup: `narrate_beat`, `resolve_player_action`,
  `daily_summary`, `generate_colonist`, and `compress_diary`.
- The pending-summary `request_json` is `{ daySlice, diaryColonists }` (`pendingSummaryRepo.ts`).
- `NewGame.tsx` only lets the player write their own backstory. `createGame` takes
  `{ playerName, backstory ≤ 2000 }`. `ai_log.game_id` is `NOT NULL`.
- The sim golden `src/sim/golden/evening-seed-1.json` covers one full evening plus the Day 1 close
  (`tick.test.ts`).
- The colony harness is `src/orchestrator/colonyHarness.ts` (`createColonyAi`, `runColony`) with
  `colonyRun.test.ts` and `reports/colony-30-day.json`. `src/evals/run.ts` runs only
  `resolve_player_action` scenarios, plus `--suite cast`.
- `PLAYER_FACING_JOURNAL_TYPES` lives in `src/server/app.ts`. RNG streams in use are `arrivals`,
  `purchases`, `mood`, `scheduler`, `cast`, and `offscreen` (named lazily; `rng.ts` has no closed
  list).
- Four canonical scenarios (punch, romantic pass, airstrike, free drinks forever) are in
  `src/orchestrator/fixtures.test.ts`.

## Phase boundary and non-goals

**In:**

- Beat modes: decision, autonomous, and intervention window
- Five scheduler beat classes: colonist↔player, tavern decision, colonist↔colonist, colony
  event, follow-up
- The full scheduler: a 2–4 beat evening budget, a per-tick fire decision, candidate weights, class
  mixing, cooldown after decision beats, and spotlight rotation (kept from Phase 3)
- A library of 21 authored seeds, with pair casting
- Follow-ups: validation rules, a live cap of 5, consumption, silent expiry, and grounded
  foreshadowing in the daily summary
- Romance arcs to `lovers` and `partners`, plus `estranged`, through `relationship_step`
  (`effects/v2`)
- Colony events: an authored catalog, a sim roll at close, economy shoves, a bulletin, and the
  room-reaction beat
- `draft_player_backstory` with a NewGame "Draft for me" control
- Six new canonical fixtures, an expanded eval suite, a 30-day drama run, crash-matrix additions,
  and a `phase3.db` fixture

**Out (do not pull forward):**

- `married` and `family` kinds, proposals, and weddings (post-MVP)
- `set_flag`, health flags, injuries, death, and departure
- AI-proposed economy shoves (`push_economy_index` stays reserved and is not exposed)
- Decision variants owned by colony events; colony catastrophes; multi-day authored arcs
- Multi-turn conversations within a beat; streaming narration
- Settings screen, AI-status chip polish, and model qualification (Phase 5)
- Orientation or preference fields on colonists
- No new runtime or dev dependency. If one seems needed, stop and report; it requires an ADR note.

## Accepted contracts

### 1. Beat classes, modes, and lifecycle

**Classes** (`brief.class`, and the new `beats.class` column): `colonist_player`,
`tavern_decision`, `colonist_colonist`, `colony_event`, `followup`, and `unprompted` (existing,
not scheduler output).

**Modes** (new `beats.mode` column, legacy rows default to `decision`):

| Mode         | Calls | Lifecycle                                                                                                                                                                       |
| ------------ | ----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `decision`   |     2 | as today: `narrating → awaiting_input → resolving → resolved`; opening failure `opening_failed`                                                                                 |
| `autonomous` |     1 | `narrating → resolved` in one call (the whole beat); failure `opening_failed`, then explicit retry                                                                              |
| `window`     |     2 | `narrating → window_open`; then either an intervention (`resolving → resolved`) or, on the next advance, `closing → resolved`; closing failure `closing_failed`, explicit retry |

Mode is fixed per class: `colonist_player`, `tavern_decision` → `decision`; `colony_event` →
`autonomous`; `colonist_colonist` → the seed's mode (`autonomous` or `window`); `followup` →
`decision` if the follow-up's participants include `PLAYER_ID` or exactly one colonist
participant is cast, otherwise `autonomous`; `unprompted` → `decision` (unchanged). A `window`
seed cast at tick 8 (`TICKS_PER_EVENING`) is downgraded to `autonomous`, because no later tick
exists to close it.

**Blocking.** New statuses: `window_open`, `closing`, `closing_failed`. `findLiveBeat` (which
blocks `advance`, `closeDay`, and new unprompted beats) returns `narrating`, `opening_failed`,
`awaiting_input`, `resolving`, `closing`, and `closing_failed`. **`window_open` does not block
advance.** A new `findOpenWindow(db, gameId)` returns the `window_open` beat, if any. `closeDay`
with a `window_open` beat returns `beat_pending` (defensive: windows cannot open at tick 8).

**Narration variants** (one task, `narrate_beat`, same response schema and model). The system
prompt's final instruction depends on the beat's mode and phase:

- `decision` opening: the existing text, unchanged.
- `autonomous`: "Write the whole beat as it plays out among the people involved, through to a
  settled reaction or consequence. The keeper may be present but is not asked anything. Close the
  moment."
- `window` opening: "Write the opening between the people involved and stop at the brink, with the
  situation unresolved. Do not address the keeper or ask what they do."
- `window` closing: "The keeper did not step in. Write how the moment plays out and settles." The
  user prompt adds a `What already happened:` section containing the stored opening narration.

For every variant except `decision` opening, the validator rejects narration that matches
`resolutionNarrationLeavesBeatOpen` (the existing patterns), and the normal retry ladder applies.
`ValidationContext` gains `mode` and `phase: 'opening' | 'closing' | 'resolution'`.

**Intervention.**

- While a `window_open` beat exists, `POST /api/games/:id/act { text }` is an intervention:
  one transaction moves the beat to `resolving`, stores the input, and journals `player_acted
{ beatId, text }`. Then the existing `runBeatResolution` runs `resolve_player_action` with the
  window beat's brief. Do not fork a second resolution path.
- Interventions **do not** advance `unprompted_actions_today` and are never declined by the soft
  cap: they answer a scheduled beat, which the pacing budget already bounds.
- A failed intervention reverts to `awaiting_input` with the text kept. From there the beat
  behaves like a decision beat: Retry through `/respond`, or `/pass`, which runs
  `resolve_player_action` with the existing let-it-pass input.

**Closing on advance.** When `advance` runs with a `window_open` beat, the same tick transaction
runs the sim tick, sets the beat to `closing`, and journals the tick. No scheduler beat fires on
that tick, because the closing occupies the tick's one beat slot. After commit, closing narration
starts and is tracked in `inFlight.ts`. `advance` reports `beatPending: true`. Participants who
departed during that tick may still be referenced, since the existing present-or-participant rule
covers them.

**Journal.**

- Autonomous success: `beat_opened { beatId, narration, source: 'ai' }` with status `resolved`, in
  one transaction with the effects.
- Window opening success: `beat_opened`, with status `window_open`.
- Window closing success: `beat_resolved { beatId, narration, stance: null, source: 'ai' }`.
- Any narrate failure: `ai_task_failed { task: 'narrate_beat', beatId }`, as today.
- `POST /api/games/:id/retry-beat` retries `opening_failed` (as today) and `closing_failed`.

**Crash recovery** (`resumeStuckBeatIfNeeded`): a beat in `narrating` or `closing` with nothing in
flight re-runs lazily; `resolving` reverts to `awaiting_input` (as today); `opening_failed` and
`closing_failed` wait for explicit retry.

**API and UI.** `pendingBeatView` gains `mode` and the three new statuses. `GET /api/games/:id`
and `GET /api/games/:id/beat` return the live beat if there is one, otherwise the open window. In
the Bar, while a window is open, input and Advance are both enabled, and the input placeholder is
"Step in — or let the hour pass…". There is no meter or countdown. Every other Bar behavior is
unchanged.

### 2. Seed library and casting v2

`BeatSeed` (`src/content/beat-seeds.ts`) becomes:

```ts
interface BeatSeed {
  id: string;
  class: 'colonist_player' | 'tavern_decision' | 'colonist_colonist';
  mode: 'decision' | 'autonomous' | 'window';
  cast: 'none' | 'single' | 'pair';
  castingHints: CastingHints; // single only
  pairConditions?: PairConditions; // required when cast === 'pair'
  strict: boolean; // single only: true = no fallback to all present colonists
  requires?: { payday?: true; minDay?: number; minPresent?: number };
  colonyEventBoost?: { eventId: string; factor: number };
  weight: number;
  situation: string;
}
```

- `CastingHints` adds `cashAtMost`, `keeperAffinityAtLeast`, `keeperAffinityAtMost`, and
  `keeperRomanceAtLeast`. All of these read the colonist→player edge; a missing edge counts as 0.
- `PairConditions` is evaluated on the two directed edges of an unordered pair (a missing edge
  counts as affinity 0, romance 0, kind `neutral`):
  - `lowAffinityAtMost`: min(aff a→b, aff b→a) ≤ value
  - `highAffinityAtLeast`: min(aff a→b, aff b→a) ≥ value
  - `kinds`: the pair's kind (taken from the a→b edge) is in the list
  - `romanceAtLeast`: max(romance a→b, romance b→a) ≥ value
  - `traitsAny`: at least one of the pair has one of the listed traits
  - `minIntoxicationEach`: both colonists have intoxication ≥ value
- `requires.minPresent` defaults to 1 for every seed (an empty room fires nothing, as today).
  `requires.payday` uses the existing payday rule (Days 7, 14, …).

**Casting draws** (all from `'scheduler'`, after the candidate is chosen):

- `none`: no draw; participants `[]`.
- `single`: one roll through the existing `castParticipant` (hints filter, then `strict`
  controls the fallback, then spotlight weights).
- `pair`: enumerate present unordered pairs (a.id < b.id, in id order) that meet the conditions.
  Weight each pair by `spotlightWeight(a) × spotlightWeight(b)`, draw one roll, use
  `weightedPick`, and set participants to `[a.id, b.id]`.

**The 21 authored seeds.** Existing ids keep their situation text. The implementing agent writes
new situation text in the same style: one paragraph that ends with the mode's instruction. Decision
seeds pause addressed to the keeper; autonomous seeds play the moment through; window seeds stop at
the brink.

| #   | id                          | class             | mode       | cast   | gate (strict unless noted)                                        | weight |
| --- | --------------------------- | ----------------- | ---------- | ------ | ----------------------------------------------------------------- | -----: |
| 1   | `confides-in-you`           | colonist_player   | decision   | single | traits private/melancholy/homesick (non-strict)                   |      1 |
| 2   | `had-too-many`              | colonist_player   | decision   | single | minIntoxication 3                                                 |      1 |
| 3   | `price-complaint`           | colonist_player   | decision   | single | none (non-strict)                                                 |      1 |
| 4   | `short-on-scrip`            | colonist_player   | decision   | single | cashAtMost 5                                                      |      1 |
| 5   | `payday-round`              | colonist_player   | decision   | single | requires payday; traits gregarious/generous (non-strict)          |      2 |
| 6   | `song-from-home`            | colonist_player   | decision   | single | traits homesick                                                   |      1 |
| 7   | `warm-regular`              | colonist_player   | decision   | single | keeperAffinityAtLeast 30                                          |      1 |
| 8   | `lingering-look`            | colonist_player   | decision   | single | keeperRomanceAtLeast 10                                           |    1.5 |
| 9   | `old-grievance`             | colonist_player   | decision   | single | keeperAffinityAtMost −30                                          |    1.5 |
| 10  | `health-inspector`          | tavern_decision   | decision   | none   | minDay 3; boost `company-inspection` ×3                           |      1 |
| 11  | `card-game`                 | tavern_decision   | decision   | pair   | traitsAny gregarious/hot_headed                                   |      1 |
| 12  | `company-rep-cut`           | tavern_decision   | decision   | none   | minDay 5; boost `quota-squeeze` ×3                                |      1 |
| 13  | `cooler-failure`            | tavern_decision   | decision   | none   | minDay 2                                                          |      1 |
| 14  | `lost-comm-unit`            | tavern_decision   | decision   | none   | none                                                              |      1 |
| 15  | `shift-boss-noise`          | tavern_decision   | decision   | none   | minDay 2                                                          |      1 |
| 16  | `argument-flares`           | colonist_colonist | window     | pair   | lowAffinityAtMost −15                                             |    1.5 |
| 17  | `quiet-reconciliation`      | colonist_colonist | autonomous | pair   | lowAffinityAtMost −5; kinds neutral/estranged                     |      1 |
| 18  | `flirtation-across-the-bar` | colonist_colonist | window     | pair   | traitsAny romantic; highAffinityAtLeast 10; kinds neutral/friends |      1 |
| 19  | `old-friends-toast`         | colonist_colonist | autonomous | pair   | kinds friends/lovers/partners                                     |      1 |
| 20  | `arm-wrestling`             | colonist_colonist | window     | pair   | traitsAny gregarious/hot_headed; minIntoxicationEach 2            |      1 |
| 21  | `rivals-sniping`            | colonist_colonist | autonomous | pair   | kinds rivals                                                      |      1 |

There are two system seeds, which are not in `BEAT_SEEDS` and are never chosen as ordinary
candidates:

- `colony-news`: class `colony_event`, mode `autonomous`, cast `single` (non-strict). Its
  situation is the day's event `eveningSituation` (Contract 6).
- `continuing-thread`: class `followup`. Its participants are fixed by the follow-up (no casting
  draw). Its situation is an authored wrapper around the hint:
  - decision: `A thread from an earlier night comes back around: "{hint}". Write the moment it
returns and pause there, addressed to the keeper, awaiting their response.`
  - autonomous: `A thread from an earlier night comes back around between them: "{hint}". Write
how it plays out and settles.`

Content tests: unique ids; every situation is non-empty and ≤ 900 chars; every pair seed has
`pairConditions`; every `colonyEventBoost.eventId` exists in the catalog; no seed uses a trait
outside `TRAITS`.

### 3. The scheduler

A new pure module, `src/narrator/scheduler.ts`. Rolls come in from the caller, like
`casting.ts`. Pacing data lives in a new `src/content/pacing.ts`:

| Constant                    | Value                         |
| --------------------------- | ----------------------------- |
| `BEAT_BUDGET_WEIGHTS`       | `{2: 0.25, 3: 0.50, 4: 0.25}` |
| `FIRST_BEAT_TICK`           | 2                             |
| `CLASS_REPEAT_FACTOR`       | 0.25                          |
| `SEED_RECENT_DAYS`          | 3                             |
| `SEED_RECENT_FACTOR`        | 0.5                           |
| `FOLLOWUP_CANDIDATE_WEIGHT` | 3                             |
| `COLONY_EVENT_BEAT_WEIGHT`  | 4                             |

**Evening budget.** `planEvening(db, gameId, day, rng)` replaces `scheduleNextBeat` at close, in
`createNewGame`, and at cast finalize. It takes one `'scheduler'` draw `r`: budget = 2 if
r < 0.25, 3 if r < 0.75, otherwise 4. It stores the budget in `tavern.beat_budget_today` for that
day. It creates **no** beat row. Leftover legacy `scheduled` rows are ignored by the new scheduler
and expired at close by the existing `expireUnfiredBeat`, so no data migration is needed.

**Per-tick decision.** `advance` calls `planBeatForTick` after `runTick` and before the commit,
replacing `prepareBeatFiring`. The steps run in this exact order, and draws happen only where
listed:

1. If a window is closing this tick → no beat, no draw.
2. If `tick < FIRST_BEAT_TICK` → no beat, no draw.
3. `fired` = today's scheduler beats (rows for this day whose `seed_id` is not `'unprompted'` and
   whose status is not `scheduled`). If `budget − fired.length ≤ 0` → no beat, no draw.
4. **Cooldown:** if a scheduler beat with mode `decision` was created at tick − 1 → no beat, no
   draw.
5. Collect the candidates, in this order: `colony-news` (if today has a colony event and it has not
   fired today), then eligible follow-ups (by id ascending), then eligible seeds in `BEAT_SEEDS`
   order. A seed is excluded if it already fired today. If there are no candidates → no beat, no
   draw.
6. Draw `fireRoll`. Fire iff `fireRoll < min(1, remaining / (TICKS_PER_EVENING − tick + 1))`.
   (This always fires at tick 8 while budget remains.)
7. Draw `candidateRoll` and pick a candidate with `weightedPick` over the weights below.
8. Casting draw(s) per Contract 2. A follow-up takes no draw.
9. Resolve the mode (Contract 1, including the tick-8 window downgrade) and build the brief.

**Candidate weights** (resolves the weight-formula question in `07` / `OPEN_QUESTIONS.md`):

- seed: `weight × (class === lastFiredClassToday ? CLASS_REPEAT_FACTOR : 1) × (seed fired on any of
the previous SEED_RECENT_DAYS days ? SEED_RECENT_FACTOR : 1) × (boost event is today's event ?
factor : 1)`
- follow-up: `FOLLOWUP_CANDIDATE_WEIGHT × (lastFiredClassToday === 'followup' ? CLASS_REPEAT_FACTOR
: 1)`
- `colony-news`: `COLONY_EVENT_BEAT_WEIGHT`

**Seed eligibility:** `requires` is met, the cast can be filled (a strict single needs a hint
match, a non-strict single needs anyone present, a pair needs a qualifying pair), and `minPresent`
is met.

**Follow-up eligibility:** status `live`, `earliestDay ≤ day ≤ expiresDay`, and at least one of its
colonist participants is present. The beat's participants are the follow-up's present colonist
participants.

**Persistence.** In the tick transaction, `createFiredBeat` inserts the beat with status
`narrating`, its class, mode, participants, brief, and `followup_id`. It journals `beat_created
{ beatId, seedId, participants, class, mode }` (`class` and `mode` are optional for old rows). For
a follow-up beat, the same transaction sets `followups.status = 'consumed'` and `consumed_beat_id`,
and journals the bookkeeping entry `followup_consumed { followupId, beatId }`. Narration starts
after commit, as today.

**Spotlight.** The Phase 3 formula and `featuredHistory` are unchanged. Window closings and
interventions create no rows, so they never count as extra features.

The briefs for every class reuse `buildBeatBrief`. Two-participant beats include both participants'
hot context and diaries under the existing trim guard and 16,000-char budget.

### 4. Follow-ups

**Validation** (rules step, `schedule_followup`; `ValidationContext` gains `currentDay` and
`liveFollowupCount`):

- `participants`: 1–3 unique ids, each an existing colonist or `PLAYER_ID`, with at least one
  colonist. Otherwise the effect is dropped (structural).
- `earliestDay`: clamped to `[currentDay + 1, currentDay + 14]`.
- `expiresDay`: `null` becomes `earliestDay + 7`, then it is clamped to `[earliestDay, earliestDay +
14]`. Clamps are recorded as `ClampRecord`s with field `earliestDay` or `expiresDay`.
- At most one `schedule_followup` per response; extras are dropped with reason
  `followup_per_response_cap`.
- Live cap `FOLLOWUP_LIVE_CAP = 5` (resolves the cap question): when `liveFollowupCount ≥ 5` the
  effect is dropped with reason `followup_live_cap`.
- The envelope's `followupHint` stays parse-compatible and is **never applied** (documented in
  `09`). Prompts never mention it.

**Persistence.** `insertFollowup` stores `created_day` and `source_beat_id`. At close, inside the
close transaction, every `live` follow-up with `expires_day < newDay` becomes `expired`, and the
bookkeeping entry `followup_expired { followupId }` is journaled. Expiry is silent and never shown
to the player.

**Grounded foreshadowing** (`07`). The pending-summary request gains `liveFollowups: [{ id, hint,
earliestDay, expiresDay }]`: the live follow-ups after the expiry pass, ordered by id, at most 5.
Old rows read it as `[]`. The summary prompt adds a section headed `Open threads (you may
foreshadow these; never promise any other recurrence):`. The 14,000-char budget is unchanged and
the test asserts it.

### 5. Romance and kinds v2 (`effects/v2`)

`SimRelationshipKind` becomes `neutral | friends | rivals | lovers | partners | estranged`.
`married` and `family` stay reserved and are never produced. `SimRelationship` gains
`kindSinceDay`, which is set to the current day on every kind change. `recomputeKinds(relationships,
day)` gains the day.

**The new effect:** `relationship_step { source, target, step: 'become_lovers' | 'become_partners'
| 'separate' }`. Bump `EFFECTS_VERSION` to `'effects/v2'` in both `shared/effects.ts` and the sim
mirror. Update the zod union, the provider `oneOf`, `SimEffect`, `toSimEffect`, and the parity
tests together.

**Governing edges.** For a colonist↔colonist pair, both directed edges. For a keeper↔colonist
pair, only the colonist→player edge (the keeper's intent is the action itself). A kind is written
to every directed edge of the pair that exists, and the colonist→player edge is created if it is
absent.

**Validation** (rules step):

- `source ≠ target`; both exist; at least one is a colonist; every colonist id is a beat
  participant.
- An edge involving `PLAYER_ID` is allowed only when `task === 'resolve_player_action'`.
  Otherwise the effect is dropped with reason `step_requires_keeper_action`.
- At most one `relationship_step` per response.
- Deflected responses drop all effects, as today.

**Sim gates** (constants in `src/sim/tuning.ts`). `applyEffects` calls
`applyRelationshipStep`:

| Step              | Allowed from                      | Gates (every governing edge)                                                                                                                   |
| ----------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `become_lovers`   | `neutral`, `friends`, `estranged` | romance ≥ `LOVERS_MIN_ROMANCE` 50; affinity ≥ `LOVERS_MIN_AFFINITY` 30; neither person already has a `lovers`/`partners` edge with anyone else |
| `become_partners` | `lovers`                          | `day − kindSinceDay ≥ PARTNERS_MIN_DAYS_AS_LOVERS` 7; romance ≥ 70; affinity ≥ 50                                                              |
| `separate`        | `lovers`, `partners`              | none → `estranged`                                                                                                                             |

- An accepted step journals `relationship_kind_changed { source, target, from, to, cause: 'step'
}` (`cause` is optional for old rows; derivation writes `'derived'`) and `effect_applied`.
- A refused step journals the bookkeeping entry `relationship_step_refused { source, target, step,
reason: 'wrong_kind' | 'thresholds' | 'too_soon' | 'already_committed' }` and **no**
  `effect_applied`.

**Derivation precedence** (`deriveKind` v2, run after `applyEffects` and after the off-screen step):

- `lovers` and `partners` are kept while every governing edge has affinity ≥ 0 and romance ≥ 30;
  otherwise they become `estranged` (`cause: 'derived'`).
- `estranged` is sticky. Derivation changes it only to `rivals`, when every governing affinity is
  ≤ −40. Only `become_lovers` leaves it any other way.
- `neutral`, `friends`, and `rivals` follow the Phase 3 rules unchanged.
- Off-screen drift still never touches romance.

**Briefs.** A pure sim helper, `availableRelationshipSteps(state, a, b)`, returns the steps whose
gates are met right now. For each participant pair, and for each participant with the keeper, a
sim-fact line lists them: `Relationship steps available for Okafor and Reyes: become_lovers.` If
none are available, the line is omitted. The task instructions say: "Propose `relationship_step`
only for a listed step, and only when the narration shows that moment. Never narrate a change in
relationship status that you do not propose." Peer lines add `romance R` when R > 0.

**Personnel.** `kindWord(kind)` in `src/content/glimpses.ts`: neutral `""`, friends `a friend`,
rivals `no friend of yours`, lovers `your lover`, partners `your partner`, estranged `estranged
from you`. `relationshipToKeeper.kind` carries the new kinds.

Resolves the orientation question in `04` / `05` / `OPEN_QUESTIONS.md` (narrator-implicit).

### 6. Colony events

Catalog: `src/content/colony-events.ts`, passed into the sim as data.

```ts
interface ColonyEventDef {
  id: string;
  headline: string; // player-facing bulletin, ≤ 160 chars, authored
  eveningSituation: string; // the colony-news beat's situation, ≤ 900 chars
  shoves: { index: 'wage' | 'supply_cost'; amount: number; decayDays: number }[];
  weight: number;
  adverse: boolean;
  minDay: number;
}
```

| id                     | shoves                    | adverse | weight | minDay |
| ---------------------- | ------------------------- | ------- | -----: | -----: |
| `supply-ship-delayed`  | supply_cost +0.20, 7 days | yes     |      3 |      4 |
| `shaft-two-accident`   | wage −0.10, 5 days        | yes     |      2 |      4 |
| `company-inspection`   | none                      | no      |      2 |      4 |
| `ore-strike-bonus`     | wage +0.15, 7 days        | no      |      2 |      5 |
| `bulk-shipment-landed` | supply_cost −0.15, 7 days | no      |      2 |      4 |
| `quota-squeeze`        | wage −0.15, 10 days       | yes     |      1 |      8 |
| `reactor-maintenance`  | none                      | no      |      1 |      4 |
| `new-contract`         | wage +0.10, 14 days       | no      |      1 |     10 |

The shaft accident involves injuries only, never deaths. Headlines and situations are written to
the world bible's tone.

**Roll.** `runEndOfDay(state, rng, colonyEvents = [])` adds a last step, run only when there is no
ending and after advancing to `newDay`. It uses the new RNG stream `'events'`, with constants in
`src/sim/tuning.ts`:

1. If `newDay < COLONY_EVENT_FIRST_DAY` (4) → no roll, no draw. (The starter golden's Day 1 close
   therefore does not move.)
2. `gap = newDay − lastEventDay`, where `lastEventDay` is null for the first event, giving
   `gap = newDay`. If `gap < COLONY_EVENT_MIN_GAP_DAYS` (3) → no roll, no draw.
3. One draw `r`. The event fires iff `r < min(COLONY_EVENT_MAX_P 0.5, COLONY_EVENT_P_PER_DAY 0.04 ×
(gap − 2))`.
4. If it fires, the pool is the events with `minDay ≤ newDay` that did not fire in the last 14 days.
   Each event's weight is `weight × (adverse && insolvencySinceDay !== null ? 0.5 : 1)`. If the
   pool is empty → no event. Otherwise a second draw picks one by cumulative weight, using a
   sim-local helper (the sim cannot import the narrator).
5. Apply each shove with `applyEconomyShove`, using `id = '{eventId}-d{newDay}-{i}'` and
   `startDay = newDay`.
6. Journal `colony_event_announced { day: newDay, eventId, headline, shoves }` (player-facing) after
   the shove entries. Append `{ day: newDay, eventId }` to `SimEconomy.colonyEventHistory` and keep
   the last 10 (persisted in the new `economy.colony_event_history_json`).

The orchestrator passes `COLONY_EVENTS` and persists the `'events'` stream position with the
close.

**Surfacing.**

- The game view gains `colonyBulletin: { headline, effects: string[] } | null`, built from the
  `colony_event_announced` whose `payload.day === game.day`. `effects` are plain-words lines from
  a content helper, `describeShove` (for example, "Supply costs up 20%, easing over 7 days").
- BetweenDays shows a `COLONY BULLETIN` panel above the plan. The Bar log renders the announcement
  line.
- The pending-summary request gains `colonyBulletin: string | null` (tomorrow's headline; old rows
  read null), under the heading `Overnight bulletin (news arriving at closing time):`.
- On the event day, the `colony-news` candidate (Contract 3) gives the room's reaction.

### 7. AI-drafted backstory

- Task `draft_player_backstory` (strong tier, 60 s) joins the required startup task list and
  `config.example.json` (6 tasks).
- Route `POST /api/backstory/draft { playerName, concept }`. `playerName` uses the existing create
  schema. `concept` is trimmed, 0..300 chars. On success the route returns 200 `{ backstory }`;
  once the automatic ladder is exhausted it returns 502 `{ error: 'ai_unavailable' }`.
- The prompt is the world bible plus the player's name and concept. It asks for a third-person,
  past-tense backstory of the keeper, 60–140 words, that names no colonist. Response: strict
  `{ backstory }`, trimmed, 60–140 words, ≤ 1,000 chars. A failure uses the normal ladder.
- No game exists yet, so nothing is persisted and **no `ai_log` row is written** (`ai_log.game_id`
  is NOT NULL). This is a deliberate exception, documented in `09` and `10`.
- UI (`NewGame.tsx`): a "Draft for me" control with an optional "A few words to start from" input.
  The draft fills the editable backstory field. While a draft is in flight the controls are
  disabled. On failure the screen shows "The draft didn't come through. Nothing was written." with
  Retry, and no substitute text. Creating the game sends the field's text as today; there is no
  written/drafted flag.

### 8. Journal and shared-schema additions

- Bookkeeping (not player-facing): `followup_consumed`, `followup_expired`,
  `relationship_step_refused`
- Player-facing: `colony_event_announced`
- Changed:
  - `beat_created` gains optional `class` and `mode`.
  - `relationship_kind_changed` gains optional `cause` and the new kinds.
  - Beat status and `pendingBeatView` add `window_open`, `closing`, `closing_failed`, and `mode`.
  - The game view adds `colonyBulletin`.
- `buildDaySlice` keeps `colony_event_announced` verbatim and skips the new bookkeeping types.
  `diaryEligibleColonists` is unchanged: beat participants are already covered through
  `beat_created`, and `relationship_step` targets arrive through `effect_applied`.

### 9. Migration 014 `drama-foundation` (forward-only, registered explicitly)

- `beats`: `mode TEXT NOT NULL DEFAULT 'decision'`, `class TEXT` (null for legacy rows, read as
  `colonist_player`), `followup_id INTEGER`
- `followups`: `created_day INTEGER NOT NULL DEFAULT 0`, `source_beat_id INTEGER`,
  `consumed_beat_id INTEGER`; backfill `expires_day = earliest_day + 7 WHERE expires_day IS NULL`;
  index `(game_id, status)`
- `relationships`: `kind_since_day INTEGER NOT NULL DEFAULT 0`
- `tavern`: `beat_budget_today INTEGER NOT NULL DEFAULT 3`
- `economy`: `colony_event_history_json TEXT NOT NULL DEFAULT '[]'`

Legacy games keep working. They load as `decision` beats, with live follow-ups that now expire, a
budget of 3 for the current day, no event history, and kinds held since day 0. Step 10 adds a
schema-13 `phase3.db` to the migration corpus, and `phase0.db`, `phase1.db`, and `phase2.db`
continue to upgrade.

### 10. Call accounting (ADR-0005 dated note)

Per evening: at most 4 scheduled beats at ≤ 2 calls each (decision: opening + resolution; window:
opening + closing or intervention; autonomous: 1), so ≤ 8 strong calls. Add 6 unprompted actions
and 1 summary, for at most 15 calls × 2 attempts. Colony events add no call site; their narration
is a scheduled beat inside the budget. `draft_player_backstory` costs one strong call (≤ 2
attempts) per click, before a game exists. No model names appear outside config files.

### 11. Automated gates

**(a) Economy.** The five Phase 2/3 gates run unchanged with `colonyEvents = []`, for both cast
sources. A new **gate 6, colony-event survival**, uses the competent policy with the real catalog:
250/250 seeds survive 84 days for both cast sources, the fifth-percentile closing cash is
≥ 50 scrip, and stock is never negative. Tuning moves catalog data only. A gate revision follows the
Phase 2 rule (evidence in `06` and `13`, keeper acceptance).

**(b) 30-day drama run** (network-free, fixture AI, ≥ 20 seeds, real orchestrator):

- Every evening fires ≤ its budget, and the mean number fired per evening is in [2.2, 3.6].
- A decision-mode scheduler beat is never created on the tick right after another decision beat.
- Consecutive scheduler beats in one evening share a class in ≤ 25% of adjacent pairs.
- Each of the five scheduler classes is ≥ 3% of all scheduler beats.
- No follow-up stays `live` past its `expires_day`. ≥ 50% of the follow-ups scheduled by day 23
  are consumed before they expire. The live count never exceeds 5.
- In ≥ 90% of seeds at least one colony event occurs. A `colony-news` beat fires on ≥ 80% of event
  days.
- A scripted romance sub-run reaches `lovers`, then `partners` 7+ days later. An early
  `become_partners` is refused with `too_soon`. A third person's `become_lovers` with either
  partner is refused with `already_committed`.
- Every prompt, including two-participant briefs with full diaries, stays within
  `PROMPT_BUDGET_CHARS`. Every Phase 3 colony gate still passes.
- Two runs from the same seed produce identical journals.

**(c) Performance** (the Phase 3 ceilings, unchanged): `advance` median < 50 ms and p95 < 150 ms
with 25 colonists; `GET /api/games/:id` < 200 ms on day 30.

**(d) Canonical fixtures:** the four Phase 1 scenarios plus six new ones (owned by the steps
below): **the brawl window**, **the intervention**, **the missing crate** (`07`'s continuity
acceptance scenario), **the company rep**, **the romance landing**, and **the supply ship**.

**(e) Live evals** (keeper-run at Step 11; costs money): `npm run evals -- --suite contract`
reports first-pass and after-retry validity per task. The target is ≥ 95% first-pass on the
keeper's configured models for `narrate_beat` (all four variants), `resolve_player_action`,
`daily_summary`, and `draft_player_backstory`.

## Session plan

### Step 0 — Accept and publish the Phase 4 contract

**Owns:** `15`, `03`, `04`, `05`, `06`, `07`, `08`, `09`, `10`, `11`, `12`, `13`, `14`,
`GLOSSARY.md`, `OPEN_QUESTIONS.md`, ADR-0005 (dated note), this plan's status.

**Change:** publish each contract into its owning spec with a dated note:

- modes, scheduler, seeds, follow-ups, and colony-event beats (`07`)
- interventions and no timeout (`08`)
- `effects/v2`, `relationship_step`, follow-up rules, narrate variants, summary threads and
  bulletin, `draft_player_backstory`, and `push_economy_index` remaining unexposed (`09`)
- kinds v2 and romance (`04`, `05`)
- the event roll in the close pipeline (`03`)
- the catalog and gate 6 (`06`, `13`)
- migration 014 and the `ai_log` exception (`10`)
- window/closing protocol and the draft route (`11`)
- bulletin, Bar window state, and NewGame draft (`12`)
- the dated scope note (`14`)
- glossary terms: intervention window, colony bulletin, relationship step
- roadmap status (`15`: Phase 4 in progress)

Move these resolved questions out of `OPEN_QUESTIONS.md` into the owning specs:

- decision-beat timeout: **none**. Decision beats wait indefinitely; ticks do not advance while
  one is pending, and wall-clock time never matters (ADR-0003).
- global events: **news-only**, as authored bulletins plus a room-reaction beat
- live follow-up cap: **5**
- romance orientation: **narrator-implicit**
- witness effects: **effect-driven only**, with no deterministic witness step
- the candidate-weight formula

Record the call accounting in ADR-0005. Note in `15` that the Phase 3 live cast eval is still
pending and is not a Phase 4 prerequisite. No runtime code changes.

**Verify:** terminology and ordering agree across docs; `npx prettier --check` on changed docs;
`git diff --check` clean.

**Demo/done gate:** a reviewer can answer every Phase 4 design question from the numbered specs and
this plan without inference. This plan's status is set to Accepted.

### Step 1 — Migration 014 and the mapping foundation (no behavior change)

**Owns:** `src/store/migrations/014-drama-foundation.ts`, the migration registry,
`src/store/{gameRepo,beatRepo,followupRepo}.ts`, `src/sim/types.ts` (`SimRelationship.kindSinceDay`,
`SimTavern.beatBudgetToday`, `SimEconomy.colonyEventHistory`), `src/orchestrator/stateMapping.ts`,
store tests, and `10` if any detail changes.

**Change:** add the columns, the backfill, and the index from Contract 9. Extend the row types,
load/save, and the sim mappings. `BeatRow` gains `mode`, `class`, and `followupId`. `FollowupRow`
gains `createdDay`, `sourceBeatId`, and `consumedBeatId`. Do not add any new kind values to the
type yet (Step 6). No tick, close, brief, or UI behavior changes.

**Tests:** the migration applies transactionally and idempotently; the per-game and ledger versions
agree; the `expires_day` backfill; a round-trip of every new field; `phase0.db`, `phase1.db`, and
`phase2.db` upgrade to 14 with journal, RNG, and pending work untouched; a legacy game plays another
unchanged tick.

**Run:** focused store tests, then `npm run ci`. No golden or snapshot may change.

**Demo/done gate:** a Phase 3 game migrates to schema 14, reloads identically, and plays an
unchanged tick.

### Step 2 — Follow-up contract hardening and grounded foreshadowing

**Owns:** `src/narrator/validate.ts` (follow-up rules; `ValidationContext.currentDay` and
`liveFollowupCount`), `src/store/followupRepo.ts` (`countLive`, `listLive`, `expireThrough`),
`src/orchestrator/{beats,orchestrator}.ts` (context, persistence fields, the expiry pass in the
close transaction), `pendingSummaryRepo.ts` (`liveFollowups`), `src/narrator/diary.ts` (the summary
prompt section), journal schemas, tests, and the summary prompt snapshot.

**Change:** implement Contract 4 exactly. Add `followup_expired` (bookkeeping). Consumption is
Step 5.

**Tests:** the clamp table at every boundary; null expiry; participant rules (zero, four,
duplicate, player-only, unknown); one per response; the live cap at 4, 5, and 6; the expiry pass on
the boundary day; journal and status atomic with the close; an old pending row without
`liveFollowups`; the summary prompt with 5 threads within budget; the `followupHint` sugar is not
applied. **Re-bless the summary prompt snapshot deliberately** and list it in the report.

**Run:** focused narrator/orchestrator tests, then `npm run ci`. The starter sim golden must not
move.

**Demo/done gate:** a fixture resolution schedules a follow-up with out-of-range days that are
clamped and persisted; the night's summary request lists it; it expires silently after its window
when nothing consumes it.

### Step 3 — Beat modes, intervention windows, and closing

**Owns:** `src/store/beatRepo.ts` (statuses, `findOpenWindow`, `setBeatWindowOpen`,
`setBeatClosing`, `setBeatClosingFailed`), `src/orchestrator/{beats,orchestrator,inFlight}.ts`,
`src/narrator/{tasks,validate,brief}.ts` (variants, `What already happened:`),
`src/shared/{api,journal}.ts`, `src/server/app.ts` (`/act` intervention, `/retry-beat`),
`src/ui/Bar.tsx`, tests, and prompt snapshots.

**Change:** implement Contract 1 end to end. Beats with a non-`decision` mode are created in tests
through a beat-repo helper with a test seed; the scheduler that produces them is Step 5. Make
`runBeatOpening` branch on mode for the status after success. Add `runBeatClosing`. Wire closing
into `advance`'s tick transaction. Route `/act` to the intervention when a window is open, before
the unprompted path, and without touching the counter.

**Tests:**

- each mode's full lifecycle
- autonomous and window narration with open-invitation text → retry
- window close on advance in the same transaction as the tick; no beat fires on the closing tick
- intervention success, failure → `awaiting_input`, then retry and `/pass`
- intervention does not move the unprompted counter, and works at cap 6
- `closing_failed` → `/retry-beat`
- crash seams: after the window opens, mid-closing, and mid-intervention
- `closeDay` refuses with a window open
- `pendingBeatView` schema
- the tick-8 downgrade helper

**Canonical fixtures:** **the brawl window** (a window opens; the player advances; the closing
applies relationship and memory effects to both participants) and **the intervention** (same
opening; "I put myself between them" → `played`; keeper-edge and participant effects within
clamps). New prompt snapshots for the three new variants, reviewed.

**Run:** focused tests, then `npm run ci`.

**Manual checks:** with a test-injected window beat in dev, the Bar shows the placeholder, no meter
appears, and both Advance and typing work; keyboard-only flow.

**Demo/done gate:** an injected window beat can be stepped into or left to close on the next hour,
each path ends `resolved`, and a restart mid-closing resumes identically.

### Step 4 — Seed library and casting v2

**Owns:** `src/content/beat-seeds.ts`, `src/narrator/casting.ts` (new hints, `strict`, pair
enumeration, `castPair`), content and casting tests.

**Change:** implement Contract 2: the new `BeatSeed` shape, the 21 seeds with authored situations,
the two system seeds, and pair conditions. `castParticipant` keeps its signature for single
seeds, and its existing tests must still pass.

**Tests:** every condition at its boundary, including a missing edge; strict versus non-strict
fallback; pair enumeration order and weights; determinism; content rules from Contract 2; no
seed is unreachable (each has a constructed state that makes it eligible).

**Run:** focused tests, then `npm run ci`. The starter golden does not move.

**Demo/done gate:** a constructed 25-colonist state makes each seed eligible in turn, and pair
casting picks a spotlight-weighted pair deterministically.

### Step 5 — The scheduler

**Owns:** `src/narrator/scheduler.ts`, `src/content/pacing.ts`, `src/orchestrator/beats.ts`
(`planEvening`, `planBeatForTick`, `createFiredBeat`, follow-up consumption, removal of
`scheduleNextBeat`/`prepareBeatFiring`), `src/orchestrator/{orchestrator,castGeneration}.ts` call
sites, `src/store/{beatRepo,followupRepo}.ts` (today's fired beats, eligible follow-ups, consume),
journal schemas, tests, and prompt snapshots for tavern-decision, pair, and follow-up briefs.

**Change:** implement Contract 3 exactly. The `colony-news` candidate is wired but inert until
Step 7, when today's event exists. Add `followup_consumed`.

**Tests:**

- budget mapping at the 0.25 and 0.75 boundaries
- each per-tick guard in order, and the draw count per path (no draw where the contract says none)
- the fire probability; the tick-8 guarantee
- cooldown; class repeat; seed recency; same-seed-once-per-evening
- follow-up eligibility window and presence
- consumption atomic with the tick
- legacy `scheduled` rows ignored, then expired at close
- determinism and RNG positions across a mid-evening restart
- a 20-seed × 30-day pacing statistic (the Contract 11(b) pacing bullets)

**Canonical fixtures:** **the missing crate** (`07`: a resolution schedules a follow-up; the summary
request grounds it; when it becomes eligible the scheduler casts it with the continuation weight
and consumes it; crash and reopen at every boundary preserve the hint, eligibility, and status)
and **the company rep** (a tavern decision with no colonist participants; the keeper refuses;
reputation and money effects are clamped; a follow-up is scheduled).

**Run:** focused tests, then `npm run ci`. The starter sim golden does not move (the scheduler is
orchestrator-side); the crash and colony reports may move, and each diff is explained.

**Manual checks:** play two live evenings; there are 2–4 beats per evening, mixed in class, and at
least one colonist↔colonist beat.

**Demo/done gate:** a seeded 14-day run shows every scheduler class, budgets honored, cooldowns
respected, and one follow-up consumed on a later day.

### Step 6 — Romance arcs and kinds v2 (`effects/v2`)

**Owns:** `src/shared/effects.ts`, `src/sim/{effects,relationships,tuning,types}.ts`,
`src/narrator/{validate,brief,tasks}.ts`, `src/content/glimpses.ts`, `src/server/app.ts`
(personnel kind word), journal schemas, the eval scenario, tests, and prompt snapshots.

**Change:** implement Contract 5 exactly, including `availableRelationshipSteps` lines in briefs
and the task instruction. `recomputeKinds` gains `day`; update every caller (`applyEffects`, the
off-screen step).

**Tests:**

- parity tests for the new `oneOf` entry
- validator rules (keeper edge outside resolution; non-participant; self; two per response)
- every gate at its boundary; one partner at a time, including the keeper
- `too_soon`
- automatic estrangement; estranged stickiness and the rivals exit
- `kindSinceDay` updates
- refused steps journal no `effect_applied`
- brief lines appear only when available
- personnel words
- old `effects/v1` journal rows still parse

**Canonical fixture:** **the romance landing** (a colonist→player edge above the gates; the keeper's
response; the AI proposes `become_lovers`; the kind becomes `lovers`; personnel shows "your lover";
the same proposal below the gates is refused and journaled).

**Run:** focused tests, then `npm run ci`. The starter golden should not move (no kind changes on
Day 1); if it does, stop and explain. **Re-bless prompt snapshots deliberately** and list each one.

**Demo/done gate:** a scripted arc goes `neutral → lovers → partners`, and a later `separate` gives
`estranged`, with every transition journaled and briefs listing only the available steps.

### Step 7 — Colony events

**Owns:** `src/content/colony-events.ts`, `src/content/` (`describeShove`), `src/sim/{endOfDay,
tuning,types}.ts`, `src/orchestrator/orchestrator.ts` (catalog, `'events'` positions, bulletin and
summary request), `pendingSummaryRepo.ts`, `src/narrator/diary.ts` (bulletin section),
`src/shared/{api,journal}.ts`, `src/server/app.ts` (player-facing type, `colonyBulletin`),
`src/ui/{BetweenDays,Bar}.tsx`, `src/headless/*` (gate 6, report), `06`, `13`, and tests.

**Change:** implement Contract 6 and the colony-news candidate's activation. Existing harness gates
pass `[]`; add gate 6.

**Tests:**

- the roll guards (first day, gap, probability table)
- pool exclusion of recent events; insolvency weighting
- shove ids and `startDay`
- the index change visible in the next-morning restock quote
- no roll on a bankrupt close
- history capped at 10; the `'events'` positions persisted and resumed after a mid-close crash
- `describeShove` wording
- `colonyBulletin` view; summary request bulletin (old rows null)
- colony-news fires on the event day
- gate 6 for both cast sources; a deliberately broken catalog fixture fails gate 6

**Canonical fixture:** **the supply ship** (a forced event at close: the shove is applied, the
bulletin is player-facing, the quote reflects the index, and next evening's colony-news beat
narrates the room's reaction).

**Run:** focused tests, `npx vitest run src/headless` repeatedly to detect flakes, re-bless the
economy report after review, then `npm run ci`. The starter golden **must not move** (no roll
before Day 4); assert this.

**Manual checks:** BetweenDays bulletin layout at ~375 px; keyboard reading order.

**Demo/done gate:** over a seeded 30-day run, events occur, each one's shove shows up in the
economy and the quotes, the bulletin reads plainly, and gate 6 is green.

### Step 8 — AI-drafted backstory

**Owns:** `src/narrator/{tasks,backstory}.ts`, `src/shared/{api,effects}.ts` (schemas),
`src/server/{app,index}.ts`, `config.example.json`, `src/ui/{NewGame,api}.tsx/ts`,
`src/evals/scenarios.ts`, and tests.

**Change:** implement Contract 7.

**Tests:** validation (short, long, empty, extra keys, hostile oversized text); the two-attempt
ladder → 502 with no partial text; schema bounds on the route; startup now requires 6 tasks; no DB
write and no `ai_log` row on the draft route; the prompt snapshot.

**Run:** focused tests, typecheck/build, then `npm run ci`.

**Manual checks:** draft with and without a concept; edit the draft; create the game; failure →
Retry; keyboard-only; ~375 px.

**Demo/done gate:** a player drafts, edits, and creates a game, and the stored backstory is the
edited text.

### Step 9 — The eval suite

**Owns:** `src/evals/{run,scenarios}.ts`, a new `src/evals/contractSuite.ts`, and `13`.

**Change:** add `npm run evals -- --suite contract [--reps N]`. It runs every scenario N times
(default 3) and reports, per task (and per `narrate_beat` variant), first-pass and after-retry
validity and stance correctness, written as a JSON report under the existing results directory. Add
scenarios for:

- a decision opening for each of the three decision classes
- an autonomous colonist↔colonist beat
- a window opening and a window closing
- an intervention
- colony-news
- a follow-up beat
- a romance-step resolution (available, and not available)
- the daily summary with threads and a bulletin
- the backstory draft

It is never part of CI.

**Tests:** network-free tests of the suite's aggregation and report shape against fixture AI;
`npm run evals` without `--suite` is unchanged.

**Run:** `npm run ci`. Live evals are **not** run unless the keeper asks (report that).

**Demo/done gate:** a fixture-AI dry run of the contract suite produces a well-formed report that
covers every task and variant.

### Step 10 — 30-day drama run, crash-matrix additions, `phase3.db` fixture

**Owns:** `src/orchestrator/{colonyHarness,colonyRun.test}.ts` (fixture AI for every mode, steps,
follow-ups, events), a new `src/orchestrator/reports/drama-30-day.json`, `crashMatrix.test.ts`,
`fixtureCompat.test.ts`, `src/store/fixtures/phase3.db` (+ README), `13`, and `10`.

**Change:** extend the network-free colony runner so its fixture AI produces schema-valid,
budget-respecting output for all narrate variants, interventions, follow-up scheduling, and romance
steps. Assert every Contract 11(b) and (c) gate. Add these seams to the crash matrix:

- fired-beat create
- follow-up consume
- autonomous apply
- window open, closing start, closing apply
- intervention create and resolve
- follow-up expiry at close
- event roll at close
- relationship-step apply

Check in a schema-13 `phase3.db`, generated by running the real Phase 3 revision `28a05cd`, and add
it to `fixtureCompat`: migrate to 14, play a day with the new scheduler, close, manage, reopen.

**Tests:**

- all gates; same-seed equality
- each injected failure → reopen → resume equals an uninterrupted run
- journals are append-only
- at-most-once for: beats per tick, follow-up consumption and expiry, event announcements, shoves,
  kind changes

**Run:** focused tests repeated to detect flakes; inspect fixture and report diffs; then
`npm run ci`.

**Demo/done gate:** the documented crash matrix is green, all five fixture DBs migrate and play, and
the committed drama report shows every gate passing.

### Step 11 — Phase 4 integration, manual playtest, live evals, closeout

**Owns:** all Phase 4 owning docs, `playtests/PHASE_4_CLOSEOUT.md`, roadmap status,
golden/snapshot review notes, and only defects found by integration.

**Change:** play at least five consecutive evenings with a live model, covering every class, at
least one intervention, at least one follow-up returning, a colony event, and a romance step.
Fix only Phase 4 defects. Record deferred ideas in `OPEN_QUESTIONS.md` without pulling them
forward. Run `npm run evals -- --suite contract` (keeper-approved; costs money) and record the
results. When every gate passes, mark Phase 4 complete and Phase 5 next in `15`.

**Verify:** `npm run ci`; all six economy gates; the Phase 3 colony gates and the Phase 4 drama
gates; the crash matrix; reviewed golden and snapshot diffs; the manual checklist below.

**Manual checklist (human, record in the closeout):**

- [ ] Evenings carry 2–4 beats with varied classes, and the pacing feels good, not crowded.
- [ ] A colonist↔colonist window can be stepped into or left, and both feel consequential.
- [ ] A thread scheduled on one night returns on a later night and lands.
- [ ] A colony bulletin reads plainly, its economy effect is visible, and the room reacts that
      evening.
- [ ] A romance arc progresses believably, and no status change appears that the narration did
      not show.
- [ ] A drafted backstory is tonally right and editable.
- [ ] The summary foreshadows only threads that exist.

**Demo/done gate:** the roadmap exit statement is literally true:

- multi-evening playtests show arcs that continue and land
- the pacing distribution matches design
- the four canonical scenarios plus six new ones pass as fixtures
- the eval harness reports ≥ 95% first-pass contract compliance on the keeper's configured models

Model qualification across ≥ 2 endpoint configs remains Phase 5.

## Fresh-chat execution template

For each new chat, give the agent one step number and this instruction:

> Implement only Step N from `docs/PHASE_4_IMPLEMENTATION_PLAN.md`. Read `AGENTS.md`, the plan's
> prerequisites, and the owning numbered specs first. Inspect and preserve existing working-tree
> changes. Confirm the previous step's gate from repository evidence, implement the step through its
> tests and docs, run the named focused checks and `npm run ci`, and report changed files, migrations,
> deliberate golden/snapshot diffs, manual checks, and anything not run. Do not start Step N+1.

If the previous gate is not actually satisfied, the session fixes or reports that prerequisite; it
does not silently build on a broken boundary.

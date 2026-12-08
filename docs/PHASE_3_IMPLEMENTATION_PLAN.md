# Phase 3 Implementation Plan — The Colony

Status: Accepted 2026-12-08 (Step 0 published the contracts; runtime work begins at Step 1)
Prepared: 2026-12-08
Predecessor: `PHASE_2_IMPLEMENTATION_PLAN.md` (complete; closeout in `playtests/PHASE_2_CLOSEOUT.md`)

This plan divides Phase 3 into session-sized, testable boundaries. Each numbered step is intended
to be completed in a fresh chat after the preceding step is accepted and green. A step is complete
only when its code, schemas, migrations, tests, fixtures, and owning docs agree.

The contracts below were proposed on 2026-12-08, after the keeper settled four product decisions
(see "Keeper decisions"). Step 0 published them into the owning numbered specifications on
2026-12-08, and they are binding. Runtime work begins at Step 1.

The implementing agent should make almost no product or architecture decisions. Where this plan
gives an exact constant, table, route, or ordering, use it. Where this plan conflicts with the code
or a binding doc in a way it does not already flag, stop and report (see `AGENTS.md`).

## Keeper decisions (2026-12-08)

1. **Diaries are hidden.** Personnel files never show diary text. Diaries are prompt context only.
2. **The tavern has 12 seats.** Arrivals past capacity are turned away.
3. **The cast is generated in 5 sequential batches of 5.** Progress and retry are persisted per batch.
4. **Past the soft cap of 6 unprompted actions per evening, the game answers with an authored
   fatigue line and makes no AI call.**

## Verified baseline (read from the code on 2026-12-08)

- Schema version is 10; the next migration is **011**. Migrations are listed explicitly in
  `src/store/migrations/index.ts` (`CURRENT_SCHEMA_VERSION` derives from the last entry).
- Cast: the 5-colonist `STARTER_CAST` (`src/content/starter-cast.ts`) is created synchronously by
  `createNewGame` (`src/orchestrator/orchestrator.ts`, ~L81). `POST /api/games` calls it with no AI.
- Jobs: there is no roster. Job drink preferences are hard-coded in `menuItemWeight`
  (`src/sim/tick.ts`, ~L127): hauler/welder +2 cheap; admin/med-tech +2 premium; botanist +2 standard.
- `TRAITS` (`src/content/traits.ts`) has 10 entries: hot_headed, melancholy, gregarious, private,
  romantic, stoic, generous, suspicious, homesick, dry_witted.
- `SimColonist` (`src/sim/types.ts`) has no `status`, health flags, or diary. `SimRelationship` has
  no `kind`. Presence is `present` + `departsAfterTick`, stored in `colonists.presence_json`.
- Memories exist only in the `memories` table (`memoryRepo.ts`). `topMemoriesByColonist` is K=5 by
  importance, day, id. There is no decay. `add_memory` emits `memory_added`; the orchestrator's
  `persistAppliedEffects` (`beats.ts`) inserts the row.
- No `diaries` or `flags` table, and no background task queue. The durable-work pattern to copy is
  `pending_day_summaries` (migration 005, `pendingSummaryRepo.ts`) plus `inFlight.ts`.
- `daily_summary` returns narration only (`DAILY_SUMMARY_JSON_SCHEMA` in `src/shared/effects.ts`;
  `effects` has `maxItems: 0`). `aiResponseEnvelopeShape` is non-strict, so extra keys are silently
  stripped.
- `runEndOfDay(state)` (`src/sim/endOfDay.ts`) takes no RNG. There is no off-screen step.
- Casting (`src/narrator/casting.ts`) is a uniform pick among hint-eligible present colonists. One
  beat per evening is scheduled by `scheduleNextBeat` (`src/orchestrator/beats.ts`), with a single
  participant.
- Beat briefs (`src/narrator/brief.ts`) include hot context for participants only. `roomOccupants`
  lists every present colonist with no cap. There is no prompt budget. `backstory` is never sent.
- Unprompted actions do not exist: `playerActedPayload.beatId` is required, and the Bar input is
  disabled unless a beat is awaiting input.
- `GET /api/games/:id` returns the whole player-facing journal history. `colonistView` is only
  `{id, name, present, glimpse}`. There is no roster UI.
- `ai_task_failed.task` is a closed enum of 3 tasks. `src/server/index.ts` requires exactly 3 tasks
  at startup. `renderRoutineEvent` (`src/content/templates.ts`) assumes at most 5 colonists.
- RNG streams in use: `arrivals`, `purchases`, `mood`, `scheduler`.
- `src/headless/economyHarness.ts` is pure-sim; `EconomyTuning.cast` accepts any `ColonistSeed[]`.
- `src/evals/run.ts` runs only `resolve_player_action` scenarios.
- Fixture AI: `createFixtureAiClient` (`src/ai/index.ts`), keyed by task name.

## Phase boundary and non-goals

**In:**

- AI-generated 25-colonist cast for new games, in 5 batches
- Tavern capacity (12 seats)
- Coarse off-screen daily colonist step
- Relationship kinds `neutral | friends | rivals`
- Memory importance decay
- Diaries: nightly lines from `daily_summary`, background `compress_diary`
- Prompt budgets and a bounded day slice
- Spotlight rotation in beat casting
- Unprompted player actions with a soft cap
- Personnel files UI (diaries hidden)
- Bounded journal payload on `GET /api/games/:id`
- A 30-day headless colony run
- Re-tuning the economy for 25-colonist casts

**Out (do not pull forward):**

- `lovers`, `partners`, `married`, `estranged`, `family` kinds and all romance progression (Phase 4)
- `set_flag`, health flags, and any injury system
- The full scheduler (2–4 beats/evening), colonist↔colonist beats, intervention windows, consuming
  follow-ups, global events, authored-seed breadth (Phase 4). Phase 3 keeps **one beat per evening**.
- `draft_player_backstory`, the settings screen, portraits, death, departure, marriage
- Shift schedules: every colonist is treated as off-shift in the evening. This resolves the open
  question in `03`.
- Adding colonists to existing games. A legacy 5-colonist game stays at 5 (population change is
  post-MVP, and a migration cannot call AI).
- No new runtime or dev dependency. If one seems needed, stop and report; it requires an ADR note.

## Accepted contracts

### 1. Cast archetypes (pure sim)

New `src/sim/cast.ts` exports `rollCastArchetypes(rng, roster)`. Roster data lives in new
`src/content/cast-roster.ts` and is passed in as a parameter because `sim/` imports nothing. It uses
a new RNG stream named `'cast'`.

Job roster (25 slots):

| Job       | Count | Wage range |
| --------- | ----: | ---------- |
| hauler    |     5 | 16–19      |
| welder    |     3 | 19–22      |
| driller   |     3 | 18–21      |
| mechanic  |     3 | 19–22      |
| geologist |     3 | 21–24      |
| med-tech  |     2 | 21–24      |
| comms     |     2 | 17–20      |
| admin     |     2 | 16–19      |
| botanist  |     2 | 16–19      |

Draw order (all from stream `'cast'`):

1. Fisher-Yates shuffle of the 25 job slots; colonist ids are 1..25 in shuffled order.
2. Per colonist, in id order, one value each in this exact order:
   - age: integer 22–60
   - pronouns: she/her 0.45, he/him 0.45, they/them 0.10
   - sociability: integer 15–90
   - trait count: 2 with p = 0.7, otherwise 3
   - traits: drawn without replacement from the 10 traits, redrawing any that would create a
     conflict pair — (gregarious, private) or (stoic, hot_headed)
   - wage rate: integer within the job's range
   - starting cash: integer 20–80
   - mood: integer −10..30
   - `archetypeHint`: one string drawn without replacement from a pool of **at least 30** authored
     hints in `cast-roster.ts` (for example "sends most of their pay home", "on a second contract
     after a divorce")

`JOB_ITEM_BONUS` replaces the hard-coded job branch in `menuItemWeight`, as data in
`src/sim/tuning.ts`: hauler, welder, driller, mechanic → +2 cheap; admin, med-tech, geologist → +2
premium; botanist, comms → +2 standard. The five starter-cast jobs keep exactly their current
mapping, so the starter golden does not move.

The archetype carries only stats and the hint. Names, backstories, and bio facts come from the AI
(Contract 8). The archetype set is deterministic from the game seed and is persisted before any AI
call.

### 2. Tavern capacity

`TAVERN_SEATS = 12` in `src/sim/tuning.ts`.

- Arrival draws keep their current interleaved order, including the stay-duration draw, so RNG
  positions are unchanged when the room is not full.
- Would-be arrivals (those whose arrival roll succeeded) beyond the free seats are ranked by
  `roll / p` ascending; the first `freeSeats` are admitted. The rest are not admitted and each
  emits `colonist_turned_away { colonistId, name }`.
- A colonist turned away stays absent this tick and may try again next tick.
- With 12 or fewer present after admissions, results are byte-identical to today. The 5-colonist
  starter golden **must not move** in the step that adds this.

### 3. Off-screen daily step

`runEndOfDay(state, rng)` gains an `rng` parameter. A new step runs **after payday wages and before
solvency evaluation**. It uses RNG stream `'offscreen'`, never touches tavern cash, and so leaves
the Phase 2 economy ordering untouched.

New `SimColonist.presentTicksToday: number[]` — each tick appends the tick number for every present
colonist; it is persisted inside `presence_json` (missing reads as `[]`) and cleared by the step.

Steps, in order (all constants in `src/sim/tuning.ts`):

1. **Mood.** One `'offscreen'` draw `r` (0..1) per colonist in id order:
   `mood += round((r * 2 − 1) * 4) + traitBias + (payday ? 3 : 0)`, then clamp to −100..100.
   traitBias: melancholy −2, homesick −1, gregarious +1 (summed over the colonist's traits).
2. **Co-presence.** For each unordered pair (a < b) whose `presentTicksToday` lists share ≥ 2 ticks:
   +1 affinity on both directed edges (create the edge if absent).
3. **Co-work.** One draw per same-job pair, in (a < b) order. If `r < 0.10`: +1 affinity both edges.
4. **Decay.** Each colonist↔colonist edge with 0 < |affinity| ≤ 15 that gained nothing today moves
   1 toward 0. Edges involving the player never drift (consequences stick, P2).
5. Drift gains never push an edge above +30; an edge already above +30 is not changed by drift.
6. Clear `presentTicksToday`; recompute relationship kinds (Contract 4).

Emits the bookkeeping entry `offscreen_day_simulated { day, moodShifts: [{colonistId, from, to}],
relationshipShifts: [{source, target, from, to, reason: 'copresence'|'cowork'|'decay'}] }`.

Mood drift runs after the existing end-of-day relax (`END_OF_DAY_MOOD_RELAX`). Starter-cast
goldens will change in the step that adds this; that diff is reviewed and explained, not blind.

### 4. Relationship kinds

New pure `deriveKind` in `src/sim/relationships.ts`. `SimRelationship` gains `kind`.

- **Colonist↔colonist** is symmetric: both directed edges store the same kind.
  - `friends` when both directions have affinity ≥ 40.
  - `rivals` when both directions have affinity ≤ −40.
  - Hysteresis: an existing `friends`/`rivals` kind is kept until either direction's affinity falls
    inside ±30; then it becomes `neutral`.
- **Colonist→player** edges use their own affinity only, with the same thresholds and hysteresis.
- Kinds are recomputed after `applyEffects` and after the off-screen step. Each change emits the
  bookkeeping entry `relationship_kind_changed { source, target, from, to }`.
- The AI cannot set a kind. There is no effect for it.
- Reserved for Phase 4 and never produced here: `lovers`, `partners`, `married`, `estranged`,
  `family`.

Resolves the symmetry question in `05` / `OPEN_QUESTIONS.md`.

### 5. Memory decay

New pure `effectiveImportance(importance, ageDays)` in `src/sim/memory.ts`.

- Importance 5 never decays.
- Importance 4, 3, 2, 1 lose 1 point every **60, 30, 14, 7** days respectively, floor 0.
- Effective importance 0 drops out of hot context. Rows are never deleted.
- Hot memories rank by effective importance desc, then day desc, then id desc; K = 5.
- The store query stays bounded: `importance = 5 OR day > currentDay − 240`, `LIMIT 50` per colonist
  (ordered by importance desc, day desc, id desc); JS then ranks by effective importance.

Resolves the memory-decay tuning question in `05` / `OPEN_QUESTIONS.md`.

### 6. Diaries

Table `diaries(game_id, colonist_id, opening TEXT NOT NULL DEFAULT '', entries_json TEXT NOT NULL
DEFAULT '[]', compressed_through_day INTEGER NOT NULL DEFAULT 0, updated_day INTEGER NOT NULL
DEFAULT 0, PRIMARY KEY (game_id, colonist_id))`. `entries_json` is `[{day, text}]`. Rows are created
lazily. This replaces the single `text` column sketched in `10`.

**Nightly lines.**

- At close, a pure narrator function `diaryEligibleColonists(dayEntries)` lists every colonist with
  activity that day: arrived, turned away, ordered, stock_out, beat participant, memory added, or
  effect target.
- The pending-summary `request_json` gains `diaryColonists: [{id, name}]`. Old rows read it as `[]`.
- `daily_summary` gets a task-specific schema `{ narration, effects: [] (max 0), diaryLines:
[{colonistId, text ≤ 280 chars}] }`. Diary lines are first-person-ish, past tense, tone rules apply.
- Validation: each line's `colonistId` must be in the eligible list; at most one line per colonist.
  Extra/invalid lines are dropped and audited as `diary_line_rejected { colonistId, reason }`. If more
  than 50% of the supplied lines are invalid, the whole response fails (normal retry ladder).
  Missing lines are allowed.
- The summary success transaction appends `diary_entry_added { colonistId, day, text }` for each
  accepted line and updates the `diaries` rows. If any diary now exceeds `DIARY_MAX_WORDS = 800`
  (opening + entries) and has no open compression, the same transaction inserts a
  `pending_diary_compressions` row.

**Compression.**

- Task `compress_diary` (cheap tier). Request: `{ colonistId, throughDay, openingBefore,
entriesToCompress }`. `entriesToCompress` is every entry except the newest entries whose words total
  ≤ `DIARY_KEEP_RECENT_WORDS = 400`; `throughDay` is the day of the newest compressed entry.
- Response: `{ opening: string ≤ 900 chars }`.
- Applying is idempotent and happens only if `compressed_through_day < throughDay`. It replaces
  `opening`, removes entries with `day ≤ throughDay`, sets `compressed_through_day`, and journals
  `diary_compressed { colonistId, throughDay, wordsBefore, wordsAfter }`.
- Table `pending_diary_compressions(game_id, colonist_id, requested_day, through_day, request_json,
status 'pending'|'failed'|'complete', created_at, completed_at, PRIMARY KEY (game_id, colonist_id,
requested_day))`.

**Runner.**

- Starts after the daily summary completes, sequential per game, tracked in `inFlight.ts`, never
  blocks `openDay`.
- On failure the row becomes `failed` and `ai_task_failed { task: 'compress_diary' }` is journaled.
  The next successful daily close resets `failed` rows to `pending` (once per night).
- The startup integrity check resumes only `pending` rows.
- **ADR-0007 gets a dated clarification (Step 0):** background maintenance tasks retry nightly,
  bounded, and invisibly to the story; story-bearing tasks keep explicit player retry and no
  substitute prose.

**Prompt use.** A diary enters a prompt only for the participants of a beat, as a section headed
`Diary (private context; never quote):` containing opening + entries. Diaries are never shown to the
player (keeper decision 1).

### 7. Prompt budgets and the day slice

`PROMPT_BUDGET_CHARS` (in `src/narrator/`), applied to the user prompt:

| Task                                     | Budget (chars) |
| ---------------------------------------- | -------------: |
| `narrate_beat` / `resolve_player_action` |         16,000 |
| `daily_summary`                          |         14,000 |
| `generate_colonist`                      |          8,000 |
| `compress_diary`                         |          8,000 |

- A deterministic guard trims in this order until the prompt fits: oldest diary entries first, then
  diary opening, then lowest-effective-importance memories beyond the top 3. It never trims sim
  facts, the menu, or the player's text.
- Tests assert no prompt exceeds its budget. If a measured baseline already exceeds a budget, the
  step reports it; it does not raise the budget.
- `roomOccupants` is bounded by the 12 seats (Contract 2).
- `renderDaySlice` (currently in `orchestrator.ts`) moves to narrator as `buildDaySlice`. It keeps
  beat, summary, ledger, and economy lines verbatim and collapses arrivals, departures, orders, and
  turned-away entries into **one tally line per colonist** ("Okafor: arrived 3×, 5 drinks, turned
  away 1×").

### 8. Cast generation lifecycle

**Starting a game.**

- `POST /api/games` runs one transaction: create the game with `status = 'generating'` (a new
  value; the column has no CHECK constraint), the player row, `game_created`, rolled archetypes
  stored as 5 `cast_generation_batches` rows (slots 1–5 each), and RNG positions. Returns `{ id }`,
  then starts `runCastGeneration` asynchronously (tracked in `inFlight.ts`).
- Tavern, menu, and economy rows are inserted at finalize, not at game creation.
- `createNewGame` with `STARTER_CAST` **remains** as the test, dev, and golden path. It is not
  reachable from HTTP in production.

**Batch.**

- Batches run sequentially, one `generate_colonist` call each. The request includes the world bible,
  the 5 archetypes (id, job, age, pronouns, traits, `archetypeHint`), the player's name, and the
  names already taken.
- Response: `{ colonists: [{ slot: 1..5, nameCandidates: string[1..3], backstory, bioFacts:
string[2..4] }] }`.
- Validation:
  - exactly one entry per slot, slots unique
  - each name candidate matches `^[A-Za-zÀ-ÿ' -]{2,24}$`
  - the chosen name is the **first candidate** that is unique, case-insensitively, against names
    already taken, names chosen earlier in the same batch, and the player's name; if none is
    unique, the response fails (retry ladder)
  - backstory 80–180 words
  - each bio fact ≤ 120 chars (`BIO_FACT_TEXT_MAX_CHARS`)
  - tone rules in the prompt; no explicit-content or gore (the world bible already states them)
- Success: one transaction marks the batch `complete`, stores the validated result, journals
  `cast_batch_generated { batch, names }`, and writes `ai_log` attempts.
- Failure after the bounded ladder: the batch is marked `failed`, `ai_task_failed { task:
'generate_colonist' }` is journaled, generation stops, and the game stays `generating` behind an
  explicit retry (ADR-0007).

**Finalize.** One idempotent transaction after batch 5: insert the 25 colonists, the tavern, menu,
and economy rows, journal `cast_generated { colonists: [{id, name, job}] }`, call
`scheduleNextBeat(day 1)`, save RNG positions, and set `status = 'active'`. Repeating it is a no-op.

**API.**

- `GET /api/games/:id/setup` → `{ status, completedBatches, totalBatches: 5, failed: boolean }`.
  If a batch is pending and not in flight (for example after a restart), this resumes it.
- `POST /api/games/:id/setup/retry` → retry a failed batch; 409 when nothing failed.
- `GET /api/games/:id` returns 409 `game_generating` while generating.
- Games list rows show status `generating`, rendered `[GENERATING]`.
- `NewGame.tsx` creates the game then shows a new `Generating.tsx` screen that polls `setup` every
  ~800 ms, shows "Registering colonists… batch N of 5", a Retry control on failure, and routes to the
  Bar when active.

**Config.** `generate_colonist` (strong tier, 60 s timeout) and `compress_diary` (cheap tier, 60 s
timeout) join the required startup task list in `src/server/index.ts` and `config.example.json`.
Model names appear only in config files.

### 9. Spotlight rotation

New store query `featuredHistory(db, gameId, sinceDay)` over the `beats` table (non-unprompted beats
only), returning per colonist: last featured day and feature count in the last 7 days.

Casting weight for each eligible colonist:

```text
w = max(0.1, min(1, (day − lastFeaturedDay) / 3)) / (1 + featuresInLast7Days)
```

A never-featured colonist has weight 1. `weightedPick(weights, roll)` in `casting.ts` reuses the
existing single `'scheduler'` roll, so **no new RNG draw** is added. Casting hints still filter
first; the fallback to all present colonists is unchanged. Unprompted actions never count as being
featured.

### 10. Unprompted actions

- **Route:** `POST /api/games/:id/act { text }` (1..500 chars, trimmed). Response
  `actResponse { outcome: 'resolving' | 'declined', game, journal, pendingBeat }`.
- **Allowed only when** the game is active, phase `evening`, tick < 8, and there is no live beat.
  Otherwise 409 with reason `beat_pending`, `evening_over`, or `game_finished`.
- **Sim:** new `beginUnpromptedAction(state)` increments `tavern.unpromptedActionsToday` (new column,
  reset to 0 at end of day) and reports whether it was within `UNPROMPTED_ACTIONS_PER_EVENING = 6`.
- **Within the cap:** in one transaction create a beat row with `seed_id = 'unprompted'`, brief class
  `unprompted`, participants = present colonists named in the text (case-insensitive whole-word match
  on name, at most 3, possibly none), status `resolving`, the input stored, journal `player_acted
{ beatId, text }`. Then reuse `runBeatResolution`. On failure it returns to `awaiting_input` with
  the text retained (existing behavior).
- **Brief:** class `unprompted` situation text is authored: "The keeper does something unprompted
  while the room carries on." The brief includes hot context for named participants (possibly none),
  the room occupants, and the menu with exact prices.
- **Withdraw:** on an unprompted beat in `awaiting_input` after a failed resolution, "Let it pass"
  becomes **Withdraw**: no AI call, beat status becomes `expired`, `unprompted_action_withdrawn
{ beatId }` journaled, counter not refunded.
- **Over the cap:** no beat, no AI call. Journal `unprompted_action_declined { text, line }`, where
  `line` is picked from a `FATIGUE_LINES` content pool (≥ 8 lines, tone-appropriate, e.g. "The night's
  getting on; the bar needs tending.") with `cyclePick`. Both are player-facing.
- **UI:** the input bar is enabled whenever these rules allow typing, with placeholder "Say or do
  something…". No visible counter or meter. The existing decision-beat prompt behavior is unchanged.
- The pacing budget is unchanged: scheduled beats stay at one per evening in this phase.

Resolves the soft-cap presentation question in `08` / `OPEN_QUESTIONS.md`.

### 11. Personnel files

- **Route:** `GET /api/games/:id/personnel` → `{ colonists: [...] }`, each with: `id, name, age,
pronouns, job, traits, status, present, moodWord, bioFacts, backstory, relationshipToKeeper
{ kind, word }, lastSeenDay, portraitRef: null`.
- It never returns cash, mood number, affinity number, memories, or diary text.
- `affinityWord` and `moodWord` are added to `src/content/glimpses.ts`.
- Available for active and finished games; read-only.
- **UI:** new `Personnel.tsx` with a list and a file view, plus a portrait placeholder reading
  `NO IMAGE ON FILE`. Opened from the header of the Bar and BetweenDays screens and from room-panel
  names. Escape returns to the previous screen. Keyboard-first, usable at ~375 px.
- The room panel lists only present colonists, plus a line "N others elsewhere on the station".

Resolves the diary-transparency question in `05` / `12` / `OPEN_QUESTIONS.md` (hidden).

### 12. Bounded journal payload

- `GET /api/games/:id` returns only player-facing journal lines with `day ≥ game.day − 1`.
- New `GET /api/games/:id/journal?day=N` returns one day's player-facing lines. The log shows an
  "Earlier days" control that fetches and prepends them.
- `findLatestDaySummary` becomes a typed repository query instead of a full-journal scan.

### 13. Journal and shared-schema additions

New journal types (all in `src/shared/journal.ts` and the sim types where sim emits them):

- Bookkeeping (not player-facing): `offscreen_day_simulated`, `relationship_kind_changed`,
  `cast_batch_generated`, `diary_entry_added`, `diary_line_rejected`, `diary_compressed`
- Player-facing: `colonist_turned_away`, `cast_generated`, `unprompted_action_declined`,
  `unprompted_action_withdrawn`

Changed: `ai_task_failed.task` adds `generate_colonist` and `compress_diary`; beat brief `class` adds
`unprompted`. `renderRoutineEvent` is rewritten for up to 12 seated colonists, and the arrival,
departure, order, and turned-away pools each grow to at least 16 lines. All template selection stays
presentation-only (`cyclePick`; never the sim RNG).

### 14. Migrations (forward-only, registered explicitly)

1. **011 `colonist-memory-foundation`** — `colonists.status TEXT NOT NULL DEFAULT 'active'`;
   `relationships.kind TEXT NOT NULL DEFAULT 'neutral'` with an SQL backfill using Contract 4's
   thresholds; `tavern.unprompted_actions_today INTEGER NOT NULL DEFAULT 0`; the `diaries` table.
2. **012 `cast-generation`** — `cast_generation_batches(game_id, batch, status
'pending'|'failed'|'complete', archetypes_json, result_json, created_at, completed_at, PRIMARY KEY
(game_id, batch))`.
3. **013 `diary-compression-queue`** — `pending_diary_compressions` (Contract 6).

Existing games keep working: legacy 5-colonist games load with default `status`/`kind`, an empty
diary set, and a counter of 0. Step 11 adds a checked-in schema-10 `phase2.db` to the migration
corpus; `phase0.db` and `phase1.db` continue to upgrade.

### 15. Automated gates

**(a) Economy.** All five Phase 2 gates still pass for the starter cast, and also pass for rolled
25-colonist casts (one cast per seed). For 25-colonist casts the price-response gate counts arrival
**attempts** (admitted plus turned away), because capacity truncates admissions. Tuning moves data
only; a gate revision follows the Phase 2 rule (evidence in `06` and `13`, keeper acceptance).

**(b) 30-day colony run** (network-free, fixture AI, ≥ 20 seeds):

- every AI task prompt stays within its `PROMPT_BUDGET_CHARS`
- after the first compression night, every diary is ≤ 800 words
- an importance-5 memory from day 2 is still in hot context on day 30
- an importance-1 memory from day 2 is out of hot context by day 9
- bio facts never exceed 8
- spotlight: a colonist is featured on consecutive days at most half as often as in a
  uniform-casting control over the same 20 seeds
- unprompted actions 7 and 8 in one evening are declined with zero AI calls
- two runs from the same seed produce identical journals

**(c) Performance** (generous ceilings, to avoid flakes): `advance` median < 50 ms and p95 < 150 ms
with 25 colonists; `GET /api/games/:id` < 200 ms on day 30.

**(d) Generation.**

- Network-free: 20 consecutive seeds roll valid archetype sets and run through fixture generation to
  an active game.
- Live (keeper runs at Step 12; costs money): `npm run evals -- --suite cast` generates 20
  consecutive casts, each completing within the automatic retry ladder.

## Session plan

### Step 0 — Accept and publish the Phase 3 contract

**Owns:** `15`, `03`, `04`, `05`, `07`, `08`, `09`, `10`, `11`, `12`, `13`, `14`,
`OPEN_QUESTIONS.md`, ADR-0007 (dated clarification), ADR-0005 (dated note), this plan's status.

**Change:** review every contract above with the keeper. Once accepted: publish each into its owning
spec with a dated note — kinds/off-screen step (`03`, `04`, `05`), memory decay and diaries (`05`,
`10`), cast generation and new tasks/schemas/config (`09`, `11`), personnel and journal bounding
(`11`, `12`), unprompted actions (`08`), seats (`03`, `06`), table/migration list (`10`), gates
(`13`), roadmap status (`15`: Phase 3 in progress). Move the resolved questions (diary
transparency, kind symmetry, decay schedule, unprompted soft-cap presentation, shift schedules) out
of `OPEN_QUESTIONS.md`. Fix the known conflicts: `10`'s `diaries.text` → `opening` + `entries_json`;
ADR-0007 nightly background retry; `12`'s screen inventory (Settings stays Phase 5); ADR-0005's
call-site accounting (5 generation calls per new game; ≤ 25 nightly compressions in the worst case,
cheap tier). No runtime code changes.

**Verify:** terminology and ordering agree across docs; `npx prettier --check` on changed docs;
`git diff --check` clean.

**Demo/done gate:** a reviewer can answer every Phase 3 design question from the numbered specs and
this plan without inference. Status of this plan set to Accepted.

### Step 1 — Migration 011 and the mapping foundation (no behavior change)

**Owns:** `src/store/migrations/011-colonist-memory-foundation.ts`, migration registry,
`src/store/gameRepo.ts`, `src/sim/types.ts` (`SimColonist.status`, `presentTicksToday`;
`SimRelationship.kind`; `SimTavern.unpromptedActionsToday`), `src/orchestrator/stateMapping.ts`, a
narrow `diaryRepo.ts`, store tests, `10` if detail changes.

**Change:** add the columns/table with Phase 2-preserving defaults; extend row types, load/save, and
sim mappings (including `presentTicksToday` inside `presence_json`, with missing-reads-as-`[]`). Fix
the latent persistence gaps noted below as needed for round-trips: `saveSnapshot` must persist
relationship `kind`, and `mergeStateIntoSnapshot` must carry the new fields. No tick, end-of-day,
brief, or UI behavior changes.

**Tests:** migration applies transactionally and idempotently; per-game and ledger versions agree;
SQL kind backfill on a fixture with friend/rival-grade edges; round-trip every new field;
`phase0.db` and `phase1.db` upgrade to schema 11 with journal/RNG/pending work untouched; legacy
game plays another unchanged tick.

**Run:** focused store tests, then `npm run ci`. No golden or snapshot may change.

**Demo/done gate:** a Phase 2 game migrates to schema 11, reloads identically, and plays an unchanged
tick.

### Step 2 — Relationship kinds, memory decay, hot context v2, prompt budgets, day slice

**Owns:** `src/sim/relationships.ts`, `src/sim/memory.ts`, `src/sim/effects.ts`,
`src/store/memoryRepo.ts`, `src/narrator/brief.ts`, a new `src/narrator/budget.ts`,
`src/narrator/daySlice.ts` (`buildDaySlice`), `src/orchestrator/orchestrator.ts` (remove
`renderDaySlice`), narrator and orchestrator tests, prompt snapshots.

**Change:** implement `deriveKind` and recompute kinds after `applyEffects`; emit
`relationship_kind_changed`; implement `effectiveImportance` and the bounded memory query plus JS
ranking; include colonist→player kind word and top colonist↔colonist relationship lines (up to 3 by
|affinity|, present colonists only) in participant hot context; add `PROMPT_BUDGET_CHARS` and the
trim guard; move and tally-collapse the day slice. Cap `roomOccupants` to the present list (already
bounded once Step 4 lands; assert it here with a fixture).

**Tests:** kind thresholds, hysteresis, symmetry, player edges; decay table at every boundary day;
query bound; ranking determinism; trim order; every budget respected on constructed worst cases;
day-slice tally exactness; no dropped beat/summary/ledger lines. **Prompt snapshots are re-blessed
deliberately** — list every changed snapshot and why in the report.

**Run:** focused sim/narrator/orchestrator tests, then `npm run ci`. Starter sim golden should not
move (kinds are not in the journal-visible tick output); if it does, stop and explain.

**Demo/done gate:** a constructed 25-colonist state produces a beat brief under budget, with a day-2
importance-5 memory present and a stale low-importance memory absent.

### Step 3 — Off-screen daily step

**Owns:** `src/sim/endOfDay.ts` (new `rng` parameter), `src/sim/tick.ts` (`presentTicksToday`),
`src/sim/tuning.ts`, journal schemas, `orchestrator.closeDay` and `src/headless/economyHarness.ts`
call sites, sim/orchestrator tests, the sim golden.

**Change:** implement Contract 3 exactly. Pass the game RNG into `runEndOfDay`; persist `'offscreen'`
stream positions with the close transaction. `offscreen_day_simulated` is bookkeeping (not in
`PLAYER_FACING_JOURNAL_TYPES`).

**Tests:** per-substep unit tests; ordering relative to payday and solvency; no tavern-cash effect;
+30 ceiling; decay floor; determinism; RNG positions persisted and resumed identically after a
mid-close crash; input immutability. **Re-bless the sim golden after reviewing the diff** (mood
values and the new journal entry only); the Phase 2 economy gates must be re-run — they may shift
because mood affects arrivals and orders; any tuning is Step 5's job, but report the numbers.

**Run:** focused sim/orchestrator/crash tests, `UPDATE_GOLDEN=1` after review, then `npm run ci`.

**Demo/done gate:** a 14-day seeded script shows mood drift, co-presence and co-work gains, decay,
and a kind transition, identical across a mid-script restart.

### Step 4 — Archetype rolling, 12 seats, `JOB_ITEM_BONUS`, template fixes

**Owns:** `src/sim/cast.ts`, `src/content/cast-roster.ts`, `src/sim/tick.ts`, `src/sim/tuning.ts`,
`src/content/templates.ts`, journal schemas, sim and content tests.

**Change:** implement Contracts 1 and 2 and the template/pool rewrite from Contract 13. Add
`colonist_turned_away` (player-facing). Move the job weighting into `JOB_ITEM_BONUS`.

**Tests:** 20 seeds of archetype rolls validated (counts per job, trait-conflict pairs absent, ranges,
hint uniqueness, determinism); capacity: exact admit set when over capacity, RNG positions identical
to today when under; turned-away entries; starter golden **does not move** (assert byte-identical);
template pools ≥ 16 lines and no repetition within a 12-colonist evening for the same colonist;
`renderRoutineEvent` index math sound for ids up to 25.

**Run:** focused sim/content tests, then `npm run ci`.

**Demo/done gate:** a rolled 25-colonist `SimState` runs an evening with a full room, turned-away
lines, and no starter-cast regression.

### Step 5 — Economy re-tune for 25-colonist casts

**Owns:** `src/headless/*`, `src/content/tuning.ts` and `src/sim/tuning.ts` (data only),
`06-ECONOMY_SPEC.md`, `13-TEST_STRATEGY.md`, `src/headless/reports/economy-balance.json`.

**Change:** extend the harness to accept a rolled cast per seed (use `rollCastArchetypes` with names
`C01..C25`) and to count arrival attempts. Run all five Phase 2 gates for both the starter cast and
rolled casts. Tune constants **in data only** (candidate levers: archetype wage/cash ranges, seat
count is fixed, `DAILY_UPKEEP`, starting stock) until both pass for understandable reasons. Do not
weaken an assertion; if a gate must change, document evidence in `06` and `13` and stop for keeper
acceptance. New-game tuning for the generated path may differ from the starter-cast tuning; legacy
games keep their persisted values.

**Tests:** all five gates × two cast sources; deliberately broken tuning fixtures still fail each
gate; invariants after every tick/day; same-seed equality.

**Run:** `npx vitest run src/headless` repeatedly to detect flakes; re-bless the report only after
review; then `npm run ci`.

**Demo/done gate:** committed report shows all gates green for rolled 25-colonist casts and the
starter cast.

### Step 6 — `generate_colonist` and the cast-generation lifecycle (migration 012)

**Owns:** `src/store/migrations/012-cast-generation.ts`, a `castGenerationRepo.ts`,
`src/narrator/tasks.ts` (`generateColonistBatch`), `src/shared/{api,effects,journal}.ts`,
`src/orchestrator/{orchestrator,inFlight,castGeneration}.ts`, `src/server/{app,index}.ts`,
`config.example.json`, `src/ui/{NewGame,Generating,GamesList,App,api}.tsx/ts`, `src/evals/*`.

**Change:** implement Contract 8 end to end. The game status `generating` is added to the shared
status enums and the games list. The prompt carries the world bible, archetypes, and taken names;
tone constraints come from the world bible. The orchestrator resumes a pending batch on
`GET /setup` and on startup integrity check for that game; failed batches wait for the explicit
retry. Add an eval suite (`npm run evals -- --suite cast`) that runs N casts and reports
first-pass/after-retry validity and name-uniqueness failures; it is never part of CI.

**Tests:** batch validation (valid, wrong slot set, duplicate names, bad charset, short/long
backstory, hostile oversized text, name collision with the player); sequential batch lifecycle; crash
seams — before batch commit, after batch commit before the next call, during finalize (rollback and
retry-safe), after finalize; two failed attempts → `failed` + explicit retry succeeds; finalize
idempotent; `GET /api/games/:id` 409 while generating; server request/response schema tests; startup
config now requires the two new tasks; 20-seed network-free generation to an active game.

**Run:** focused narrator/orchestrator/server tests, then `npm run ci`. Live evals: not run unless
the keeper asks (report that).

**Manual checks:** live-AI new game completes with 25 distinct names; kill the server mid-generation
and confirm it resumes; keyboard and ~375 px pass of the Generating screen.

**Demo/done gate:** a new game through HTTP ends in an active game with 25 validated colonists,
survives restart mid-generation, and recovers from an injected batch failure via the retry control.

### Step 7 — Diaries: nightly lines, compression, migration 013

**Owns:** `src/store/migrations/013-diary-compression-queue.ts`, `diaryRepo.ts`,
`compressionRepo.ts`, `pendingSummaryRepo.ts` (`diaryColonists`), `src/narrator/{tasks,brief,validate}.ts`,
`src/shared/effects.ts` (summary schema), journal schemas, `src/orchestrator/{orchestrator,diaryCompression,inFlight}.ts`,
config, evals, tests.

**Change:** implement Contract 6 and the diary section of Contract 7. Extend `dailySummary` to return
diary lines through a task-specific parser (do not reuse the envelope that strips unknown keys). Add
`compress_diary`. Insert compression rows in the summary-success transaction. Run compression after
the summary, never blocking `openDay`. Add the nightly reset of `failed` rows and the startup resume
of `pending` rows. Brief hot context gains the diary section for beat participants.

**Tests:** eligibility derivation; diary-line validation ladder (valid, unknown id, duplicate id,
oversized, >50% invalid fails the response, missing lines fine); atomic summary + diary + compression
row; compression request splitting (keep-recent 400 words); idempotent apply; failure → `failed` →
nightly reset → success; crash seams — after summary before compression row, mid-compression, after
apply; old pending rows without `diaryColonists`; prompt budget with large diaries; diary absent from
every player-facing view; `diary_compressed` word counts.

**Run:** focused tests, then `npm run ci`. If the daily-summary prompt or schema changed, record
whether live evals were run.

**Demo/done gate:** a 12-day fixture run produces nightly entries, one compression when a diary
exceeds 800 words, and an identical result after a restart during compression.

### Step 8 — Spotlight rotation

**Owns:** `src/narrator/casting.ts` (`weightedPick`, weights), `src/store/beatRepo.ts`
(`featuredHistory`), `src/orchestrator/beats.ts`, tests.

**Change:** implement Contract 9. The `'scheduler'` stream draw order is unchanged.

**Tests:** weight formula table; never-featured weight 1; recency/frequency effects; unprompted beats
excluded; determinism; fallback when hints match nobody; RNG positions unchanged versus before the
change; 20-seed rotation statistics versus a uniform control.

**Run:** focused tests, then `npm run ci`. Starter golden should not move.

**Demo/done gate:** over a seeded 20-day run the same colonist is featured on consecutive days at
most half as often as under uniform casting.

### Step 9 — Unprompted actions with the soft cap

**Owns:** `src/sim/` (`beginUnpromptedAction`), `src/orchestrator/beats.ts`, `src/narrator/brief.ts`,
`src/shared/{api,journal}.ts`, `src/server/app.ts` (`/act`), `src/content/` (`FATIGUE_LINES`,
unprompted situation), `src/ui/Bar.tsx`, `src/evals/scenarios.ts`, tests, prompt snapshot.

**Change:** implement Contract 10. Reuse `runBeatResolution`; do not fork a second resolution path.
`player_acted` and journaling keep working for both beat kinds. Add the Withdraw path. Add an eval
scenario for an unprompted action (stance expectation: `played` for a possible action).

**Tests:** gating (wrong phase, tick 8, live beat, finished); within-cap path creates one beat and
one `player_acted`; participant name matching (whole word, case-insensitive, max 3, none);
resolution success and failure/retry with text retained; Withdraw; counter reset at close; actions
7 and 8 declined with zero AI calls and a fatigue line; counter survives restart; one-shot closure
rule still enforced; route schema tests; new prompt snapshot reviewed.

**Run:** focused tests, then `npm run ci`.

**Manual checks:** type an unprompted action mid-evening; confirm no meter appears; exhaust the cap;
keyboard-only flow.

**Demo/done gate:** a player types six unprompted actions in one evening, each resolved in fiction;
the seventh returns a fatigue line with no AI call; the counter resets the next evening.

### Step 10 — Personnel files and the bounded journal payload

**Owns:** `src/server/app.ts` (`/personnel`, `/journal`), `src/shared/api.ts`,
`src/content/glimpses.ts`, `src/ui/{Personnel,App,Bar,BetweenDays,api}.tsx/ts`, `styles.css`, tests.

**Change:** implement Contracts 11 and 12. Make the room panel present-only with the "others
elsewhere" line. Add the Earlier-days control. Replace the full-journal scan for the latest summary
with a typed query.

**Tests:** schema tests; personnel view never contains cash, mood, affinity numbers, memories, or
diary text (assert on the serialized JSON); finished-game access; `GET /api/games/:id` journal bound
on a 30-day fixture; `/journal?day=N` correctness and bounds; latest-summary query.

**Run:** server/shared tests, typecheck/build, then `npm run ci`.

**Manual checks:** keyboard order and Escape in Personnel; ~375 px layout; refresh preserves screen
state sensibly; open from the Bar, BetweenDays, and a room-panel name.

**Demo/done gate:** a player can open any colonist's file from every screen, sees no hidden data,
and a day-30 game loads in under the performance ceiling.

### Step 11 — 30-day colony run, crash-matrix additions, `phase2.db` fixture

**Owns:** `src/orchestrator/colonyRun.test.ts` and a deterministic fixture-AI helper,
`src/orchestrator/reports/colony-30-day.json`, `crashMatrix.test.ts`, `fixtureCompat.test.ts`,
`src/store/fixtures/phase2.db` (+ README), `13` and `10`.

**Change:** build the network-free 30-day runner through the real orchestrator (fixture AI that
returns schema-valid, budget-respecting summaries, diary lines, compressions, and unprompted
resolutions). Assert every Contract 15(b) and (c) gate. Add the new seams to the crash matrix
(batch commit, finalize, summary-with-diaries, compression apply, unprompted create/resolve,
withdraw). Check in a schema-10 `phase2.db` (generated by running the real Phase 2 revision) and add
it to `fixtureCompat` (migrate to 13, play a day, close, manage, reopen).

**Tests:** all gates; same-seed equality; each injected failure → reopen → resume equals an
uninterrupted run; journals append-only; at-most-once for ledgers, batches, diary entries,
compressions, and fatigue lines.

**Run:** focused tests repeated to detect flakes; inspect fixture and report diffs; then
`npm run ci`.

**Demo/done gate:** the documented crash matrix is green, all four fixture DBs migrate and play, and
the committed 30-day report shows every gate passing.

### Step 12 — Phase 3 integration, manual playtest, live cast eval, closeout

**Owns:** all Phase 3 owning docs, `playtests/PHASE_3_CLOSEOUT.md`, roadmap status, golden/snapshot
review notes, and only defects found by integration.

**Change:** play the full loop with a live model: new game (generated cast) → several evenings with
one unprompted action each → close → diaries accumulate → personnel files → compression night. Fix
only Phase 3 defects. Record deferred ideas in `OPEN_QUESTIONS.md` without pulling them forward.
Run `npm run evals -- --suite cast` (keeper-approved, costs money) and record the results. When every
gate passes, mark Phase 3 complete and Phase 4 next in `15`.

**Verify:** `npm run ci`; all Phase 2 economy gates and the Phase 3 gates; crash matrix; reviewed
golden/snapshot diffs; the manual checklist below.

**Manual checklist (human, record in the closeout):**

- [ ] New game generates 25 distinct, tonally consistent colonists; restart mid-generation resumes.
- [ ] A full evening shows a busy but legible room, including at least one turned-away line.
- [ ] Unprompted actions resolve in fiction; the cap produces a fatigue line, not an error.
- [ ] Personnel files are readable, keyboard-reachable, usable at ~375 px, and reveal no diary.
- [ ] After ~10 days narration references earlier events believably (hot context working).
- [ ] The pacing still feels good with the larger cast (the Phase 1 playtest gate was fun-first).

**Demo/done gate:** the roadmap exit statement is literally true: a 30-day headless game holds
bounded prompt sizes and coherent hot context; generation passes validation across ≥ 20 consecutive
casts; performance stays snappy.

## Fresh-chat execution template

For each new chat, give the agent one step number and this instruction:

> Implement only Step N from `docs/PHASE_3_IMPLEMENTATION_PLAN.md`. Read `AGENTS.md`, the plan's
> prerequisites, and the owning numbered specs first. Inspect and preserve existing working-tree
> changes. Confirm the previous step's gate from repository evidence, implement the step through its
> tests and docs, run the named focused checks and `npm run ci`, and report changed files, migrations,
> deliberate golden/snapshot diffs, manual checks, and anything not run. Do not start Step N+1.

If the previous gate is not actually satisfied, the session fixes or reports that prerequisite; it
does not silently build on a broken boundary.

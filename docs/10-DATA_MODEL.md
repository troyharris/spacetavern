# 10 — Data Model and Persistence

Status: Draft v0.1 (2026-07-19)

One SQLite database is the entire world. There is no save/load: every applied change is committed before the UI shows it, quitting is always safe, and reopening resumes exactly where things stood (`decisions/ADR-0003-continuous-persistence.md`). Nothing game-critical ever lives outside the database.

## Shape: snapshot + journal

- **Snapshot tables** hold the authoritative _current_ state (fast to query, what the sim loads).
- The **journal** is an append-only record of everything that ever happened (never updated, never deleted). It feeds diaries and daily summaries, is the audit trail for AI behavior, and — because it records applied effects and RNG stream positions — makes any historical state reconstructible for debugging.

## Tables (Phase 1 baseline plus MVP target)

```
games          id, name, created_at, seed, status(generating|active|finished),
               finished_reason(bankruptcy|null), finished_day(null),
               day, tick, phase(evening|closed), schema_version, settings_json
colonists      id, game_id, name, age, pronouns, job, wage_rate, cash,
               sociability, traits_json, mood, intoxication,
               health_flags_json, status, backstory, bio_facts_json,
               portrait_ref(null), presence_json
relationships  game_id, source_id, target_id, affinity, romance,
               kind, notes                      (sparse; player is a pseudo-id)
memories       id, game_id, colonist_id, day, text, importance, tags_json
diaries        game_id, colonist_id, opening, entries_json, compressed_through_day,
               updated_day                      (lazily created)
tavern         game_id, cash, reputation, revenue_today, drinks_today,
               opening_cash, cost_of_goods_today, restock_spend_today,
               other_income_today, other_expense_today, upkeep,
               insolvency_since_day(null), unprompted_actions_today
menu_items     game_id, item_key, name, display_order, unit_cost,
               reference_price, price, stock, pending_restock
economy        game_id, wage_index, supply_cost_index, active_shoves_json
daily_ledgers  game_id, day, opening_cash, sales_revenue, drinks_sold,
               cost_of_goods, restock_spend, upkeep, other_income,
               other_expense, closing_cash, wage_index,
               supply_cost_index, payday_total   (immutable; unique game/day)
followups      id, game_id, hint, participants_json, earliest_day,
               expires_day, status
flags          game_id, scope, scope_id, key, value_json, expires_day
journal        id(monotonic), game_id, day, tick, type, payload_json,
               rng_positions_json(null)         (append-only)
ai_log         id, game_id, journal_id, task, model, endpoint, attempt,
               is_fallback(legacy), request_json, raw_response_text, transport_error,
               validation_report_json, latency_ms, outcome
pending_day_summaries
               game_id, day, tick, request_json, status, journal_id,
               created_at, completed_at
cast_generation_batches
               game_id, batch(1..5), status(pending|failed|complete),
               archetypes_json, result_json, created_at, completed_at
pending_diary_compressions
               game_id, colonist_id, requested_day, through_day, request_json,
               status(pending|failed|complete), created_at, completed_at
player         game_id, name, backstory, cash→(tavern.cash), reputation→(tavern)
migrations     version, applied_at
```

Multiple games = multiple `game_id` partitions in one DB file (simplest ops; one file to back up). The `ai_log` keeps full request/response records for debugging and fixture harvesting, linked to the journal entries they produced.

## Transaction discipline

- **One tick = one transaction.** Sim step + tick journal + prepared beat cast/brief or empty-room reschedule + final RNG positions commit together; the UI renders only committed state. A crash mid-tick leaves the previous tick's world — never a torn state. Beat narration starts only after that transaction commits.
- Beat resolution that awaits player input commits the _pending beat_ state first (beat brief persisted), so quitting mid-question resumes with the same question.
- AI calls happen **outside** transactions (never hold the DB across network I/O); their validated effects apply in the next transaction.
- End-of-day is one transaction. The pure close sends patrons home, resets intoxication, charges
  upkeep, closes the immutable Day D ledger, pays payday wages, evaluates insolvency/bankruptcy,
  computes next-day indices, advances to Day D+1 closed, and resets daily tallies. The transaction
  saves that snapshot, all journal rows, the unique Day D ledger, pending-summary work, and the next
  beat schedule only if the game remains active. Bankruptcy is therefore crash-safe and independent
  of network availability.
- Summary AI receives the just-committed Day D journal, including ledger and warning facts, and runs
  outside the transaction. Its lifecycle journal, attempt logs, and completion marker then commit
  atomically. Startup and repeated `closeDay` calls resume a pending row, and `(game_id, day)` keys
  prevent duplicate ledgers or summaries. A failed final summary remains explicitly retryable.
- A complete between-days management plan is replaced in one transaction. `openDay` receives its
  committed quote, charges it, adds stock, clears pending quantities, records new-day restock spend,
  and changes phase in one idempotent transaction. Finished games reject all mutations.
- An exhausted AI task never commits substitute narration. Beat openings enter `opening_failed`, resolutions return to `awaiting_input`, and pending summaries enter `failed`; explicit retry moves them back into an in-flight status. Legacy fallback source/log fields remain readable but are never written by new runtime work.
- SQLite in WAL mode; single writer (the local server) — no concurrency drama by construction.

## Schema versioning & migrations

Infinite sandbox games must survive app updates (pillar P2 makes this non-negotiable — players cannot "start a new save" without losing their world).

- `schema_version` per game + a `migrations` ledger; forward-only, transactional migrations run at app start before any game loads. `CURRENT_SCHEMA_VERSION` is derived from the registered migration list, is used for new games, and the runner advances every existing game's version with each migration.
- Journal `payload_json` is versioned by entry `type`; readers tolerate old versions (summaries/diaries only read recent spans, so old-shape tolerance is bounded in practice).
- Effect-vocabulary versions (`09`) are recorded in journal entries so old journals remain interpretable.
- Migration tests run against fixture DBs from prior versions (`13-TEST_STRATEGY.md`).

Phase 2 uses four forward-only, explicitly registered migrations:

1. **007 `economy-foundation`** adds tavern/menu economy columns and `economy` with Phase
   1-preserving defaults: existing stock remains nullable, upkeep is zero, and no menu rows are
   inserted. Store mappings learn the new fields without changing behavior.
2. **008 `daily-ledgers`** creates the immutable ledger table and indexes.
3. **009 `finite-menu`** activates the economy: old `swill` keeps its committed price and gains
   unit cost 2, reference price 4, display order 0, and 24 units when its stock was null; lager and
   imported spirit are inserted at `06`'s values; upkeep, opening cash, and economy state are
   initialized. Mid-evening `openingCash = cash - revenueToday`; otherwise it equals current cash.
4. **010 `game-endings`** adds nullable `finished_reason` and `finished_day`; the existing `status`
   column remains authoritative.

The compatibility backfill does not reconstruct historical infinite pours. It preserves existing
tavern and colonist cash, journal rows, relationships, pending AI work, RNG positions, and the
current day/tick/phase. The checked-in schema-6 Phase 1 database (`phase1.db`: a mid-evening game
and a closed/pending-summary game) joined the migration corpus in Phase 2 Step 10; the Phase 0
fixture continues to upgrade too.

## Phase 2 journal payloads

Old payloads remain readable. `drink_ordered` keeps its current fields and adds optional `itemName`
and `unitCost`. New typed payloads are:

- `stock_out { colonistId, name, item, itemName }`
- `menu_prices_set { day, changes: [{ itemKey, from, to }] }`
- `restock_order_set { day, lines: [{ itemKey, quantity, unitCost, total }] }`
- `restock_arrived { day, lines: [{ itemKey, quantity, unitCost, total }], total }`
- `inventory_adjusted { itemKey, requested, applied, unitCost, costOfGoods, source: effect }`
- `upkeep_paid { day, amount }`
- `wages_paid { day, wageIndex, payments: [{ colonistId, amount }], total }`
- `economy_shove_applied { id, index, amount, startDay, decayDays }`
- `economy_indices_updated { day, wageIndex, supplyCostIndex, expiredShoveIds }`
- `day_ledger_closed` carrying every persisted ledger field
- `insolvency_started { day, cash, recoveryDays }`
- `insolvency_warning { day, cash, recoveryDays }`
- `solvency_restored { day, cash }`
- `bankruptcy_declared { day, cash, insolvencySinceDay }`

## Phase 3 migrations and payloads

Three forward-only, explicitly registered migrations (schema 10 → 13):

1. **011 `colonist-memory-foundation`** adds `colonists.status` (default `active`),
   `relationships.kind` (default `neutral`, with an SQL backfill using `05`'s thresholds),
   `tavern.unprompted_actions_today` (default 0), and the `diaries` table. `presentTicksToday` lives
   inside `presence_json` (missing reads as `[]`), so it needs no column.
2. **012 `cast-generation`** adds `cast_generation_batches`. `games.status` gains the value
   `generating`; the column has no CHECK constraint.
3. **013 `diary-compression-queue`** adds `pending_diary_compressions`
   (primary key `(game_id, colonist_id, requested_day)`).

`diaries.entries_json` is `[{ day, text }]`; `opening` is the compressed earlier span. Rows are
created lazily, so legacy games start with none. Compression applies only when
`compressed_through_day < throughDay`, replaces `opening`, drops entries with `day ≤ throughDay`,
and journals `diary_compressed`.

Existing games keep working: legacy 5-colonist games load with default `status`/`kind`, an empty
diary set, and a counter of 0; they stay at 5 colonists. A checked-in schema-10 `phase2.db` joined the
migration corpus (Phase 3 Step 11, 2026-12-24); `phase0.db` and `phase1.db` continue to upgrade.
`saveSnapshot` must persist relationship `kind`, and the snapshot merge must carry every new field.

- 2026-12-08 — Phase 3 Step 1 implemented migration 011. Backfill detail: colonist↔colonist edges become
  `friends`/`rivals` only when both directions meet `05`'s ±40 thresholds; colonist→player edges use
  their own affinity; player-authored (source 0) edges stay `neutral`. `colonists.status` is persisted by
  `saveSnapshot` (only `active` exists so far).

New journal types. Bookkeeping (not player-facing): `offscreen_day_simulated`,
`relationship_kind_changed`, `cast_batch_generated { batch, names }`, `diary_entry_added {
colonistId, day, text }`, `diary_line_rejected`, `diary_compressed { colonistId, throughDay,
wordsBefore, wordsAfter }`. Player-facing: `colonist_turned_away`, `cast_generated { colonists: [{
id, name, job }] }`, `unprompted_action_declined`, `unprompted_action_withdrawn`. `ai_task_failed.task`
and the beat-brief `class` enum grow as described in `09`.

## What lives outside the database (allowed exceptions)

Only things that are not world state: app config (endpoint URLs, API keys, task→model map — an env/config file), authored content (event seeds, templates, world bible — shipped with the app, referenced by version in the journal), and the app binary itself. Losing all of these and keeping the DB must lose no world state.

## Backup & portability

A game is exportable by copying one file (or a `VACUUM INTO` snapshot from the UI later). Explicitly _not_ a save-scumming vector at MVP: no in-app import/duplicate flow; file-system copies are outside the game's contract (a player determined to cheat their own single-player game may).

## Scope tiers

- **Slice:** games, colonists, relationships (affinity only), memories, tavern, menu_items(1), journal, ai_log, migrations scaffold.
- **MVP:** full set above.
- **Future:** archives/compaction for very old journal spans (only if size ever matters; SQLite handles years of text fine), export/import UX.

## Assumptions

- One DB file for all games (not per-game files).
- Journal is never pruned at MVP; text volume from years of play is still trivial for SQLite.
- The player is represented as a pseudo-colonist id in `relationships` to reuse the edge machinery.

## Resolved (dated)

- 2026-07-20 — `ai_log` stores full request/response JSON at slice, not template refs + variables. Dated, deliberate call for this local single-player app: the debugging/fixture-harvesting value (`npm run harvest`) outweighs the size/privacy cost while the game runs entirely on the player's own machine against their own key. Revisit if `ai_log` ever needs to be shared, exported, or synced off-device.
- 2026-07-20 — Phase 0's database is checked in as a migration fixture. New and upgraded games must report the same version as the migration ledger, and fixture upgrades preserve world rows, journal history, and RNG positions.
- 2026-08-08 — Phase 1 established the storage split: authoritative fields used by sim/store
  queries are relational; bounded structured content and immutable/audit payloads use JSON
  (`traits`, `bio_facts`, tags, participant lists, beat briefs, journal payloads, AI requests, and
  validation reports). Phase 2 follows this rule when designing economy migrations rather than
  reopening the generic JSON-vs-relational question.
- 2026-12-08 — Migration 010 shipped. Rows already `finished` before it keep null `finished_reason`/`finished_day` (no ending is invented); the API returns `ending: null` for them while still serving them read-only. The close transaction calls `markGameFinished` and skips `scheduleNextBeat` when bankruptcy is declared.
- 2026-08-08 — Phase 2 adopts migrations 007–010, the immutable daily-ledger shape, exact legacy
  finite-stock backfill, game-ending fields, typed economy journal payloads, and the close/summary/
  management transaction boundaries above. These extend rather than amend ADR-0002/0003.
- 2026-12-08 — Phase 2 Step 10: `src/store/fixtures/phase1.db` (schema 6, generated by running the real Phase 1 revision) joins the corpus. Crash-matrix tests inject a failure at every economic transaction seam (tick, plan, restock-receipt/open, close/ledger, payday/index decay, insolvency, bankruptcy, pending/final summary), reopen, resume, and require a world identical to an uninterrupted run. Defect found and fixed: legacy Phase 0 `tick_advanced` journal rows lack `rngPositions`; the journal schema now reads them as `{}` (rows are never rewritten) so end-of-day rendering of old days no longer throws.
- 2026-12-08 — Phase 3 Step 0 accepted migrations 011–013 (above). The `diaries` sketch's single
  `text` column is replaced by `opening` + `entries_json`, matching `05`. The bounded journal
  payload (`GET /api/games/:id` returns only player-facing lines with `day ≥ game.day − 1`, older
  days on demand) and a typed repository query for the latest day summary are specified in `11`.
  Cast generation is crash-safe per batch: each batch result commits atomically with its journal row
  and `ai_log` attempts, and finalization (insert 25 colonists, tavern, menu, economy, schedule the
  first beat, save RNG positions, set `status = 'active'`) is one idempotent transaction. Tavern,
  menu, and economy rows are inserted at finalize, not at game creation. The synchronous
  `STARTER_CAST` path remains the test, dev, and golden path and is not reachable from HTTP.
- 2026-12-08 — Phase 3 Step 2 implemented the bounded memory query (`memoryCandidatesByColonist`):
  `importance = 5 OR day > currentDay − 240`, ordered importance desc, day desc, id desc,
  `LIMIT 50` per colonist. No schema change; decay math stays in `sim/memory.ts`.

- 2026-12-24 — Phase 3 Step 6 implemented migration 012 `cast-generation`
  (`store/migrations/012-cast-generation.ts`, `store/castGenerationRepo.ts`). `status` carries a CHECK
  (`pending|failed|complete`); `games.status` gains `generating`. A generating game has a `games`
  row, a `player` row, `game_created`, and five batch rows only; colonists, tavern, menu, and economy
  rows exist only after finalize, so `loadGame` must not be called for a generating game (the server
  answers 409 `game_generating` for every route except the two setup routes). The `cast` RNG stream's
  position is stored at creation; finalize resumes from it for the day-1 beat draw and saves the result.
- 2026-12-24 — Phase 3 Step 7 implemented migration 013 `diary-compression-queue`:
  `pending_diary_compressions(game_id, colonist_id, requested_day, through_day, request_json, status
'pending'|'failed'|'complete', created_at, completed_at, PRIMARY KEY (game_id, colonist_id,
requested_day))`. The summary-success transaction (and nothing else) appends diary entries, creates
  `diaries` rows lazily, resets last night's `failed` rows to `pending`, and inserts a row for any
  diary over 800 words that has no `pending`/`failed` row. `pending_day_summaries.request_json` gains
  `diaryColonists`; old rows read it as `[]` (no schema change). Applying a compression is one
  transaction (diary rewrite, row `complete`, `diary_compressed` journal, AI log) guarded by
  `compressed_through_day < throughDay`. Bookkeeping journal types added: `diary_entry_added`,
  `diary_line_rejected { colonistId | null, reason }`, `diary_compressed`; none is in the player-facing
  allowlist, and `renderJournalLine` returns `''` for them. `diary_compressed` is journaled on the
  requested (closed) day at the closing tick.
- 2026-12-24 — Phase 3 Step 11 added `src/store/fixtures/phase2.db` (schema 10, generated by running the
  real Phase 2 revision, commit ae85d80: a mid-evening game, a closed game with a `pending` summary,
  and a bankruptcy-finished game, all 5-colonist starter casts). Migrating it to 13 preserves rows,
  RNG positions, beats, ledgers, and the pending summary; legacy games get default `status`/`kind`,
  empty diaries, and a zero unprompted counter, then play on with the off-screen step.
- 2026-12-25 — Phase 4 Step 0 accepted migration 014 `drama-foundation` (schema 13 → 14,
  forward-only, registered explicitly; `PHASE_4_IMPLEMENTATION_PLAN.md`, Contract 9):
  - `beats`: `mode TEXT NOT NULL DEFAULT 'decision'`, `class TEXT` (null for legacy rows, read as
    `colonist_player`), `followup_id INTEGER`.
  - `followups`: `created_day INTEGER NOT NULL DEFAULT 0`, `source_beat_id INTEGER`,
    `consumed_beat_id INTEGER`; backfill `expires_day = earliest_day + 7 WHERE expires_day IS NULL`;
    index on `(game_id, status)`.
  - `relationships`: `kind_since_day INTEGER NOT NULL DEFAULT 0`.
  - `tavern`: `beat_budget_today INTEGER NOT NULL DEFAULT 3`.
  - `economy`: `colony_event_history_json TEXT NOT NULL DEFAULT '[]'`.
    Legacy games keep working: beats load as `decision`, live follow-ups now expire, the current day's
    budget is 3, there is no event history, and kinds are held since day 0. A schema-13 `phase3.db` joins
    the migration corpus in Phase 4 Step 10; `phase0.db`–`phase2.db` continue to upgrade. Beat statuses
    gain `window_open`, `closing`, and `closing_failed` (the column has no CHECK), and the `beat_created`
    payload gains optional `class` and `mode`.
  - **New journal types.** Bookkeeping (not player-facing): `followup_consumed`, `followup_expired`,
    `relationship_step_refused`. Player-facing: `colony_event_announced { day, eventId, headline,
shoves }`. `relationship_kind_changed` gains an optional `cause` (`derived` | `step`) and the new
    kinds. `buildDaySlice` keeps the announcement verbatim and skips the bookkeeping types.
  - **`ai_log` exception.** `draft_player_backstory` runs before any game exists and writes no `ai_log`
    row (`game_id` is NOT NULL); this is the one AI call without a log row (`09`).
- 2026-12-25 — Phase 4 Step 1 implemented migration 014 (`store/migrations/014-drama-foundation.ts`) exactly as
  specified above, with no schema detail changed. The index is `idx_followups_game_status` on
  `(game_id, status)`. `loadGame`/`saveSnapshot` and the sim mappings carry `kindSinceDay`,
  `beatBudgetToday`, and `colonyEventHistory`, and `BeatRow`/`FollowupRow` expose the new columns (`class`
  is read as stored, so legacy rows are `null`). No tick, close, brief, or UI behavior reads them yet;
  `economyForDay` no longer returns a full `SimEconomy` so the end-of-day step cannot drop the history.
- 2026-12-25 — Phase 4 Step 5 started writing the migration-014 columns: `beats.class`, `beats.mode`,
  and `beats.followup_id` on every scheduled beat; `followups.status = 'consumed'` with
  `consumed_beat_id` (atomic with the tick transaction); and `tavern.beat_budget_today`, set by
  `planEvening` at game creation, cast finalize, and each close. `beat_created` now carries `class`
  and `mode`, and `followup_consumed { followupId, beatId }` is journaled (bookkeeping, not
  player-facing). No schema change.

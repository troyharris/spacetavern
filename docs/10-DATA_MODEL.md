# 10 — Data Model and Persistence

Status: Draft v0.1 (2026-07-19)

One SQLite database is the entire world. There is no save/load: every applied change is committed before the UI shows it, quitting is always safe, and reopening resumes exactly where things stood (`decisions/ADR-0003-continuous-persistence.md`). Nothing game-critical ever lives outside the database.

## Shape: snapshot + journal

- **Snapshot tables** hold the authoritative _current_ state (fast to query, what the sim loads).
- The **journal** is an append-only record of everything that ever happened (never updated, never deleted). It feeds diaries and daily summaries, is the audit trail for AI behavior, and — because it records applied effects and RNG stream positions — makes any historical state reconstructible for debugging.

## Tables (v1 sketch — names/columns illustrative, finalized at slice time)

```
games          id, name, created_at, seed, status(active|finished),
               day, tick, phase, schema_version, settings_json
colonists      id, game_id, name, age, pronouns, job, wage_rate, cash,
               sociability, traits_json, mood, intoxication,
               health_flags_json, status, backstory, bio_facts_json,
               portrait_ref(null), presence_json
relationships  game_id, source_id, target_id, affinity, romance,
               kind, notes                      (sparse; player is a pseudo-id)
memories       id, game_id, colonist_id, day, text, importance, tags_json
diaries        game_id, colonist_id, text, compressed_through_day
tavern         game_id, cash, reputation, upkeep, insolvency_since_day(null)
menu_items     game_id, item_key, unit_cost, price, stock, reference_price
economy        game_id, wage_index, supply_cost_index, active_shoves_json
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
player         game_id, name, backstory, cash→(tavern.cash), reputation→(tavern)
migrations     version, applied_at
```

Multiple games = multiple `game_id` partitions in one DB file (simplest ops; one file to back up). The `ai_log` keeps full request/response records for debugging and fixture harvesting, linked to the journal entries they produced.

## Transaction discipline

- **One tick = one transaction.** Sim step + tick journal + prepared beat cast/brief or empty-room reschedule + final RNG positions commit together; the UI renders only committed state. A crash mid-tick leaves the previous tick's world — never a torn state. Beat narration starts only after that transaction commits.
- Beat resolution that awaits player input commits the _pending beat_ state first (beat brief persisted), so quitting mid-question resumes with the same question.
- AI calls happen **outside** transactions (never hold the DB across network I/O); their validated effects apply in the next transaction.
- End-of-day state and a unique pending-summary row commit first. Summary AI runs outside the transaction; its lifecycle journal, attempt logs, and completion marker then commit atomically. Startup and repeated `closeDay` calls resume a pending row, and the `(game_id, day)` key prevents duplicate summaries.
- An exhausted AI task never commits substitute narration. Beat openings enter `opening_failed`, resolutions return to `awaiting_input`, and pending summaries enter `failed`; explicit retry moves them back into an in-flight status. Legacy fallback source/log fields remain readable but are never written by new runtime work.
- SQLite in WAL mode; single writer (the local server) — no concurrency drama by construction.

## Schema versioning & migrations

Infinite sandbox games must survive app updates (pillar P2 makes this non-negotiable — players cannot "start a new save" without losing their world).

- `schema_version` per game + a `migrations` ledger; forward-only, transactional migrations run at app start before any game loads. `CURRENT_SCHEMA_VERSION` is derived from the registered migration list, is used for new games, and the runner advances every existing game's version with each migration.
- Journal `payload_json` is versioned by entry `type`; readers tolerate old versions (summaries/diaries only read recent spans, so old-shape tolerance is bounded in practice).
- Effect-vocabulary versions (`09`) are recorded in journal entries so old journals remain interpretable.
- Migration tests run against fixture DBs from prior versions (`13-TEST_STRATEGY.md`).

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

## Unresolved

- Exact JSON-column vs. relational-column splits (finalize at slice; bias: relational for anything the sim queries hot).

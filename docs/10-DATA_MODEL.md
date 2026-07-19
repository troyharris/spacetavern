# 10 — Data Model and Persistence

Status: Draft v0.1 (2026-07-19)

One SQLite database is the entire world. There is no save/load: every applied change is committed before the UI shows it, quitting is always safe, and reopening resumes exactly where things stood (`decisions/ADR-0003-continuous-persistence.md`). Nothing game-critical ever lives outside the database.

## Shape: snapshot + journal

- **Snapshot tables** hold the authoritative *current* state (fast to query, what the sim loads).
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
ai_log         id, game_id, journal_id(null), task, model, request_digest,
               response_json, validation_report_json, latency_ms, outcome
player         game_id, name, backstory, cash→(tavern.cash), reputation→(tavern)
migrations     version, applied_at
```

Multiple games = multiple `game_id` partitions in one DB file (simplest ops; one file to back up). The `ai_log` keeps full request/response records for debugging and fixture harvesting, linked to the journal entries they produced.

## Transaction discipline

- **One tick = one transaction.** Sim step + applied effects + journal entries commit together; the UI renders only committed state. A crash mid-tick leaves the previous tick's world — never a torn state.
- Beat resolution that awaits player input commits the *pending beat* state first (beat brief persisted), so quitting mid-question resumes with the same question.
- AI calls happen **outside** transactions (never hold the DB across network I/O); their validated effects apply in the next transaction.
- SQLite in WAL mode; single writer (the local server) — no concurrency drama by construction.

## Schema versioning & migrations

Infinite sandbox games must survive app updates (pillar P2 makes this non-negotiable — players cannot "start a new save" without losing their world).

- `schema_version` per game + a `migrations` ledger; forward-only, transactional migrations run at app start before any game loads.
- Journal `payload_json` is versioned by entry `type`; readers tolerate old versions (summaries/diaries only read recent spans, so old-shape tolerance is bounded in practice).
- Effect-vocabulary versions (`09`) are recorded in journal entries so old journals remain interpretable.
- Migration tests run against fixture DBs from prior versions (`13-TEST_STRATEGY.md`).

## What lives outside the database (allowed exceptions)

Only things that are not world state: app config (endpoint URLs, API keys, task→model map — an env/config file), authored content (event seeds, templates, world bible — shipped with the app, referenced by version in the journal), and the app binary itself. Losing all of these and keeping the DB must lose no world state.

## Backup & portability

A game is exportable by copying one file (or a `VACUUM INTO` snapshot from the UI later). Explicitly *not* a save-scumming vector at MVP: no in-app import/duplicate flow; file-system copies are outside the game's contract (a player determined to cheat their own single-player game may).

## Scope tiers

- **Slice:** games, colonists, relationships (affinity only), memories, tavern, menu_items(1), journal, ai_log, migrations scaffold.
- **MVP:** full set above.
- **Future:** archives/compaction for very old journal spans (only if size ever matters; SQLite handles years of text fine), export/import UX.

## Assumptions

- One DB file for all games (not per-game files).
- Journal is never pruned at MVP; text volume from years of play is still trivial for SQLite.
- The player is represented as a pseudo-colonist id in `relationships` to reuse the edge machinery.

## Unresolved

- Exact JSON-column vs. relational-column splits (finalize at slice; bias: relational for anything the sim queries hot).
- Whether `ai_log` stores full prompts or digests + template refs (privacy/size trade; leaning: template refs + variable values).

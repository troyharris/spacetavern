# 09 — AI Contracts

Status: Draft v0.1 (2026-07-19)

This is the load-bearing wall: every AI interaction in the game goes through a typed task with a schema-validated response, and every proposed state change is an **effect** from the vocabulary below. The sim is authoritative; the AI proposes (`decisions/ADR-0002-simulation-authority.md`). Provider access is a single OpenAI-compatible client (`decisions/ADR-0004-ai-provider-boundary.md`); model choice per task is config (`decisions/ADR-0005-model-tiering.md`).

## Task types

| Task                     | Purpose                                       | Input (brief)                               | Output                                  | Default tier |
| ------------------------ | --------------------------------------------- | ------------------------------------------- | --------------------------------------- | ------------ |
| `narrate_beat`           | write a beat that resolves autonomously       | beat brief + hot context                    | narration + effects                     | strong       |
| `resolve_player_action`  | interpret & resolve free text                 | beat/room brief + player text + hot context | narration + stance + effects            | strong       |
| `daily_summary`          | end-of-day recap + diary lines                | day's journal slice + `diaryColonists`      | summary + per-colonist diary lines      | mid/cheap    |
| `generate_colonist`      | new-game cast (MVP) / replacements (post-MVP) | archetype seed + colony context             | backstory + bio_facts + name candidates | strong       |
| `draft_player_backstory` | optional at game start                        | player's prompts                            | backstory text                          | strong       |
| `compress_diary`         | background memory maintenance                 | overflowing diary                           | compressed opening span                 | cheap        |

Every task: structured JSON output, a versioned schema, a token budget, and a fixture suite (`13-TEST_STRATEGY.md`). Game logic references _task names only_ — never model names.

## The effect vocabulary (v1)

The complete set of state changes the AI may propose. Anything else in a response is rejected.

| Effect                     | Payload                                                                 | Validation & clamps                                                              |
| -------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `relationship_delta`       | source, target, dimension (`affinity`\|`romance`), amount               | participants exist & are involved in the beat; \|amount\| ≤ 20                   |
| `mood_delta`               | colonist, amount                                                        | present colonist; \|amount\| ≤ 30                                                |
| `add_memory`               | colonist, text, importance 1–5, tags                                    | ≤200 chars; ≤3 memories per beat per colonist                                    |
| `update_bio_fact`          | colonist, add/remove fact text                                          | ≤120 chars; bio_facts count cap                                                  |
| `update_relationship_note` | source, target, text                                                    | ≤2 lines                                                                         |
| `colonist_leaves_tavern`   | colonist                                                                | must be present                                                                  |
| `money_delta`              | entity (tavern\|colonist), amount                                       | \|amount\| ≤ cap per entity type; cannot force negative colonist cash            |
| `inventory_delta`          | item, amount                                                            | \|amount\| small (breakage/gift scale, not restocking); item must be on the menu |
| `reputation_delta`         | amount                                                                  | \|amount\| ≤ 10                                                                  |
| `set_flag`                 | scope (colonist\|tavern\|colony), key from registry, value, expires_day | keys are a registered enum, not free text                                        |
| `schedule_followup`        | hint, participants, earliest_day, expires_day                           | hint ≤200 chars; live-followup cap                                               |
| `push_economy_index`       | index, amount, decay_days                                               | reserved for Phase 4 global-event tasks; \|amount\| ≤ 0.3                        |

**Deliberately absent:** kill/depart colonist (post-MVP, will be a separate high-tier contract with its own gate), create colonist, set any score, price, or stock level to an absolute value, place restock orders, marry (sim-gated transition), start/clear insolvency, or end the game. Absence from the vocabulary — not prompt instructions — is what makes these impossible.

Phase 2 does not expose `push_economy_index` through a playable task, route, UI control, or event
seed. Its balance harness calls the pure sim shove operation directly; `effects/v1` is not bumped to
pull Phase 4 authority forward. Existing `money_delta` and `inventory_delta` shapes remain v1:
tavern money changes feed the day's other-income/other-expense tallies, while a negative inventory
delta applies only available stock and adds actual replacement cost to cost of goods without adding
revenue or cash movement. Every inventory adjustment emits the requested and applied quantities.

Versioning: the vocabulary is versioned (`effects/v1`); schemas, prompts, fixtures, and the validator advance together.

## Response envelope (shared shape)

```jsonc
{
  "narration": "string, length-capped, present tense, tone rules apply",
  "stance": "played | reframed | deflected",      // resolve_player_action only
  "effects": [ { "type": "...", ... } ],          // may be empty; hard cap ~12/beat
  "followup_hint": null                            // sugar for schedule_followup
}
```

## The validation ladder

1. **Parse** — is it JSON? (Structured-output mode makes this rare to fail; still handled.)
2. **Schema** — zod validation of envelope + each effect payload against the versioned schema.
3. **Rules** — sim-aware checks: referenced colonists exist/are present as required, effect budget per beat, per-effect clamps, tier permissions (e.g. `push_economy_index` only from global-event tasks).
4. **Clamp vs. reject** — out-of-range _numbers_ are clamped and journaled (narration usually still fits); _structural_ violations (unknown effect, illegal target) drop that effect and journal the drop; a response that is mostly illegal fails the response.
5. **Apply** — surviving effects apply atomically in one transaction with journal entries linking narration → effects → resulting state.

## The bounded retry workflow (AI is required)

1. Attempt with the task's configured model.
2. On validation failure: retry the same model and endpoint once with the validator's error report appended. On transport error or timeout: retry the identical request once.
3. On second failure: stop automatically. Journal and log the failure, apply no narration or effects, and preserve the committed work for explicit player retry.
4. Failed openings enter `opening_failed`; failed player actions return to `awaiting_input` with the attempted text retained; failed daily summaries keep the day closed. The UI exposes the appropriate retry control (ADR-0007).

Timeouts per task (assumption: 30 s narrate/resolve, 60 s generation tasks). No fallback model, substitute prose, unbounded retry loop, or automatic replay of a terminal failure.

## Prompt assembly

Prompts are built from versioned templates per task: system frame (world bible + tone rules) + beat brief (sim-provided facts, including the current menu and exact prices) + lightweight room occupants with valid witness IDs + hot context (stat lines, bio_facts, top memories, relationship lines for primary participants) + an explicit total/per-colonist effect budget + task instructions + schema. Prompts never include the full journal or full diaries. The world bible is a hand-maintained content file, not generated.

## Structured output mechanism

Use the endpoint's JSON-schema/structured-output mode where available; degrade to instructed-JSON + robust extraction where not (config flag per endpoint). This keeps local/self-hosted endpoints viable. (Unresolved details in `OPEN_QUESTIONS.md`.)

## Scope tiers

- **Slice:** `resolve_player_action`, `narrate_beat`, `daily_summary`; effect vocabulary minus `push_economy_index`/`set_flag`; full validation ladder; fixtures for the four worked examples in `08`.
- **MVP:** all tasks, full vocabulary, persisted retry states, and polished AI error/status UX. Phase 3 adds `generate_colonist` and `compress_diary` and diary lines on `daily_summary`; `draft_player_backstory` is Phase 4 (`2026-12-25` note below).
- **Future:** high-tier death/departure contract, multi-turn beat conversations, streaming narration.

## Assumptions

- Effect cap ~12 per beat; narration cap ~250 words per beat, ~400 for daily summary.
- One initial attempt + one same-model retry is the complete automatic ladder.

## Resolved (dated)

- 2026-07-20 — Narration lands via polling at the slice, not streaming (`11`'s dated note); the UI shows sim results instantly and an in-fiction wait line while a beat narrates. Streaming remains a possible post-slice polish, not required for MVP.
- 2026-07-20 — Validator clamp events (`validation_clamped` journal entries) are never surfaced to the player — implemented as an internal audit-trail journal type the server filters out of the player-visible log (`src/server/app.ts`'s `PLAYER_FACING_JOURNAL_TYPES`).
- 2026-07-20 — The provider-facing response schema is an exhaustive discriminated `oneOf` beside the canonical Zod vocabulary, with parity tests. `resolve_player_action` requires `stance` during validation (so omission uses the normal retry ladder), and `deflected` responses always apply zero effects; any supplied effects are retained only as `effect_rejected` audit entries.
- 2026-07-20 — Every actual network attempt is logged separately with exact request payload, raw response text, endpoint/model metadata, latency, transport error, and validation report. Attempt logs link to the resulting beat/summary lifecycle journal row; clamps and dropped raw effects land atomically with the applied result.
- 2026-07-20 — Bearerless OpenAI-compatible endpoints are valid; the client simply omits `Authorization` when no key resolves.
- 2026-08-08 — ADR-0007 makes AI configuration mandatory and removes both configured fallback models and deterministic narrative degradation. Exhausted calls persist the exact work for explicit retry.
- 2026-08-08 — `resolve_player_action` is explicitly a closing turn. Obvious invitations for another response fail validation and use the bounded correction retry; the prompt also requires a settled reaction or consequence. This preserves the one-shot action contract and prevents narration from advertising input the UI cannot accept.
- 2026-08-08 — Phase 2 keeps economy shoves as a pure harness-only sim seam; playable AI tasks do
  not gain `push_economy_index` before Phase 4. Existing money/inventory effects become ledger-aware
  without changing their `effects/v1` wire shape.

## Unresolved

- Structured-output capability detection vs. explicit per-endpoint config (leaning: explicit config).
- 2026-12-08 — Phase 3 Step 0 accepted these contracts (`PHASE_3_IMPLEMENTATION_PLAN.md`):
  - **`generate_colonist` (strong, 60 s).** Runs as 5 sequential batches of 5 colonists. The request
    carries the world bible, the batch's 5 archetypes (id, job, age, pronouns, traits,
    `archetypeHint`), the player's name, and the names already taken. Response `{ colonists: [{ slot
1..5, nameCandidates: string[1..3], backstory, bioFacts: string[2..4] }] }`. Validation: exactly
    one entry per slot with unique slots; each candidate matches `^[A-Za-zÀ-ÿ' -]{2,24}$`; the
    chosen name is the first candidate unique (case-insensitive) against names already taken,
    earlier names in the batch, and the player's name, and if none is unique the response fails;
    backstory 80–180 words; each bio fact ≤ 120 chars; tone rules in the prompt. The ordinary retry
    ladder applies per batch; after it the batch is marked `failed`, `ai_task_failed` is journaled,
    generation stops, and the game stays `generating` behind explicit retry. The AI never sets
    stats, jobs, traits, wages, or cash.
  - **`daily_summary` diary lines.** Task-specific schema `{ narration, effects: [] (max 0),
diaryLines: [{ colonistId, text ≤ 280 chars }] }`. The request lists `diaryColonists: [{id,
name}]` (everyone with activity that day: arrived, turned away, ordered, stock_out, beat
    participant, memory added, effect target; pure narrator function `diaryEligibleColonists`).
    Each line's `colonistId` must be eligible, at most one line per colonist; invalid or extra lines
    are dropped and audited as `diary_line_rejected { colonistId, reason }`; if more than 50% of
    supplied lines are invalid the whole response fails into the normal retry ladder; missing
    lines are allowed. Old pending rows read `diaryColonists` as `[]`.
  - **`compress_diary` (cheap, 60 s).** Request `{ colonistId, throughDay, openingBefore,
entriesToCompress }`; response `{ opening: string ≤ 900 chars }`. Applying is idempotent and
    happens only if `compressed_through_day < throughDay`.
  - **`resolve_player_action` brief class `unprompted`** is added for unprompted actions (`08`).
  - **Diary in prompts.** Beat participants only, as a section headed `Diary (private context; never
quote):` with opening + entries. Never shown to the player.
  - **Prompt budgets.** `PROMPT_BUDGET_CHARS` on the user prompt: `narrate_beat` /
    `resolve_player_action` 16,000; `daily_summary` 14,000; `generate_colonist` 8,000;
    `compress_diary` 8,000. A deterministic guard trims oldest diary entries first, then the diary
    opening, then lowest-effective-importance memories beyond the top 3; it never trims sim facts,
    the menu, or the player's text. Tests assert no prompt exceeds its budget; a measured baseline
    already over budget is reported, not papered over by raising the budget. `roomOccupants` is
    bounded by the 12 seats. The day slice moves to the narrator (`buildDaySlice`) and collapses
    arrivals, departures, orders, and turned-away entries into one tally line per colonist while
    keeping beat, summary, ledger, and economy lines verbatim.
  - **Background retry.** Background maintenance tasks (`compress_diary`) retry nightly, bounded
    and invisibly to the story (ADR-0007 clarification); story-bearing tasks keep explicit player
    retry. Phase 3 config adds both new tasks to the required startup task list.
  - **Call accounting** is in ADR-0005's dated note.
  - **Bookkeeping.** `ai_task_failed.task` adds `generate_colonist` and `compress_diary`. Extra
    keys on the non-strict envelope are stripped silently, so each new field is declared in its
    task-specific schema, never added informally.
- 2026-12-08 — Phase 3 Step 2 implemented prompt budgets and the day slice:
  - `PROMPT_BUDGET_CHARS` lives in `narrator/budget.ts`; `trimContextToBudget` trims in the contract
    order (oldest diary entries, diary openings, then memories ranked beyond the top 3) and reports
    `fits: false` rather than touching sim facts, the menu, or player text. Beat briefs are built
    against `16,000 − (500 + 64)` so one stored brief fits both `narrate_beat` and
    `resolve_player_action` with a maximum-length player input. Diaries are accepted by
    `buildBeatBrief` but nothing supplies them until Step 7.
  - `buildDaySlice` (`narrator/daySlice.ts`) replaces the orchestrator's `renderDaySlice`. It tallies
    arrivals, departures, and drinks into one line per colonist, placed where that colonist first
    appears, and keeps every other line verbatim — including `stock_out` lines, which are bounded by
    the seat count (12 × 8 ticks). `colonist_turned_away` joins the tally (added in Step 4, 2026-12-24).
  - `relationship_kind_changed` is a journal bookkeeping type (empty render, never player-facing).
- 2026-12-24 — Phase 3 Step 6 implemented `generate_colonist` and the cast-generation lifecycle
  (`narrator/castBatch.ts`, `narrator/tasks.ts#generateColonistBatch`, `orchestrator/castGeneration.ts`):
  - Validation follows the contract exactly, with three small tightenings: a name candidate must also
    contain at least one letter (the charset alone admits `"--"` or two spaces); slots are processed
    in ascending order so the "first unique candidate" choice is deterministic whatever order the model
    lists them; and a hard 1,600-character backstory cap in the shared schema bounds hostile text
    before words are counted. Stat-like extra keys fail the strict response schema (the AI never sets
    stats). The structured-output JSON schema is `GENERATE_COLONIST_JSON_SCHEMA` in `shared/effects.ts`.
  - The user prompt is `The keeper's name`, `Names already taken`, and one `Slot N (colonist #id)` line
    per archetype (job, age, pronouns, traits, seed). Wage, cash, mood, and sociability are never sent.
    Tone constraints come from the world bible in the system prompt. It stays far under the 8,000-char
    `generate_colonist` budget (asserted in tests).
  - `ai_task_failed.task` adds `generate_colonist` (`compress_diary` is added in Step 7). A failed batch
    is journaled once and never silently retried: neither the setup poll nor the startup check retries a
    `failed` batch; only `POST /setup/retry` does.
  - New games persist `GENERATED_CAST_DAILY_UPKEEP` (30, docs/06) as the tavern's upkeep.
- 2026-12-24 — Phase 3 Step 7 implemented diaries (`narrator/diary.ts`, `orchestrator/diaryCompression.ts`,
  `store/{diaryRepo,compressionRepo}.ts`, migration 013):
  - **`daily_summary` has its own parser** (`validateDailySummary`); it does not use the shared
    envelope. The provider schema (`DAILY_SUMMARY_JSON_SCHEMA`) requires `diaryLines`; the parser
    treats an omitted `diaryLines` as `[]` so older fixtures and old responses still parse. Proposed
    `effects` are ignored (the task never changes state). Line rejection reasons are
    `unknown_colonist`, `duplicate` (the first line wins), `oversized` (> 280 chars; exactly 280 is
    accepted), `empty`, and `malformed`. "More than 50 %" is strict: 1 of 2 invalid is tolerated, 2 of 3
    fails the response into the retry ladder. With no eligible colonists (old rows) any supplied line
    is invalid. Narration over 1,600 characters fails.
  - **Eligibility** (`diaryEligibleColonists`) reads `colonist_arrived`, `colonist_turned_away`,
    `drink_ordered`, `stock_out`, `memory_added`, `beat_created` participants, and the targets of
    `effect_applied` (both ends of an edge, money and follow-up participants). Departures alone do not
    count. It is computed from the day's journal inside the close transaction and frozen in
    `pending_day_summaries.request_json`, so a resumed summary asks about the same colonists.
  - **Diary entry day** is the closed day. A re-run never appends a second entry for the same day.
  - **Compression split** (`planDiaryCompression`): keep the newest entries whose words total
    ≤ 400; compress the rest; `throughDay` is the newest compressed entry's day. If a long backlog
    would exceed the `compress_diary` prompt budget, only the oldest entries that fit are taken and
    the next overflow pass takes more (the budget is never raised). The request is frozen in
    `pending_diary_compressions.request_json`.
  - **Compression response** is strict `{ opening }`, trimmed, 1–900 chars; extra keys fail. An opening
    that does not fit is a validation failure on the normal ladder, not a truncation.
  - **Prompt use.** `loadDiaryContexts` supplies a diary only for the beat participant; the existing
    trim guard (Step 2) applies. `ai_task_failed.task` now includes `compress_diary`.
  - **Live evals.** The daily-summary prompt and schema changed in this step. `npm run evals` was
    **not** run (it calls live models and costs money); the live daily-summary diary-line behavior is
    unverified against a real model and is on the Step 12 live-eval list.
- 2026-12-25 — Phase 4 Step 0 accepted these contracts (`PHASE_4_IMPLEMENTATION_PLAN.md`):
  - **`effects/v2`.** `EFFECTS_VERSION` becomes `'effects/v2'` (shared schema and sim mirror). The only
    addition is `relationship_step { source, target, step: 'become_lovers' | 'become_partners' |
'separate' }` (rules in `05`); the zod union, provider `oneOf`, sim effect type, mapper, and parity
    tests advance together. Old journals keep their recorded `effectsVersion` and stay readable.
    `push_economy_index` stays reserved: **no playable task exposes it**, and the sim's catalog is the
    only source of economy shoves (`06`).
  - **`relationship_step` validation.** `source ≠ target`, both exist, at least one is a colonist, and
    every colonist id is a beat participant. An edge involving the keeper is allowed only from
    `resolve_player_action` (reason `step_requires_keeper_action` otherwise). At most one per response.
    Deflected responses drop all effects. Briefs list only the currently available steps, and the task
    instructions forbid narrating a status change that is not proposed.
  - **`schedule_followup` rules.** Participants 1–3 unique ids (existing colonists or the keeper) with at
    least one colonist; `earliestDay` clamped to `[today + 1, today + 14]`; `expiresDay` defaults to
    `earliestDay + 7` and is clamped to `[earliestDay, earliestDay + 14]`; one per response
    (`followup_per_response_cap`); live cap 5 (`followup_live_cap`). `followupHint` on the envelope stays
    parse-compatible, is never applied, and prompts never mention it.
  - **`narrate_beat` variants.** One task and one response schema, with four instruction variants:
    decision opening (unchanged), autonomous whole-beat, window opening (stop at the brink, do not
    address the keeper), and window closing ("The keeper did not step in…", with the stored opening in
    a `What already happened:` section). Every variant except the decision opening rejects narration
    that leaves the beat open, through the normal retry ladder. `ValidationContext` gains `mode`, `phase`,
    `currentDay`, and `liveFollowupCount`.
  - **`daily_summary` additions.** The request gains `liveFollowups` (up to 5, the only threads the
    summary may foreshadow) and `colonyBulletin` (tomorrow's headline). Old rows read `[]` and null.
  - **`draft_player_backstory`** (strong, 60 s; the sixth required startup task). Request: player name
    and an optional concept (≤ 300 chars). Response: strict `{ backstory }`, third person, past tense,
    60–140 words, ≤ 1,000 chars, no colonist named. A failure uses the normal ladder and then returns
    `ai_unavailable`. **Deliberate exception:** no game exists yet, so nothing is persisted and no
    `ai_log` row is written (`ai_log.game_id` is NOT NULL; `10`).
  - **Call accounting** is in ADR-0005's dated note.
- 2026-12-25 — Phase 4 Step 6 shipped `effects/v2` (`PHASE_4_IMPLEMENTATION_PLAN.md`, Contract 5):
  - `EFFECTS_VERSION` is `'effects/v2'` in `shared/effects.ts` and the sim mirror; the zod union, provider
    `oneOf`, `SimEffect`, `toSimEffect`, and the parity tests carry `relationship_step`. Old `effects/v1`
    journal rows parse unchanged.
  - Validation drop reasons: `step_requires_keeper_action` (an edge with the keeper outside
    `resolve_player_action`), `relationship_step_per_response_cap`, a non-participant colonist, self, and
    unknown ids. A step the sim refuses is journaled as `relationship_step_refused` and writes no
    `effect_applied`.
  - Prompt text: every playable beat instruction ends with "Propose `relationship_step` only for a listed
    step, and only when the narration shows that moment. Never narrate a change in relationship status that
    you do not propose." `narrate_beat` variants add that a step involving the keeper is proposed only in
    response to the keeper's own action. Briefs add `Relationship steps available for A and B: …` lines.
  - **Prompt snapshots re-blessed (8, `narrator/__snapshots__/tasks.test.ts.snap`):** each changed only by
    the appended instruction sentence(s) above. **Live evals were not run**; the romance behavior is
    unverified against a real model (eval scenario `the-romance-landing` is added for Step 12).

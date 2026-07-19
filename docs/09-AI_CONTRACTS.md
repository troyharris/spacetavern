# 09 — AI Contracts

Status: Draft v0.1 (2026-07-19)

This is the load-bearing wall: every AI interaction in the game goes through a typed task with a schema-validated response, and every proposed state change is an **effect** from the vocabulary below. The sim is authoritative; the AI proposes (`decisions/ADR-0002-simulation-authority.md`). Provider access is a single OpenAI-compatible client (`decisions/ADR-0004-ai-provider-boundary.md`); model choice per task is config (`decisions/ADR-0005-model-tiering.md`).

## Task types

| Task | Purpose | Input (brief) | Output | Default tier |
|---|---|---|---|---|
| `narrate_beat` | write a beat that resolves autonomously | beat brief + hot context | narration + effects | strong |
| `resolve_player_action` | interpret & resolve free text | beat/room brief + player text + hot context | narration + stance + effects | strong |
| `daily_summary` | end-of-day recap + diary lines | day's journal slice | summary + per-colonist diary lines | mid/cheap |
| `generate_colonist` | new-game cast (MVP) / replacements (post-MVP) | archetype seed + colony context | backstory + bio_facts + name candidates | strong |
| `draft_player_backstory` | optional at game start | player's prompts | backstory text | strong |
| `compress_diary` | background memory maintenance | overflowing diary | compressed opening span | cheap |

Every task: structured JSON output, a versioned schema, a token budget, and a fixture suite (`13-TEST_STRATEGY.md`). Game logic references *task names only* — never model names.

## The effect vocabulary (v1)

The complete set of state changes the AI may propose. Anything else in a response is rejected.

| Effect | Payload | Validation & clamps |
|---|---|---|
| `relationship_delta` | source, target, dimension (`affinity`\|`romance`), amount | participants exist & are involved in the beat; \|amount\| ≤ 20 |
| `mood_delta` | colonist, amount | present colonist; \|amount\| ≤ 30 |
| `add_memory` | colonist, text, importance 1–5, tags | ≤200 chars; ≤3 memories per beat per colonist |
| `update_bio_fact` | colonist, add/remove fact text | ≤120 chars; bio_facts count cap |
| `update_relationship_note` | source, target, text | ≤2 lines |
| `colonist_leaves_tavern` | colonist | must be present |
| `money_delta` | entity (tavern\|colonist), amount | \|amount\| ≤ cap per entity type; cannot force negative colonist cash |
| `inventory_delta` | item, amount | \|amount\| small (breakage/gift scale, not restocking) |
| `reputation_delta` | amount | \|amount\| ≤ 10 |
| `set_flag` | scope (colonist\|tavern\|colony), key from registry, value, expires_day | keys are a registered enum, not free text |
| `schedule_followup` | hint, participants, earliest_day, expires_day | hint ≤200 chars; live-followup cap |
| `push_economy_index` | index, amount, decay_days | only from global-event tasks; \|amount\| ≤ 0.3 |

**Deliberately absent:** kill/depart colonist (post-MVP, will be a separate high-tier contract with its own gate), create colonist, set any score to an absolute value, touch prices/stock levels, marry (sim-gated transition), end the game. Absence from the vocabulary — not prompt instructions — is what makes these impossible.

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
4. **Clamp vs. reject** — out-of-range *numbers* are clamped and journaled (narration usually still fits); *structural* violations (unknown effect, illegal target) drop that effect and journal the drop; a response that is mostly illegal fails the response.
5. **Apply** — surviving effects apply atomically in one transaction with journal entries linking narration → effects → resulting state.

## The retry & fallback ladder (game never blocks — core principle)

1. Attempt with the task's configured model.
2. On parse/schema failure: **one** retry, same model, with the validator's error report appended.
3. On second failure or transport error: fall back to the task's configured fallback model (may be a cheaper/different provider via the same endpoint config), one attempt.
4. On total failure: **degrade gracefully** — beat downgrades to template acknowledgment with zero effects (`07-EVENT_SYSTEM.md`); daily summary falls back to the deterministic ledger; player action gets an in-fiction "the moment slips past" with an offer to retry the same input later. Failure journaled; a subtle UI indicator shows AI trouble (`11-TECHNICAL_ARCHITECTURE.md` for offline mode).

Timeouts per task (assumption: 30 s narrate/resolve, 60 s generation tasks). No unbounded retry loops; no queued replays of stale beats.

## Prompt assembly

Prompts are built from versioned templates per task: system frame (world bible + tone rules) + beat brief (sim-provided facts) + hot context (stat lines, bio_facts, top memories, relationship lines for participants) + task instructions + schema. Prompts never include the full journal or full diaries. The world bible is a hand-maintained content file, not generated.

## Structured output mechanism

Use the endpoint's JSON-schema/structured-output mode where available; degrade to instructed-JSON + robust extraction where not (config flag per endpoint). This keeps local/self-hosted endpoints viable. (Unresolved details in `OPEN_QUESTIONS.md`.)

## Scope tiers

- **Slice:** `resolve_player_action`, `narrate_beat`, `daily_summary`; effect vocabulary minus `push_economy_index`/`set_flag`; full validation ladder; fixtures for the four worked examples in `08`.
- **MVP:** all tasks, full vocabulary, fallback models, offline degradation.
- **Future:** high-tier death/departure contract, multi-turn beat conversations, streaming narration.

## Assumptions

- Effect cap ~12 per beat; narration cap ~250 words per beat, ~400 for daily summary.
- One retry + one fallback attempt is the whole ladder (cost-bounded worst case).

## Unresolved

- Streaming narration to the UI at MVP or post-MVP polish?
- Whether validator clamp events should ever be surfaced to the player (leaning: never; journal only).
- Structured-output capability detection vs. explicit per-endpoint config (leaning: explicit config).

# 05 — Relationships and Memory

Status: Draft v0.1 (2026-07-19)

Relationships make the drama legible; memory makes it _persist_. Both must stay bounded no matter how long a game runs (infinite sandbox, pillar P2), so this doc defines not just the model but the compression pipeline.

## Relationship model

A directed edge per ordered pair that has ever mattered (sparse — most of the 25×25 grid stays at implicit neutral until touched):

| Field          | Type               | Notes                                                                                                                                                |
| -------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| source, target | colonist or player | directed: A→B can differ from B→A                                                                                                                    |
| affinity       | −100..100          | general warmth/hostility                                                                                                                             |
| romance        | 0..100             | romantic interest of source toward target; 0 for most edges                                                                                          |
| kind           | label              | `neutral`, `friends`, `rivals`, `lovers`, `partners`, `married`, `estranged`, `family` — derived from thresholds + events, stored for prompt clarity |
| notes          | 1–2 short lines    | AI-authored current texture ("still hasn't forgiven the cargo bay incident"), length-capped                                                          |

Rules:

- Scores change **only** via clamped effects (`relationship_delta`, max ±20 per beat) or small deterministic drift (co-presence warms slightly, long absence cools slightly, decaying toward neutral not below established bonds).
- `kind` transitions are sim-gated: e.g. `lovers` requires mutual romance above a threshold plus an explicit beat outcome; `married` requires an accepted proposal beat (post-MVP for colonist pairs, see tiers). The AI cannot set `kind` directly — it proposes the beat outcome; the sim applies the transition rule.
- Player↔colonist edges use the same model, so the punch example works mechanically: big negative `relationship_delta` from the victim, smaller ones from witnesses, plus a tavern `reputation_delta`.

## Romance arcs (design sketch)

Slow-burn by construction: romance rises only through repeated positive beats (bounded per-beat gain), can be one-sided, and rejection beats can _raise_ hidden romance while lowering short-term affinity (the raw idea's "rejects but secretly likes" case — modeled honestly as diverging scores, not a narrator whim). Proposals (player→colonist) unlock only past high thresholds on both edges. Explicit content is out of bounds; courtship is written TV-tasteful (tone pillar).

## Memory hierarchy (three temperatures)

**Hot — bio_facts + top memories.** Per colonist: length-capped `bio_facts` (currently-true facts) and the top-K memories by importance/recency (**assumption: K=5**). Always included when the colonist appears in a prompt. Bounded size forever.

**Warm — the diary.** A rolling first-person-ish narrative of the colonist's time on the colony, appended by the summarization pipeline. Capped (**assumption: ~800 words**); when it overflows, the oldest span is compressed into the...opening paragraph ("The early months: …"). Included in prompts only for beats that center this colonist.

**Cold — the journal.** The append-only, never-deleted record of everything (`10-DATA_MODEL.md`). Not sent to models except as the day's slice for summaries. Source of truth for debugging, replays, and regenerating warm/hot layers if summarization misbehaves.

### Memories

`add_memory` effects create discrete entries: `{colonist, text ≤200 chars, importance 1–5, day, tags[]}`. Importance decays slowly for low-tier memories; importance-5 memories never decay (the punch is forever). Memory text is AI-authored; caps, tags, and counts are validated.

### Summarization cadence

- **Nightly:** the daily-summary call (already budgeted in `02`) also returns per-colonist diary line(s) for colonists who had journal activity that day — one call, structured output, cheap-model eligible.
- **On overflow:** diary compression runs as a background task per colonist, never blocking play; on failure it retries next night (the diary just runs long meanwhile — graceful degradation).

## Consistency guarantee

The narrator only ever sees hot (+ sometimes warm) context, so contradictions with deep history are possible in prose. Policy: journal is truth; if the narrator contradicts an _authoritative_ fact (sim state), validation catches what it can (effects touching dead/absent colonists, etc.), and prose slips are tolerated as the cost of bounded context. Importance-5 memories existing in hot context is the main defense: the things players remember, the narrator remembers.

## Scope tiers

- **Slice:** player↔colonist edges only, affinity only; memories without decay; no diary (journal + hot facts suffice for one evening).
- **MVP:** full edge model incl. romance scores, diary pipeline, memory decay, colonist↔colonist edges. Phase 3 delivers the diary pipeline, decay, colonist↔colonist edges, and the `neutral`/`friends`/`rivals` kinds; romance scores and the rest of the kind vocabulary arrive in Phase 4.
- **Future:** marriages (player and colonist-pairs), families, grief webs after deaths, rivalry arcs with multi-day scheduled callbacks.

## Assumptions

- K=5 hot memories; diary cap ~800 words; notes ≤2 lines — all tuning data.
- Relationship drift runs in the daily off-screen step, not hourly.

## Unresolved

- None for the Phase 3–4 scope (see Resolved). `married`/`family` kinds and `notes` remain post-MVP or later.
- 2026-12-08 — Phase 3 Step 0 (contracts in `PHASE_3_IMPLEMENTATION_PLAN.md`):
  - **Kinds (resolves symmetry).** Phase 3 produces only `neutral`, `friends`, `rivals`, via pure
    `deriveKind` in `sim/relationships.ts`. Colonist↔colonist kinds are symmetric: `friends` when
    both directions have affinity ≥ 40, `rivals` when both ≤ −40, and both directed edges store the
    same kind. Hysteresis: an existing kind is kept until either direction's affinity is inside
    ±30, then it becomes `neutral`. Colonist→player edges use their own affinity only with the same
    thresholds and hysteresis. Kinds are recomputed after `applyEffects` and after the off-screen
    step; each change emits the bookkeeping entry `relationship_kind_changed { source, target,
from, to }`. The AI cannot set a kind. `lovers`, `partners`, `married`, `estranged`, `family`
    are reserved and never produced before Phase 4. The off-screen drift rules are in `03`.
  - **Memory decay (resolves the schedule).** `effectiveImportance(importance, ageDays)` in
    `sim/memory.ts`: importance 5 never decays; importance 4, 3, 2, 1 lose 1 point every 60, 30,
    14, 7 days, floor 0. Effective 0 leaves hot context; rows are never deleted. Hot memories rank
    by effective importance desc, day desc, id desc; K = 5. The store query stays bounded
    (`importance = 5 OR day > currentDay − 240`, `LIMIT 50` per colonist) and JS ranks the result.
  - **Diary transparency (resolves the question): hidden.** The player never sees diary text; diaries
    are prompt context only, for beat participants, under the heading `Diary (private context;
never quote):`. Personnel files show bio facts and relationship words only.
  - **Diary mechanics.** Table shape in `10`: `opening` + `entries_json` replace the single `text`
    column. Nightly lines come from `daily_summary` (`09`); at 800 words (`DIARY_MAX_WORDS`) a
    background `compress_diary` keeps the newest ≤ 400 words (`DIARY_KEEP_RECENT_WORDS`) verbatim and
    folds the rest into an opening ≤ 900 chars. Compression is idempotent, never blocks play, and
    retries nightly (ADR-0007 clarification).
  - **Casting.** Spotlight rotation weights are in `07`.
- 2026-12-08 — Phase 3 Step 2 implemented kinds, decay, and hot context v2:
  - **Boundary readings.** `deriveKind` enters `friends`/`rivals` at ±40 (inclusive) and keeps a held
    kind while every governing affinity is ≥ 30 (friends) or ≤ −30 (rivals), inclusive; below that it
    re-derives from the entry thresholds, so an edge that jumps straight across zero becomes `rivals`
    or `neutral`, never a stale `friends`. A missing reverse edge counts as affinity 0 (so one-sided
    affection is never `friends`). Recompute runs once per `applyEffects` batch, after all effects.
  - **Hot context v2.** A participant's block names the colonist→player kind
    (`… affinity A, romance R, kind K`) and adds `Feelings about others in the room:` with up to
    three of that colonist's own edges to _present_ colonists, by |affinity| desc then target id
    (zero-affinity edges skipped). Memories show _effective_ importance. The orchestrator
    (`loadHotMemories`) ranks the store's bounded candidate set with `sim/memory.ts`.
- 2026-12-25 — Phase 4 Step 0 accepted romance and kinds v2 (`PHASE_4_IMPLEMENTATION_PLAN.md`, Contract 5):
  - **Kinds.** `SimRelationshipKind` becomes `neutral | friends | rivals | lovers | partners |
estranged`; `married` and `family` stay reserved and are never produced. Each relationship carries
    `kindSinceDay`, set to the current day on every kind change. Keeper↔colonist and colonist↔colonist
    pairs both reach `lovers` and `partners`, and a pair can become `estranged`. Each person has at most
    one lover or partner at a time. Marriage stays out.
  - **`relationship_step { source, target, step }`** (`effects/v2`, `09`) is the only way to start or
    end a romance. Steps: `become_lovers` (from `neutral`, `friends`, `estranged`; every governing edge
    needs romance ≥ 50 and affinity ≥ 30; neither person already lovers/partners with someone else),
    `become_partners` (from `lovers`; ≥ 7 days as lovers, romance ≥ 70, affinity ≥ 50), and `separate`
    (from `lovers` or `partners` to `estranged`, no gate). Governing edges: both directed edges for a
    colonist pair; only the colonist→player edge for a keeper pair. A refused step is journaled
    (`relationship_step_refused { reason: wrong_kind | thresholds | too_soon | already_committed }`) and
    applies nothing. An accepted step journals `relationship_kind_changed { cause: 'step' }`.
    Thresholds live in `sim/tuning.ts`.
  - **Derivation.** `lovers` and `partners` hold while every governing edge has affinity ≥ 0 and romance
    ≥ 30, else they become `estranged` (`cause: 'derived'`). `estranged` is sticky: derivation moves it
    only to `rivals` (every governing affinity ≤ −40); only `become_lovers` otherwise leaves it.
    `neutral`/`friends`/`rivals` keep the Phase 3 rules. Off-screen drift still never touches romance.
  - **Briefs.** A pure helper lists only the steps whose gates are met right now, so the narrator
    proposes only what the sim would accept. Peer lines add `romance R` when R > 0.
  - **Orientation** is narrator-implicit (`04`).
- 2026-12-25 — Phase 4 Step 6 implemented the above (`PHASE_4_IMPLEMENTATION_PLAN.md`):
  - **Gate order.** A refused step reports the first failing check: `wrong_kind` (the pair's kind does not
    allow the step), then for `become_lovers` `already_committed` (either person has a lovers/partners edge
    with someone else, the keeper included) before `thresholds`; for `become_partners` `thresholds` before
    `too_soon`, so `too_soon` always means "the stats are fine, wait". `too_soon` measures from the later
    `kindSinceDay` of the governing edges. A missing governing edge reads as affinity 0, romance 0.
  - **Edges written.** An accepted step writes the new kind and `kindSinceDay = today` to every directed edge
    of the pair that exists (the colonist→player edge is created for a keeper pair) and journals one
    `relationship_kind_changed { cause: 'step' }` per changed edge. A `player→colonist` edge holding a
    romance kind mirrors the colonist→player edge through derivation.
  - **Derivation** runs through `recomputeKinds(relationships, day)` after `applyEffects` and after the
    off-screen step; every kind change (derived or stepped) stamps `kindSinceDay`.
  - **Brief helper wiring.** `narrator/` imports sim types only (`11`), so `buildBeatBrief` takes the
    availability check as an injected `availableSteps(a, b)`; the orchestrator binds the sim's
    `availableRelationshipSteps` to the beat's state. The step lines are fixed when the brief is built;
    the sim re-checks every gate when the effect applies.
  - **Personnel.** The personnel word is the romance word for `lovers`, `partners`, and `estranged`; the
    other kinds keep the Phase 3 affinity words.

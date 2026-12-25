# ADR-0005 — Model Tiering: Quality-First Defaults

Status: Accepted · 2026-07-19

## Context

Core principle: expensive model calls are reserved for situations where they materially improve the player's experience. Interview decision: the owner's posture is **quality-first** — the emergent storytelling _is_ the product, so the narrative-bearing calls should default to strong models. These are compatible because the architecture already minimizes call _count_ (sim decides, AI narrates: ambient play costs nothing; ~2–4 narrated beats + 1 summary per evening).

## Decision

**Strong models by default for narrative-bearing tasks; cheaper tiers where prose quality doesn't reach the player; call count bounded by design; all of it config, none of it code.**

1. Default tier map (shipped config, player-overridable):
   - **Strong:** `resolve_player_action`, `narrate_beat`, `generate_colonist`, `draft_player_backstory` — the words the player actually experiences and the cast they live with.
   - **Mid/cheap:** `daily_summary` (structured recap), `compress_diary` (background maintenance).
2. Cost is governed primarily by **architecture** (pacing budget, one beat per tick, soft cap on unprompted actions, bounded retry ladder) rather than by model downgrading.
3. Task→model mapping lives in config (ADR-0004); players can dial any task up or down. A settings screen shows the current mapping (read-mostly at MVP).
4. The eval harness (`13`) publishes per-model contract-compliance and quality notes, so "cheaper" configurations are qualified options, not guesses.
5. Worst-case automatic call ceiling is documented and tested: (pacing budget + unprompted cap + summary) × 2 attempts — a bounded, predictable number. Player-triggered retries are separately explicit.

## Alternatives considered

- **Frugal-by-default (cheap models everywhere, strong reserved for rare major events)** — defensible economics, but it puts the weakest writer on the game's signature moments; the product thesis says the prose is the product. Rejected as default; remains one config away for cost-sensitive players.
- **Player-facing quality dial as the primary mechanism** — pushes a design responsibility onto players before they can judge trade-offs; config sprawl anti-pillar. Deferred to a polished settings feature later; the plumbing exists regardless.
- **Dynamic tiering (router model picks a model per call)** — adds a meta-call, latency, and an untestable decision layer to save money the architecture already saves. Rejected.

## Consequences

- An evening's spend is dominated by a handful of strong-model calls; the mechanism keeping that affordable is the beat budget, which is also the pacing design — one lever, two jobs.
- Players with local models or tight budgets remap tasks in config without touching code.
- If future features add call sites (multi-turn beats, streaming), they must state their tier and their addition to the per-evening ceiling in this ADR's terms.

## Amendment

- 2026-08-08 — ADR-0007 supersedes the fallback-model rung. Tiering still selects one configured
  model per task; exhausted attempts persist the work for explicit retry.

## Dated note

- 2026-12-08 — Phase 3 call sites and their ceilings (the rule in Consequences above):
  - `generate_colonist` (strong): 5 batch calls per new game, so at most 10 attempts with the
    automatic ladder; player retries are separate.
  - `compress_diary` (cheap): at most one call per colonist per night, so at most 25 compressions
    nightly in the worst case, each at most 2 attempts; one is only requested when a diary exceeds
    800 words.
  - Unprompted actions (strong, `resolve_player_action`): cap 6 per evening, as already counted.
    Over-cap actions make no AI call.
  - `daily_summary` also returns diary lines in the same call: no new call site.
    The per-evening ceiling is therefore (1 scheduled beat + 6 unprompted + 1 summary) × 2 attempts on
    the existing tiers, plus up to 25 cheap-tier compressions per night; new-game cost is the five
    generation calls. No config model names appear outside config files.

- 2026-12-25 — Phase 4 call sites and their ceilings (`PHASE_4_IMPLEMENTATION_PLAN.md`, Contract 10):
  - Per evening, at most 4 scheduled beats of at most 2 strong calls each (decision: opening +
    resolution; window: opening + closing or intervention; autonomous: 1), so at most 8 strong calls.
    Adding 6 unprompted actions and 1 daily summary gives at most 15 calls per evening, each with up to
    2 attempts. Colony events add no call site: their narration is a scheduled beat inside the budget.
  - `draft_player_backstory` (strong): one call (at most 2 attempts) per click, before a game exists.
  - No model names appear outside config files.

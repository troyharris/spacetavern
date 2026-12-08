# ADR-0007 — AI Is a Required Runtime Dependency

Status: Accepted · 2026-08-08

## Context

The original slice treated offline play as a first-class mode: model failures could substitute
authored beat openings, generic resolutions, or deterministic daily summaries. That kept the loop
moving, but it also allowed the game to present non-AI placeholder prose as if it were the same
product. Space Tavern is now explicitly a true AI game: its authored simulation can run locally,
but its story-bearing moments must be written and resolved by a configured model.

## Decision

**AI configuration and availability are required for narrative progress. There are no runtime
model or prose fallbacks.**

1. Startup requires valid configuration for every slice task and fails before opening world state
   when configuration is missing or incomplete.
2. Each task gets one primary attempt and one automatic retry against the same configured model
   and endpoint. Validation failures include the error report; transport failures retry the same
   request.
3. If both attempts fail, no narration or effects are substituted. The committed beat or closed
   day remains pending, the failure is logged, and the player chooses when to retry.
4. Failed player-action resolution returns to the same pending question with the attempted input
   retained. Failed beat openings and daily summaries expose dedicated retry controls.
5. Fixture AI remains valid for network-free automated tests; it is a test double, not a runtime
   mode.
6. Historical `fallback` journal values and `ai_log.is_fallback` remain readable for migration and
   old-game compatibility, but new runtime writes never use them.

## Alternatives considered

- **Keep template and ledger degradation** — maximizes uptime, but turns AI failure into visibly
  thinner authored prose and misrepresents the product. Rejected.
- **Configure a second fallback model** — can bridge provider outages, but still changes the writer
  and quality contract invisibly. Rejected; players may retry after changing their explicit task
  configuration.
- **Retry indefinitely in the background** — hides transient failures but creates unbounded cost,
  stale work, and loss of player control. Rejected.

## Consequences

- A configured endpoint is required to start and play.
- Ambient ticks remain deterministic and cheap, but a pending narrative moment deliberately stops
  advancement until AI succeeds.
- Failure states and retry controls are part of the persisted lifecycle and require crash tests.
- The worst-case automatic call count is two attempts per task invocation; later retries are
  explicit player actions.
- ADR-0004's fallback-model configuration and ADR-0005's fallback attempt are superseded.

## Clarification

- 2026-12-08 — Background maintenance tasks (Phase 3's `compress_diary`) are not story-bearing: their
  failure is journaled as `ai_task_failed` but never pauses play, and they retry automatically once
  per successful nightly close, bounded and invisibly to the story, with no substitute output.
  Story-bearing tasks (`narrate_beat`, `resolve_player_action`, `daily_summary`, and cast
  generation's `generate_colonist`) keep the explicit player-retry rule above and never substitute
  prose.

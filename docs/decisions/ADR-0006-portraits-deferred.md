# ADR-0006 — Portraits Deferred: Text-Only MVP

Status: Accepted · 2026-07-19

## Context

The raw concept called for dynamic colonist portraits generated per game by an image-generation model "very constrained to the style and format the game requires" (1980s sci-fi pixel art). Style-consistent generative pixel art across dozens of generations is genuinely hard: style drift is the norm, it adds a second AI pipeline (provider, cost, failure modes, evals) orthogonal to the game's core risk, and portrait quality doesn't gate the thing the slice must prove — that the loop is fun and the text contract holds.

## Decision

**The MVP is text-only. No portraits of any kind ship in MVP; the aesthetic burden falls on typography and the terminal skin (`12`), which is on-theme and cheap. The data model and UI reserve the slots now.**

1. `colonists.portrait_ref` exists (nullable) from the first schema; personnel files and the room panel lay out a portrait slot that renders empty gracefully.
2. Sequenced return of art (Phase 8, `15`): first **user-supplied pixel-art backdrops**, then a **curated portrait pool** (hand-made art assigned by trait/job matching), and only then the **generative pipeline experiment**.
3. Revisit criteria for the generative experiment: MVP shipped; a pool pipeline already working (it's the fallback when generation fails style checks); a candidate technique demonstrated to hold a pixel-art style consistently across ≥20 generations in a spike, at acceptable per-colonist cost.

## Alternatives considered

- **Generative portraits in MVP** — commits the riskiest, least-load-bearing pipeline before the core game exists; a bad portrait actively damages a character the text built. Rejected.
- **Curated pool in MVP** — safer, but demands a real art sourcing effort (25+ portraits in one style) during exactly the phases that must prove sim + contract; art becomes a schedule hostage. Rejected for MVP; it's the designated first step back in Phase 8.
- **Abstract procedural avatars (glyphs/silhouettes)** — cheap and consistent, but reads as placeholder rather than aesthetic; weaker than committing to typography. Rejected.

## Consequences

- MVP presentation must *win* as text: font, palette, and log voice carry identity (this pressure is intentional and productive — see `12`).
- Character attachment forms through prose alone at MVP; when portraits arrive they must match established mental images "well enough" — the pool's trait-matching exists for this, and portraits arriving as an update is a feature moment, not a retrofit.
- No second AI provider, no image costs, no style-drift eval burden until the game has earned them.
- The reserved `portrait_ref`/UI slots make the eventual addition a content change, not a migration/redesign.

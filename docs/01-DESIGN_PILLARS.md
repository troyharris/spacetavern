# 01 — Design Pillars

Status: Draft v0.1 (2026-07-19)

Pillars are the tie-breakers. When two good ideas conflict, the pillar wins. Changing a pillar requires an explicit decision (and usually an ADR), not a drive-by edit.

## P1. The simulation is the truth; the AI is the storyteller

All facts — money, stock, who is in the room, who loves whom — live in the deterministic simulation. The AI narrates what the sim decides and proposes changes only through a constrained, validated effect vocabulary.
_Consequences:_ every AI output is checkable; emergence comes from sim × narration, not from an unaccountable model. (`decisions/ADR-0002-simulation-authority.md`)

## P2. Consequences stick

No save files, no reloads, no undo. The database is the world, continuously. Punching a colonist is forever part of this colony's history.
_Consequences:_ players think before typing; drama has weight; the data layer must be trustworthy (transactions, migrations) because there is no "revert to save." (`decisions/ADR-0003-continuous-persistence.md`)

## P3. Every hour feels alive; every evening tells a story

A tick never returns "nothing happened." Ambient life (arrivals, orders, template flavor) is free and constant; genuine AI-narrated drama is paced — a few beats per evening, so it lands. Quiet is atmosphere, not absence.
_Consequences:_ a curated template pool is real content, not filler; the event scheduler is a pacing tool; AI call count stays low by design.

## P4. Say anything, and the world answers in kind

Free-text input is the player's superpower. The game never responds "invalid command." Impossible or out-of-bounds input is deflected _in fiction_ (the room reacts, the moment passes), and everything else gets honest consequences, good or bad.
_Consequences:_ the player-action pipeline (`08-PLAYER_ACTIONS.md`) is a first-class system with its own spec, tone policy, and tests.

## P5. Small numbers, legible economy

The economy is a handful of tunable scalar levers a player can reason about: wages fund pockets, pockets buy drinks, prices shape demand, stock costs money, bankruptcy ends the game. Depth comes from events pushing those levers, not from opaque formulas.
_Consequences:_ resist adding economic mechanisms that can't be explained in one sentence; tuning values live in data, not code.

## P6. Built to be maintained by one human and their AI agents

Clarity beats cleverness. One language end-to-end, pure-function sim core, explicit schemas at every boundary, boring dependencies, decisions written down in ADRs.
_Consequences:_ if a design requires machinery a solo dev can't hold in their head, simplify the design. (`decisions/ADR-0001-technology-stack.md`)

## Tone pillar: 1980s working-class sci-fi, written like good television

Mature themes — death, grief, romance, violence — handled with restraint: no explicit sexual content, no gratuitous gore. The register is _Alien_'s Nostromo mess hall, not grimdark shock. This tone constraint is enforced in every AI prompt and in the deflection policy.

## Anti-pillars (things we deliberately reject)

- **"Let the model decide."** No AI call may mutate state outside the effect vocabulary.
- **Content firehose.** More events per hour is not better; pacing is the product.
- **Simulation maximalism.** Off-screen colonists get coarse simulation. Depth where the player is looking, sketches where they aren't.
- **Config sprawl.** Player-facing options stay minimal at MVP; tuning knobs are developer data files.

## Unresolved

- None. Pillars are considered stable; propose changes via ADR.

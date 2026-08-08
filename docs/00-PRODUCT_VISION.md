# 00 — Product Vision

Status: Draft v0.1 (2026-07-19)

## One-sentence pitch

You run the only tavern on a remote research colony: a text-based, turn-based sandbox where a deterministic simulation of the colonists' lives collides with AI-written drama, and every night behind the bar writes a story no other playthrough will repeat.

## The fantasy

The player is not a hero. They are the bartender — the person everyone talks to, the room where the colony's grief, romance, gossip, and grudges play out. The tone is 1980s working-class sci-fi (the _Alien_/_Outland_ register): flickering CRT terminals, cramped corridors, company scrip, people far from home doing hard jobs. The tavern is the warm room in a cold place.

## What makes it distinct

1. **Emergent, personal stories.** Twenty-five simulated colonists with money, jobs, moods, relationships, and memories. The drama isn't scripted; it grows out of the simulation and is _narrated_ by AI, so no two games are alike.
2. **Free-text agency.** When something happens at the bar, the player types what they do — anything. Punch the drunk. Comp the widow's drinks. Flirt with the geologist. The game rolls with it, and the consequences persist.
3. **Consequences stick.** There is no save/load. The game state lives continuously in a database; quitting just pauses the world. What you did last Tuesday is still true.
4. **A real (small) business.** Prices, stock, wages, and colony fortunes form a legible economy. Run the tavern into the ground and the game ends.

## What this game is not

- Not a graphics showcase. It is text-first, terminal-aesthetic, with pixel-art backdrops later.
- Not an AI chatbot in a costume. The deterministic simulation is authoritative; the AI narrates and proposes, it does not rule (see `decisions/ADR-0002-simulation-authority.md`).
- Not a quest-driven RPG. There is no main plot, no win state — only the ongoing life of the colony and the fail state of bankruptcy (colony catastrophe post-MVP).

## Audience

Players who enjoy Dwarf Fortress / RimWorld-style emergent storytelling but want it intimate and conversational rather than top-down; interactive-fiction fans; people who like management games with light numbers and heavy character.

## Scope tiers

These four tiers are used throughout the planning docs. Anything not explicitly in a tier is deferred.

### Tier 1 — First playable vertical slice

One evening, ~5 colonists, full tick loop: arrivals, drink purchases, one AI-narrated colonist↔player interaction resolved from free-text input, end-of-day summary, continuous persistence across quit/reopen. No economy dynamics, no death, no colonist↔colonist drama. Exit criterion: **an evening of play is genuinely fun and the AI contract holds up.**

### Tier 2 — Minimum viable release (MVP)

- Full roster of 25 colonists + player character
- Working economy: colony wage index, supply costs, player-set prices, demand response, stock, profit
- Bankruptcy as the game-over condition
- Event system: global colony events, tavern decisions, colonist↔player interactions, basic colonist↔colonist interactions
- Memory hierarchy: per-colonist diary, hot facts, daily summaries
- Multiple concurrent games; continuous persistence
- Model-agnostic AI via OpenAI-compatible endpoint, per-task model config, graceful AI-failure handling
- Text-only 1980s-terminal UI

### Tier 3 — Long-term vision

Everything in the raw idea running deep: romance arcs up to marriage, deaths and departures with generated replacement colonists, colony-destroying catastrophes, rich colony-economy storylines, pixel-art backdrops, dynamic AI-generated portraits, seasons/shipments/long-arc colony narratives.

### Tier 4 — Possible future features (unscheduled)

- Generative portrait pipeline (deferred in `decisions/ADR-0006-portraits-deferred.md`)
- Player-configurable tone setting (grim ↔ light)
- Hostable multi-user deployment
- Mod support / user-supplied event packs and artwork
- Audio (ambient hum, jukebox)
- Fast-forward / variable time granularity

## Success criteria for the project

- A solo developer working with AI coding agents can maintain and extend the codebase confidently (clarity over cleverness).
- A session costs a defensible amount in API spend under the quality-first posture (see `decisions/ADR-0005-model-tiering.md`).
- Players finish an evening wanting to open the tavern one more night.

## Assumptions

- Single-player, local-first, English-only at MVP.
- Sessions are ~20–45 minutes of real time per in-game day. (Unresolved: exact evening length — see `OPEN_QUESTIONS.md`.)

## Unresolved

- Name of the game ("Space Tavern" is a working title).
- Whether the MVP ships with one fixed colony setting or seeds cosmetic variation (colony name, planet flavor).

# ADR-0002 — Simulation Authority and the Constrained Effect Vocabulary

Status: Accepted · 2026-07-19

## Context

The game's signature promise — "type anything, the world responds" — collides with its reliability promise — "the deterministic simulation is authoritative." Something must translate free text and AI-narrated drama into state changes. If the AI can write arbitrary state, the sim is a rubber stamp: untestable, save-corrupting, exploit-prone. If the AI can change nothing, the fiction is wallpaper. This is the single most consequential architectural decision in the project; every contract, prompt, test, and event rides on it.

## Decision

**The simulation is authoritative; the AI proposes changes only through a closed, versioned effect vocabulary.**

1. All world state lives in the sim and moves only through the sim's reducer.
2. AI responses carry narrative plus a list of **effects** drawn from a fixed vocabulary (`09-AI_CONTRACTS.md`), each with typed payloads, bounded magnitudes, and sim-aware validation.
3. The validation ladder (parse → schema → rules → clamp/reject → apply atomically) is the only path from model output to state.
4. Capabilities absent from the vocabulary (killing colonists, absolute score writes, touching prices, ending the game) are _structurally impossible_, not merely prompt-forbidden.
5. The vocabulary is versioned; schemas, prompts, validators, and fixtures advance together.
6. The sim also _decides_ — via deterministic scheduling — when AI is consulted at all ("sim decides, AI narrates")

## Alternatives considered

- **Broad validated JSON (AI edits most fields, validation rejects illegal writes)** — flexible, but the reject-list grows forever, validation bugs become exploits, and testing must prove a negative. Rejected.
- **AI-as-director (model examines state each tick and decides what happens)** — maximal emergence; but every tick costs money and latency, weakens deterministic authority, and makes failures impossible to reproduce cleanly. Rejected.
- **Tiered authority (routine constrained + special high-tier contracts)** — this is where we'll _end up_ post-MVP (death/departure contracts), but as an extension of the constrained vocabulary, not a parallel loophole. Adopted as future extension pattern, not as a v1 relaxation.

## Consequences

- The punch, the pass, the grand gesture — all compose from small bounded effects; nobody writes per-verb features (`08` worked examples).
- Cost scales with drama, not with time: quiet hours are free.
- The ceiling on AI spontaneity is real: the model cannot invent a mechanic. New expressiveness requires deliberately extending the vocabulary (a feature, not a bug — each extension is reviewed, clamped, tested).
- Every effect application is journaled and attributable: "why did this happen" always has an answer.

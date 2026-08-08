# ADR-0003 — Continuous Persistence (No Save/Load)

Status: Accepted · 2026-07-19

## Context

The raw concept asked for "persistent save games supporting multiple games." During planning, the owner sharpened this into something stronger: there should be no saving or restoring at all — the game simply _is_ its database, quitting is always safe, and reopening picks up exactly where things stood. Motivations: consequences must stick (no save-scumming in a game about irreversible social consequences), and a solo dev shouldn't build a save-file subsystem when a database already is one.

## Decision

**The SQLite database is the world, continuously; there is no save/load UI or save-file concept.**

1. Every applied state change commits before the UI renders it; one tick = one transaction (`10-DATA_MODEL.md`).
2. Quitting at any moment — including mid-pending-decision — is safe; reopening resumes identically (pending beats persist with their briefs).
3. Multiple games are multiple `game_id` partitions in one DB file; "New game" and "Continue" are the only entry points. Finished games remain browsable, never replayable.
4. Nothing game-critical exists outside the database; config/content/binary are the only external files, and losing them loses no world state.
5. No in-app export/import/duplicate at MVP (file-copy cheating by a determined player against themselves is outside the contract).

## Alternatives considered

- **Conventional save slots (+ autosave)** — familiar, but invites save-scumming that directly undermines pillar P2, and adds a serialization subsystem, slot UI, and corrupted-save support burden. Rejected.
- **Pure event sourcing (state = replay of the journal)** — maximal auditability, but replay + schema evolution over infinite games is permanent complexity for a solo dev; snapshot performance work eventually mandatory. Rejected; we keep the journal _alongside_ authoritative snapshots, getting most of the audit value cheap.
- **Snapshot-only (no journal)** — simplest, but loses the history that feeds diaries and daily summaries, and loses the audit trail for debugging AI behavior. Rejected.

## Consequences

- Consequences stick: the design pillar is enforced by architecture, not by asking nicely.
- Crash safety comes free with transaction discipline; there is no "corrupted save file" class of bug, only DB integrity (WAL, single writer).
- Schema migrations become non-negotiable and permanent: players' infinite games must survive every update (migration framework + fixture-DB tests, `10`/`13`).
- Debugging without reload: the journal + `ai_log` + RNG positions make any past state reconstructible for developers even though players can't rewind.
- Backup is one file copy; portability is trivial.
- Design pressure is real and accepted: since players can't undo, the game must be _fair_ — warnings before ruin (insolvency grace), deflection instead of gotchas, no instant-death randomness.

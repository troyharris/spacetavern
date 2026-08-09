# 02 — Core Game Loop

Status: Draft v0.1 (2026-07-19)

## Loop at a glance

```
Open the tavern (start of day)
  └─► Player clicks "Advance hour"  ──────────────┐
        1. Sim tick: arrivals, departures,        │  repeat for each
           purchases, mood drift                  │  open hour of the
        2. Scheduler: fire 0–1 narrated beats     │  evening
        3. Player may act: free-text response     │
           to a beat, or unprompted action        │
        4. Render the hour's log ◄────────────────┘
End of day
  └─► Deterministic close (ledger, upkeep, wages, solvency, indices)
  └─► Commit the next closed day and pending summary
  └─► AI daily summary (one call, outside the transaction)
  └─► Manage prices/restock → open, or browse a finished game
```

## The tick (one in-game hour)

Advancing time is always player-initiated (a click). One tick runs, in order:

1. **Deterministic simulation step** (`03-SIMULATION_SPEC.md`): colonists arrive/leave per the attendance model, seated colonists may order drinks (stock ↓, tavern cash ↑, colonist cash ↓), moods drift, timers advance. Zero AI calls.
2. **Beat scheduling** (`07-EVENT_SYSTEM.md`): the scheduler decides whether this hour gets a _narrated beat_ — a global colony event, a tavern decision, a colonist↔player interaction, or a colonist↔colonist moment — subject to the evening's pacing budget (~2–4 narrated beats per evening).
3. **Narration**: if a beat fired, the AI narrates it (`09-AI_CONTRACTS.md`). Beats that expect player input pause and wait for free text; ambient hours are rendered entirely from template pools (no AI call).
4. **Render**: the hour appends to the evening log — timestamped, terminal-style. Per pillar P3, this render is never empty: at minimum it shows comings, goings, orders, and one line of ambient flavor.

### Player actions within a tick

- **Prompted:** a beat addresses the player ("Okafor slams her glass down and looks at you"). The player types anything; resolution follows `08-PLAYER_ACTIONS.md`. The tick does not complete until resolution (or the player explicitly lets the moment pass).
- **Unprompted:** at any time between ticks, the player may type a free action ("I put on some music", "I cut Dmitri off"). Unprompted free text is resolved through the same pipeline. Price and stock controls are pure sim operations outside the tick and are available only between days.

### Latency budget

Ambient ticks resolve locally in <100 ms. Narrated beats show the sim results immediately, then stream/await narration; the UI must stay responsive while the model responds. If the AI call exhausts its bounded retries, the committed beat remains pending with no narration or effects until the player explicitly retries (`09-AI_CONTRACTS.md`, ADR-0007).

## The day

- The tavern is open for 8 ticks, covering 16:00–24:00 colony time.
- **End-of-day sequence:**
  1. `closeDay` runs one pure deterministic transition for Day D: send patrons home and reset intoxication; charge upkeep; close the Day D ledger; pay colonist wages when D is a payday; update insolvency or declare bankruptcy; decay economy shoves and calculate the indices for Day D+1; advance to Day D+1 in `closed` phase and reset its daily tallies. Phase 3 adds the coarse off-screen colonist step without changing the economy ordering.
  2. One transaction saves the snapshot, journal records, immutable Day D ledger, pending daily-summary work, and the next beat schedule only when the game remains active. Bankruptcy therefore commits before any network call.
  3. **Daily summary:** one AI task receives the just-committed Day D journal, including ledger and warning facts. It runs outside the transaction. On exhausted attempts, the exact closed day remains pending behind explicit retry; a failed final summary is also retryable.
- **Between days:** once the summary completes, an active game may replace its complete three-line price/restock plan. Each accepted plan is transactional and survives refresh or restart. `openDay` atomically charges the committed restock quote, receives stock, clears pending quantities, records the spend against the new day, and opens the evening. Without an intervening economy update, the quote cannot change between planning and receipt.
- **Finished games:** no further beat is scheduled. Advance, response, management, and open mutations are rejected, while the journal, final ledger, summary, cast, and authored ending remain readable.

## Session boundaries

There is no save or load. Closing the browser mid-evening is fine: the world is already persisted after every applied change, and reopening resumes mid-tick-sequence exactly where things stood (`decisions/ADR-0003-continuous-persistence.md`). A beat awaiting player input simply awaits it again on return.

## Game start

New game flow: player names themselves → writes a short backstory or asks the AI to draft one → colony and 25 colonists are generated (slice: authored starter cast; MVP: generated at game creation, see `04-COLONIST_MODEL.md`) → day 1 opens.

## Game end

MVP: bankruptcy only. The finished game remains in the games list, browsable (roster, diaries, final summary) but not playable. Post-MVP: colony catastrophe endings.

## Scope tiers

- **Slice:** one evening loop with ~5 colonists, one narrated colonist↔player beat, daily summary, persistence. No economy controls, no bankruptcy.
- **MVP:** full day cycle, economy controls, paydays, bankruptcy, all beat types.
- **Future:** fast-forward/variable granularity, multi-day arcs, catastrophe endings.

## Assumptions

- One narrated beat maximum per tick (keeps pacing and cost predictable).

## Unresolved

- Whether unprompted player free-text is limited per evening (cost/pacing guard) or unlimited.

## Resolved (dated)

- 2026-08-08 — The Phase 1 playtest gate accepted the implemented eight-tick evening
  (16:00–24:00). Phase 2 keeps that day length unless new economy balance evidence requires a
  deliberate revision.
- 2026-08-08 — Phase 2 price changes and restock orders are between-days-only. Bankruptcy is
  decided and committed by the deterministic close before daily-summary AI work, and opening the
  next day atomically receives the saved restock plan at its committed quote.

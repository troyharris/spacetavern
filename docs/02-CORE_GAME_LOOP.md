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
  └─► Deterministic ledger (money in/out, stock)
  └─► AI daily summary (one call)
  └─► Bankruptcy check → game over screen, or next day
```

## The tick (one in-game hour)

Advancing time is always player-initiated (a click). One tick runs, in order:

1. **Deterministic simulation step** (`03-SIMULATION_SPEC.md`): colonists arrive/leave per the attendance model, seated colonists may order drinks (stock ↓, tavern cash ↑, colonist cash ↓), moods drift, timers advance. Zero AI calls.
2. **Beat scheduling** (`07-EVENT_SYSTEM.md`): the scheduler decides whether this hour gets a _narrated beat_ — a global colony event, a tavern decision, a colonist↔player interaction, or a colonist↔colonist moment — subject to the evening's pacing budget (~2–4 narrated beats per evening).
3. **Narration**: if a beat fired, the AI narrates it (`09-AI_CONTRACTS.md`). Beats that expect player input pause and wait for free text; ambient hours are rendered entirely from template pools (no AI call).
4. **Render**: the hour appends to the evening log — timestamped, terminal-style. Per pillar P3, this render is never empty: at minimum it shows comings, goings, orders, and one line of ambient flavor.

### Player actions within a tick

- **Prompted:** a beat addresses the player ("Okafor slams her glass down and looks at you"). The player types anything; resolution follows `08-PLAYER_ACTIONS.md`. The tick does not complete until resolution (or the player explicitly lets the moment pass).
- **Unprompted:** at any time between ticks, the player may type a free action ("I put on some music", "I cut Dmitri off") or adjust prices / order stock via UI controls. Unprompted free text is resolved through the same pipeline; UI controls are pure sim operations.

### Latency budget

Ambient ticks resolve locally in <100 ms. Narrated beats show the sim results immediately, then stream/await narration; the UI must stay responsive while the model responds. If the AI call exhausts its bounded retries, the committed beat remains pending with no narration or effects until the player explicitly retries (`09-AI_CONTRACTS.md`, ADR-0007).

## The day

- The tavern is open a fixed span of evening hours (**assumption: 8 ticks, 16:00–24:00 colony time** — unresolved, see `OPEN_QUESTIONS.md`).
- **End-of-day sequence:**
  1. Deterministic ledger: revenue, cost of goods, upkeep, restock orders placed, colonist wage payments (on paydays), economy indices update (`06-ECONOMY_SPEC.md`).
  2. Off-screen simulation step for the whole colony at day granularity (`03-SIMULATION_SPEC.md`).
  3. **Daily summary**: one AI task turns the day's journal entries into a short in-fiction recap (a page of the tavern-keeper's log). On exhausted attempts, the closed day remains pending and cannot reopen until the player retries successfully.
  4. **Bankruptcy check**: the MVP game-over condition (`06-ECONOMY_SPEC.md`). If tripped, the run ends with a closing narration; the game record is marked finished and remains readable.
- **Between days**: the player sees the summary, can review colonist roster/diaries, adjust prices, order stock, then opens the next day.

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
- Price changes and stock orders are between-days actions at MVP (not mid-evening), keeping the in-evening interface purely conversational. (Flagged unresolved.)

## Unresolved

- Exact open hours per day and ticks per evening.
- Whether unprompted player free-text is limited per evening (cost/pacing guard) or unlimited.
- Whether mid-evening price changes are allowed (see assumption above).

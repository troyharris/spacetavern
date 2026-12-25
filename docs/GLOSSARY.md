# Glossary

Shared vocabulary for all planning docs, code, and prompts. When code and docs disagree with the glossary, the glossary wins until amended.

| Term                               | Meaning                                                                                                                                                   |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Tick**                           | One in-game hour during tavern open hours; the unit of play, advanced by player click.                                                                    |
| **Evening**                        | The tavern's open hours for one day: 8 ticks, 16:00–24:00.                                                                                                |
| **Day**                            | One colony calendar day: an evening plus the end-of-day sequence.                                                                                         |
| **Beat**                           | A narrated dramatic moment within a tick (any class except ambient). At most one per tick.                                                                |
| **Ambient**                        | Zero-AI-cost tick content rendered from the template pool (arrivals, orders, flavor lines).                                                               |
| **Beat brief**                     | The structured packet (class, participants, sim facts, hot context, effect budget) the scheduler hands to the narrator; defines what a beat is about.     |
| **Decision beat**                  | A beat that pauses awaiting player free text.                                                                                                             |
| **Intervention window**            | The one-tick opening after a colonist↔colonist beat stops at the brink, during which the player may step in; advancing closes it automatically (`07`).    |
| **Scheduler**                      | The deterministic component that paces and selects beats from sim-proposed candidates.                                                                    |
| **Pacing budget**                  | The per-evening allowance of narrated beats (assumption: 2–4).                                                                                            |
| **Spotlight rotation**             | Down-weighting recently featured colonists in beat casting.                                                                                               |
| **Effect**                         | A single validated state-change proposal from the AI, drawn from the versioned effect vocabulary (`09`).                                                  |
| **Effect vocabulary**              | The closed, versioned set of effect types the AI may propose; the sim's constitutional limit on AI authority.                                             |
| **Stance**                         | The resolution classification of player free text: `played`, `reframed`, or `deflected` (`08`).                                                           |
| **Deflection**                     | Responding to impossible/out-of-bounds input in fiction, with zero mechanical effects.                                                                    |
| **Validation ladder**              | Parse → schema → rules → clamp/reject → apply (`09`).                                                                                                     |
| **Retry workflow**                 | Attempt → one same-model retry → persisted player-triggered retry with no substitute narration (`09`, ADR-0007).                                          |
| **Journal**                        | The append-only, never-deleted record of everything that happens in a game; cold memory and audit trail.                                                  |
| **Diary**                          | A colonist's rolling summarized narrative memory (warm).                                                                                                  |
| **Bio facts**                      | Length-capped, currently-true facts about a colonist (hot); the working characterization in prompts.                                                      |
| **Hot context**                    | The bounded prompt bundle: stat lines + bio facts + top memories + relevant relationship lines.                                                           |
| **Memory**                         | A discrete salient event record with importance 1–5; importance-5 memories never decay.                                                                   |
| **Follow-up**                      | A scheduled future beat candidate created by a resolution; the arc mechanism.                                                                             |
| **Affinity / Romance**             | The two directed relationship dimensions, −100..100 and 0..100.                                                                                           |
| **Kind**                           | The sim-gated relationship label (`friends`, `rivals`, `lovers`, `partners`, `married`, …).                                                               |
| **Scrip**                          | The colony's currency, paid by the company and spent at the tavern. Resolved 2026-07-20 (`OPEN_QUESTIONS.md`); see `06`.                                  |
| **Wage index / Supply cost index** | The two colony-level economy levers (`06`).                                                                                                               |
| **Shove**                          | A bounded, decaying push to an economy index from an event.                                                                                               |
| **Payday**                         | Wage payment day: Days 7, 14, 21, and so on.                                                                                                              |
| **Insolvency**                     | Tavern cash below zero at end-of-day; starts the grace countdown to bankruptcy.                                                                           |
| **Bankruptcy**                     | The MVP game-over: insolvency unresolved past the grace period.                                                                                           |
| **On-screen / Off-screen**         | Hourly-simulated (present in tavern) vs. daily-simulated (rest of colony).                                                                                |
| **Task (AI)**                      | A typed AI interaction (`narrate_beat`, `resolve_player_action`, …) with schema, budget, and configured model.                                            |
| **World bible**                    | The hand-maintained content file describing the colony, company, tone, and setting facts for prompts.                                                     |
| **Authored seed**                  | A hand-written beat-brief template in the content library.                                                                                                |
| **Golden test**                    | A seeded run whose exact journal output is pinned; diffs must be consciously re-blessed.                                                                  |
| **Fixture AI**                     | Test double returning fixture responses for network-free automated tests; never a runtime play mode.                                                      |
| **Walking skeleton**               | Phase 0: the thinnest end-to-end thread through the real architecture.                                                                                    |
| **Company**                        | The corporate operator of the colony (unnamed as yet); pays wages, ships supplies, revokes licenses.                                                      |
| **Colony bulletin**                | The authored, player-facing announcement of a rolled colony event, shown between days and in the log; its economy shoves are fixed by the catalog (`06`). |
| **Relationship step**              | The gated `relationship_step` effect (`become_lovers`, `become_partners`, `separate`) the AI proposes and the sim applies or refuses (`05`, `09`).        |

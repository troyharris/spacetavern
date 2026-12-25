# 08 — Player Free-Text Actions

Status: Draft v0.1 (2026-07-19)

Pillar P4: say anything, and the world answers in kind. This pipeline is the game's signature feature and its biggest robustness risk, so it gets its own spec. The AI contracts it rides on are in `09-AI_CONTRACTS.md`.

## Where free text happens

1. **Decision beats** — a beat pauses and addresses the player; they type their response.
2. **Unprompted actions** — between ticks, the player types something they do ("I put the good bottle on the shelf where Vasquez can see it").
3. **Game setup** — the player writes their backstory (or asks the AI to draft one).

All three flow through the same resolution contract; only the surrounding context differs.

## The resolution pipeline

```
player text
  → context assembly (beat brief or current-room brief, hot context,
    tone rules, effect budget)
  → single AI call: interpret + narrate + propose effects
  → validation (schema → rules → clamps)          [09-AI_CONTRACTS.md]
  → apply atomically + journal
  → render narration
```

One call does interpretation _and_ resolution — a separate "intent parser" step is deliberately avoided (extra cost/latency, and the fiction doesn't need a taxonomy of verbs; it needs consequences). The structured response carries: narration, effects, and classification metadata (see deflection below).

## The honesty principle

If the player's action is _possible in fiction_, it happens — even when unwise. The model is instructed never to soften an action into something else ("you consider punching him") and never to block on wisdom grounds. Consequences do the moral arguing (worked examples below).

## The deflection policy (in-fiction, never a form error)

Some input can't or won't be honored. The response contract includes a `stance` field:

| stance      | Meaning                                                | Example input → response shape                                                                                                                                                                                                                |
| ----------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `played`    | action happens as stated                               | "I punch him" → it lands, with consequences                                                                                                                                                                                                   |
| `reframed`  | honored at the scale the fiction allows                | "I give everyone free drinks forever" → tonight's round is on the house (a `money_delta`/flag), narrated as the grand gesture it was; "forever" is not a thing the ledger does                                                                |
| `deflected` | impossible or out-of-tone; the _moment_ still responds | "I call in an airstrike" → "Nobody's coming to bomb Krieger Station over a spilled drink. A tired laugh runs down the bar, and conversation resumes."; explicit content → the scene fades tastefully / the colonist redirects, per tone rules |

Deflections cost nothing mechanically (no effects) and never break character. Repeated absurdist input just becomes a bartender with a reputation for talking nonsense — the world absorbing it _is_ the response.

## Tone boundaries (enforced here and in every prompt)

Mature-but-tasteful (`01-DESIGN_PILLARS.md`, tone pillar): violence, death, grief, and romance are in-bounds and written with restraint; explicit sexual content and gratuitous gore are out. Player-initiated romance is allowed and slow-burn by mechanics (`05-RELATIONSHIPS_AND_MEMORY.md`). The narrator handles boundary-probing input via `deflected` with an in-fiction fade or redirect — never a content-policy lecture inside the game frame.

## Worked examples (canonical tests — these become fixtures in `13-TEST_STRATEGY.md`)

**The punch.** Colonist spills a drink; player types "I punch him."
→ `stance: played`. Narration: the punch lands, the room goes silent. Effects: victim `relationship_delta` toward player ~−20 (clamp ceiling), witnesses −5..−10, `reputation_delta` −(bounded), `add_memory` (importance 5) for victim and key witnesses, victim `colonist_leaves_tavern`, `schedule_followup` (does he come back? does the company hear?). The sim applies; the arrival model makes the tavern emptier for days. Nobody wrote a "punch" feature — the effect vocabulary composed it.

**The romantic pass.** Player flirts with a colonist mid-conversation.
→ `stance: played`. The brief includes the colonist's romance/affinity scores and traits; the model narrates a reaction consistent with them (per `05`, a rejection may still raise hidden romance). Effects: bounded `relationship_delta` on both dimensions, `add_memory`, optional `schedule_followup`.

**The impossible.** "I flood the colony's reactor."
→ `stance: deflected`. Narration keeps the scene alive; zero effects.

**The grand gesture.** "Drinks are free forever."
→ `stance: reframed` as above.

## Cost & abuse guards

- Unprompted actions cost one AI call each; MVP places a soft cap per evening (**assumption: ~6**, then in-fiction fatigue: "The night's getting on; the bar needs tending") to bound spend. Decision beats are already capped by the pacing budget.
- Input length cap (~500 chars) at the UI, mirrored in validation.

## Scope tiers

- **Slice:** decision-beat responses only (single beat/evening); the four worked examples must pass as fixtures.
- **MVP:** unprompted actions, soft caps, backstory drafting, full deflection policy.
- **Future:** multi-turn conversations within a beat (back-and-forth before resolution), player-configurable tone.

## Assumptions

- One-shot resolution per action (no multi-turn negotiation inside a beat) at MVP.
- ~6 unprompted actions/evening soft cap; 500-char input cap.

## Unresolved

- None (decision-beat timeout resolved 2026-12-25: none; see Resolved).

## Resolved (dated)

- 2026-08-08 — One-shot action resolutions, including deflections, must close the beat and return control to the tick loop. They never ask what the keeper does next or say that someone awaits another response. A Phase 1 playtest exposed the false affordance when a resolution ended with “awaits your response” after the UI had correctly closed input.
- 2026-12-08 — Phase 3 Step 0 accepted the unprompted-action contract (resolves the fatigue
  presentation question):
  - **Route:** `POST /api/games/:id/act { text }` (trimmed, 1..500 chars) → `actResponse {
outcome: 'resolving' | 'declined', game, journal, pendingBeat }`. Allowed only when the game is
    active, phase `evening`, tick < 8, and no beat is live; otherwise 409 with reason
    `beat_pending`, `evening_over`, or `game_finished`.
  - **Cap:** `beginUnpromptedAction(state)` increments `tavern.unpromptedActionsToday` (reset at end
    of day) and reports whether the action was within `UNPROMPTED_ACTIONS_PER_EVENING = 6`.
  - **Within the cap:** one transaction creates a beat (`seed_id = 'unprompted'`, brief class
    `unprompted`, status `resolving`), with participants = present colonists named in the text
    (case-insensitive whole-word match on name, at most 3, possibly none), stores the input, and
    journals `player_acted { beatId, text }`; then the existing `runBeatResolution` runs. The
    authored situation line is "The keeper does something unprompted while the room carries on."
    The brief carries participants' hot context, the room occupants, and the menu with exact
    prices. A failed resolution returns to `awaiting_input` with the text retained.
  - **Withdraw:** on an unprompted beat awaiting input after a failure, "Let it pass" becomes
    **Withdraw**: no AI call, the beat becomes `expired`, `unprompted_action_withdrawn { beatId }` is
    journaled, and the counter is not refunded.
  - **Over the cap:** no beat and no AI call. The game journals `unprompted_action_declined { text,
line }` where `line` comes from an authored `FATIGUE_LINES` pool (≥ 8 lines, `cyclePick`, e.g.
    "The night's getting on; the bar needs tending."). Both new entries are player-facing.
  - **UI:** the input bar is enabled whenever these rules allow typing, placeholder "Say or do
    something…". No counter or meter is shown. Decision-beat prompting is unchanged.
  - Scheduled beats stay at one per evening in Phase 3 (`07`). Unprompted actions never count as
    spotlight features.
- 2026-12-24 — Phase 3 Step 9: unprompted actions implemented per the contract above.
  - `beginUnpromptedAction` (`sim/unprompted.ts`) always advances the counter (a declined or
    withdrawn action is never refunded); `runEndOfDay` resets it. `actUnprompted`
    (`orchestrator/beats.ts`) gates in the order `game_finished`, `evening_over` (closed phase or
    tick 8), `beat_pending`, then commits the counter, beat row, and `player_acted` in one
    transaction and hands the beat to the existing `runBeatResolution` (no second resolution path).
    Over the cap, the same transaction journals `unprompted_action_declined`; the line is
    `cyclePick(FATIGUE_LINES, seed, 'fatigue', day, count − 7)`.
  - Participants come from `matchNamedParticipants` (`narrator/casting.ts`): whole-word,
    case-insensitive, present colonists only, ordered by first mention, at most 3. The brief seed is
    `UNPROMPTED_SEED` (not in `BEAT_SEEDS`, so the scheduler never casts it).
  - Routes: `POST /api/games/:id/act` (the contract's route) and `POST /api/games/:id/withdraw`
    (the contract left Withdraw's route open; 409 unless an unprompted beat awaits input).
    `/pass` on an unprompted beat answers 409 `use_withdraw`. `pendingBeat` gains `unprompted`
    so the Bar can swap "Let it pass" for **Withdraw**. A failed unprompted resolution retries
    through the existing `/respond` with the retained text.
- 2026-12-25 — Phase 4 Step 0 accepted the interaction contracts (`PHASE_4_IMPLEMENTATION_PLAN.md`, Contract 1):
  - **No decision-beat timeout (resolves the open question).** A decision beat waits indefinitely.
    Ticks do not advance while one is pending and wall-clock time never matters (ADR-0003). The keeper
    may always let it pass.
  - **Interventions.** While a colonist↔colonist beat's intervention window is open
    (`window_open`), `POST /api/games/:id/act { text }` is an _intervention_, not an unprompted
    action: one transaction moves the beat to `resolving`, stores the input, and journals
    `player_acted { beatId, text }`; the existing resolution path then runs `resolve_player_action`
    with the window beat's brief. Interventions do not advance `unprompted_actions_today` and are
    never declined by the soft cap, because they answer a scheduled beat the pacing budget already
    bounds. A failed intervention returns to `awaiting_input` with the text kept; Retry goes through
    `/respond` and `/pass` runs the existing let-it-pass resolution.
  - **Backstory drafting** (`draft_player_backstory`, `09`) is the setup-time AI path; the draft only
    fills an editable field and is never a separate resolution.

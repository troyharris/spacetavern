# 04 — Colonist Model

Status: Draft v0.1 (2026-07-19)

A colonist is a row of small numbers plus a growing body of text. The numbers drive the simulation; the text drives the storytelling. Both persist forever (pillar P2).

## Stat block (authoritative, sim-owned)

| Field               | Type            | Notes                                                                                                                                                                        |
| ------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id                  | stable id       | never reused, even after death/departure (post-MVP)                                                                                                                          |
| name, age, pronouns | identity        | generated at game creation                                                                                                                                                   |
| job                 | enum-ish string | e.g. geologist, med-tech, hauler, comms, admin, botanist                                                                                                                     |
| wage_rate           | number          | on each seven-day payday receives `round(wage_rate × 7 × wage_index)` whole scrip from the external company                                                                  |
| cash                | number          | disposable money; drinks come out of this                                                                                                                                    |
| sociability         | 0–100 trait     | baseline pull toward the tavern                                                                                                                                              |
| temperament traits  | small fixed set | e.g. `hot_headed`, `melancholy`, `gregarious`, `private`, `romantic`, `stoic` — 2–3 per colonist, drawn from a curated list; traits bias arrival, drinking, and beat casting |
| mood                | −100..100       | drifts per tick/day; bounded deltas only                                                                                                                                     |
| intoxication        | 0–5             | resets overnight                                                                                                                                                             |
| health_flags        | set             | e.g. `injured_leg(heals_day_34)`, `chronic_cough`; MVP keeps these as flavor + attendance modifiers, not a medical system                                                    |
| status              | enum            | `active` (MVP); `departed`, `deceased` (post-MVP)                                                                                                                            |
| presence            | derived         | in tavern or not, arrival tick, planned stay                                                                                                                                 |

Relationship scores live in their own table (`05-RELATIONSHIPS_AND_MEMORY.md`).

## Text block (AI-authored, sim-validated)

| Field     | Written by                  | Purpose                                                                                                                                               |
| --------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| backstory | generation-time AI call     | 100–150 words, fixed after creation                                                                                                                   |
| bio_facts | effects (`update_bio_fact`) | short bullet facts that are _currently true_ ("estranged from a daughter on Mars", "owes Dmitri money"); the working characterization used in prompts |
| diary     | summarization pipeline      | rolling narrative memory of their time on the colony (`05-RELATIONSHIPS_AND_MEMORY.md`)                                                               |
| memories  | effects (`add_memory`)      | discrete salient events with importance scores                                                                                                        |

The split matters: prompts are assembled from **stat block + bio_facts + hot memories + relevant relationship lines**, never from the full history. Text fields have hard length caps enforced at validation.

## Casting: how colonists get into stories

The scheduler casts beats using deterministic signals: who is present, extreme moods, tense or warm relationship pairs, active flags (grieving, indebted, newly promoted), and recency (spotlight rotation so the same three regulars don't monopolize drama). Traits act as casting hints — `hot_headed` colonists surface for conflict beats, `romantic` ones for courtship beats.

## The player character

The player is **not** a full colonist. They have: name, backstory (written or AI-drafted at game start), tavern cash (= the business), and a reputation score plus per-colonist relationship lines. No mood/health/wage simulation at MVP. (Flagged in `OPEN_QUESTIONS.md` — a player stat block is a possible future feature.)

## Lifecycle

- **Creation:** at new-game time, 25 colonists are generated — stats rolled deterministically from the game seed; names/backstories/bio seeds via a generation-time AI call, validated against schema (uniqueness, length, tone). The **slice uses a hand-authored starter cast of ~5** so slice quality doesn't depend on the generator.
- **Play:** stats move only through the sim reducer; text moves only through validated effects and the summarization pipeline.
- **Death / departure (post-MVP):** rare, high-tier events. The colonist's record freezes (status change, diary closes with a final entry); a replacement colonist is generated and arrives on a supply ship a few days later, with hooks referencing the vacancy. Never in MVP: bankruptcy is the only ending, and no colonist dies before the systems to honor it (funerals, grief modifiers, replacement flow) exist.
- **Portraits:** the model reserves a nullable `portrait_ref` field now; art comes later (`decisions/ADR-0006-portraits-deferred.md`).

## Scope tiers

- **Slice:** hand-authored cast of ~5; stat block + backstory + bio_facts; no health flags, no paydays.
- **MVP:** generated cast of 25, full stat block, memories + diary, health flags as modifiers.
- **Future:** deaths/departures/replacements, deeper health, jobs affecting colony economy output, player stat block.

## Assumptions

- Trait list is curated and fixed (roughly 10–14 traits); the AI may not invent traits.
- Ages/jobs are cosmetic-plus-modifiers at MVP (job affects wage and flavor, not a labor simulation).
- 25 colonists is the fixed roster size at MVP; population change is post-MVP.

## Unresolved

- Final trait list and their exact sim modifiers.
- Job roster and its mapping to shift patterns (interacts with `03`).

## Resolved (dated)

- 2026-08-08 — Phase 2 paydays occur on Days 7, 14, 21, and so on. Each active colonist receives
  `round(wage_rate × 7 × wage_index)` whole scrip; wages are external income and do not reduce
  tavern cash.
- 2026-12-08 — Phase 3 Step 0 (contracts in `PHASE_3_IMPLEMENTATION_PLAN.md`):
  - **Roster (resolves the job-roster question; shifts are none, see `03`).** 25 slots: hauler 5
    (wage 16–19), welder 3 (19–22), driller 3 (18–21), mechanic 3 (19–22), geologist 3 (21–24),
    med-tech 2 (21–24), comms 2 (17–20), admin 2 (16–19), botanist 2 (16–19). Data lives in
    `content/cast-roster.ts`, passed into the pure sim.
  - **Archetypes before AI.** `rollCastArchetypes(rng, roster)` (RNG stream `'cast'`) fixes, per
    colonist and from the game seed, job, age 22–60, pronouns (she/her 0.45, he/him 0.45,
    they/them 0.10), sociability 15–90, 2 traits (p 0.7) or 3 without replacement, no
    (gregarious, private) or (stoic, hot_headed) pair, wage, starting cash 20–80, mood −10..30, and
    an `archetypeHint` from an authored pool of ≥ 30. Archetypes persist before any AI call. The
    AI supplies only name, backstory, and bio facts (`09`).
  - **Backstory length.** The generation validator accepts 80–180 words; the prompt targets the
    100–150 words stated above. Both numbers are intentional (target vs. enforcement).
  - **Status.** `colonists.status` is added with value `active` only. Health flags and
    departure/death remain out of Phase 3.
  - **Legacy games** keep their 5-colonist cast; adding colonists to existing games is post-MVP.
  - **Diary is hidden** from the player (`05`); personnel files expose `bio_facts`, the backstory,
    the status word, mood/relationship words, and no numbers (`12`).
- 2026-12-25 — Phase 4 Step 0 (`PHASE_4_IMPLEMENTATION_PLAN.md`): **romance orientation is narrator-implicit** (resolves the open question). There is no orientation or preference field and no cast-generation change; romance scores, traits (`romantic`), and the narrator's judgment within the tone rules decide who is interested. The personnel file's relationship word grows with the new kinds (`05`, `12`).

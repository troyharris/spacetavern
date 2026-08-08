# 12 — UI and Art Direction

Status: Draft v0.1 (2026-07-19)

Text-only at MVP (`decisions/ADR-0006-portraits-deferred.md`), styled as a 1980s corporate-industrial terminal: the register of the _Nostromo_'s green-on-black consoles and Weyland-Yutani paperwork. The constraint is the aesthetic — done well, text-only reads as intentional, not unfinished.

## Visual language

- **Type first:** a good monospace/bitmap pairing; scanline-subtle background texture; phosphor green/amber accents on near-black. Light theme deferred (the fiction is a dark room).
- **Chrome as fiction:** panels styled as station systems — the evening log is a comms transcript; the ledger is company accounting; the roster is personnel files. Company letterhead flavor on summaries.
- **Motion:** restrained — cursor blink, brief phosphor fade-in on new log lines, optional teletype reveal for narration (skippable, respects reduced-motion).
- **Reserved slots:** layout leaves a portrait slot in personnel files and a backdrop layer behind the main view, so future art (user-supplied pixel art, later generative portraits) drops in without redesign.

## Screen inventory (MVP)

1. **Games list** — continue/new/finished games (finished remain browsable).
2. **New game** — name, backstory (write or AI-draft), colony seed reveal.
3. **The Bar (main screen)** — the whole evening happens here:
   - _Evening log_ (center): timestamped feed — ambient lines, arrivals/orders, narrated beats. Never empty per tick (pillar P3).
   - _Room panel_ (side): who's present now, one-line state glimpses ("Okafor — third drink, quiet tonight").
   - _Input bar_ (bottom): free-text field, always available; contextual prompt when a decision beat is pending ("> OKAFOR IS WAITING —").
   - _Advance control_: the hour key; shows clock (16:00 → 24:00) and beats-remaining subtly via pacing, never as a meter.
   - _Status strip_: date, tavern cash, stock warning glyphs, AI-status chip (retry-needed indicator per `11`).
4. **End of day** — ledger (company-form styling) + AI summary (tavern-keeper's log page) + insolvency warnings.
5. **Between days** — price setting, restock orders, then "open the tavern."
6. **Personnel files** — roster; per colonist: stats the player may see, bio_facts, relationship kind toward player, portrait slot. (What's hidden is a design lever — see `05` unresolved.)
7. **Settings** — endpoint/config status, per-task model display; minimal (anti-pillar: config sprawl).

## Interaction principles

- **One screen, one verb.** The Bar is about _tending_; management lives between days (`02` assumption). No modal pile-ups.
- **The log is the game.** Everything renders into the evening log in consistent voice; UI chrome never narrates.
- **Typing is always safe.** The input bar never errors; anything typed gets an in-fiction response (`08`).
- **Latency honesty:** sim results render instantly; pending narration shows an in-fiction beat ("The room holds its breath…") with the teletype starting when tokens arrive.
- **Failure honesty:** AI errors are shown as system state, never disguised as story prose. The exact beat, response text, or closed day remains available behind a clear retry control.
- **Keyboard-first:** advance on Enter/Space, input focus by default; fully mouse-usable too.

## Accessibility

Reduced-motion mode (no teletype/scanlines), readable-contrast mode (the phosphor aesthetic must have a WCAG-passing variant), scalable text, semantic log markup for screen readers.

## Scope tiers

- **Slice:** Bar screen (log, room panel, input, advance) + minimal end-of-day + games list. Ugly-but-styled: the terminal skin exists from day one because it's cheap and sets tone.
- **MVP:** full inventory above.
- **Future:** pixel-art backdrops (user-supplied art pipeline), portraits, ambient audio, jukebox, CRT shader toggle.

## Assumptions

- Desktop-browser-first; responsive enough for tablets; phones out of scope at MVP.
- English-only UI at MVP.

## Unresolved

- Font selection (licensing for bitmap fonts) and final palette values.
- Teletype-by-default vs. instant-text-by-default (playtest).
- How much colonist state the room panel reveals (interacts with `05` transparency question).

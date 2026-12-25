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
2. **New game** — name, backstory (write or AI-draft), colony seed reveal. In Phase 3 creating a game continues to a **Generating** screen (see Resolved).
3. **The Bar (main screen)** — the whole evening happens here:
   - _Evening log_ (center): timestamped feed — ambient lines, arrivals/orders, narrated beats. Never empty per tick (pillar P3).
   - _Room panel_ (side): who's present now, one-line state glimpses ("Okafor — third drink, quiet tonight").
   - _Input bar_ (bottom): free-text field, always available; contextual prompt when a decision beat is pending ("> OKAFOR IS WAITING —").
   - _Advance control_: the hour key; shows clock (16:00 → 24:00) and beats-remaining subtly via pacing, never as a meter.
   - _Status strip_: date, tavern cash, stock warning glyphs, AI-status chip (retry-needed indicator per `11`).
4. **End of day / between days** — completed AI summary and company-form ledger first, then any
   insolvency warning, then the three-line price/restock plan and "Open Tavern." Each line shows
   current stock, base and quoted unit cost, reference/current price, integer price and quantity
   inputs, and a live line total; the form shows the full quoted order total. "Save Plan" persists
   the complete plan before opening. Controls remain disabled while the summary is pending or a
   save/open request is in flight, and input errors retain the player's edits.
5. **Personnel files** — roster; per colonist: stats the player may see, bio_facts, relationship kind toward player, portrait slot. (What's hidden is a design lever — see `05` unresolved.)
6. **Settings** — endpoint/config status, per-task model display; minimal (anti-pillar: config sprawl). Delivered in Phase 5, not Phase 3.

## Interaction principles

- **One screen, one verb.** The Bar is about _tending_; management lives between days (`02`). No modal pile-ups.
- **The log is the game.** Everything renders into the evening log in consistent voice; UI chrome never narrates.
- **Typing is always safe.** The input bar never errors; anything typed gets an in-fiction response (`08`).
- **Plain language, visibly.** When a decision beat is pending, the input bar says that the keeper may describe speech, action, or both and that no special format is required. Controls use “Respond,” not dialogue-only wording.
- **Latency honesty:** sim results render instantly; pending narration shows an in-fiction beat ("The room holds its breath…") with the teletype starting when tokens arrive.
- **Failure honesty:** AI errors are shown as system state, never disguised as story prose. The exact beat, response text, or closed day remains available behind a clear retry control.
- **Keyboard-first:** advance on Enter/Space, input focus by default; fully mouse-usable too.
- **Accounting stays legible:** the ledger distinguishes cost of goods (informational margin) from
  restock cash spend, derives gross margin and total cash movement, and makes every opening-to-
  closing scrip movement reconcilable. The evening status strip shows stock warnings.
- 2026-12-08 — Finished games show `[FINISHED]` in the games list and open on the between-days screen with the authored ending, final ledger, and summary; the plan form and Open control are not rendered (a failed final summary keeps Retry). Active insolvency renders an INSOLVENCY NOTICE with recovery days remaining above the plan.
- **Finished means browsable:** bankruptcy replaces management/open controls with an authored
  license-revocation ending. The final summary, ledger, log, and cast remain navigable; a failed
  final summary keeps its retry control.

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
- Final palette and font choices (above) are the only open UI items; the room panel and personnel disclosure rules are settled (see Resolved).

## Resolved (dated)

- 2026-08-08 — Phase 2 management is a between-days, single-screen flow: summary/ledger and
  warnings lead into one complete three-line plan, Save Plan, then Open Tavern. It exposes exact
  quotes and accounting distinctions, survives refresh, remains keyboard-first, and becomes
  read-only ending/browsing UI after bankruptcy.
- 2026-12-07 — Stock warnings use text plus a glyph, never color alone: `◆ <drink> low (n)` at
  stock ≤ 5 and `✕ <drink> out` at 0 (`LOW_STOCK_THRESHOLD`, see `06`). The status strip also shows
  tavern cash.
- 2026-12-07 — Between-days screen (Steps 5–6): AI summary, a company-form ledger (cash column
  reconciling opening → closing cash; cost of goods and gross margin in a separate informational
  block that says COGS was already paid as restock), an empty slot reserved for the Step 9
  insolvency warning, then the plan table, Save Plan, Open the Tavern. Open is disabled while the
  plan has unsaved edits. `day_ledger_closed` is **excluded** from the evening log
  (`PLAYER_FACING_JOURNAL_TYPES`) because the ledger panel owns that data; the journal row and its
  template remain for the audit trail and the summary brief. Space/Enter hotkeys ignore focused
  buttons, selects, inputs and the plan form.
- 2026-12-08 — Phase 3 Step 0 accepted the UI contracts (`PHASE_3_IMPLEMENTATION_PLAN.md`):
  - **Personnel files** (new `Personnel.tsx`): a list and a file view per colonist showing name, age,
    pronouns, job, traits, status, a mood word, bio facts, backstory, the colonist's relationship to
    the keeper as kind plus a word, and last-seen day. No cash, mood number, affinity number,
    memories, or diary text appear: **diaries are hidden** (resolves `05`'s transparency question).
    The portrait slot renders the placeholder `NO IMAGE ON FILE`. It opens from the headers of the
    Bar and between-days screens and from room-panel names; Escape returns to the previous screen;
    it is keyboard-first and usable at about 375 px.
  - **Room panel** lists only present colonists (at most 12 seats) plus a line "N others elsewhere on
    the station" (resolves the room-panel disclosure question).
  - **Generating screen** (`Generating.tsx`): after creating a game it polls setup every ~800 ms,
    shows "Registering colonists… batch N of 5", offers Retry on failure, and routes to the Bar when
    the game is active. The games list renders `[GENERATING]` rows.
  - **Bar input** is enabled whenever unprompted actions are allowed (`08`), placeholder "Say or do
    something…", with no counter or meter. An unprompted beat that failed offers **Withdraw** in
    place of "Let it pass".
  - **Log history:** the log opens on the last two days and an "Earlier days" control fetches and
    prepends prior days (`11`).
  - **Settings** remains Phase 5; the screen inventory above is otherwise unchanged.

- 2026-12-24 — Phase 3 Step 6 implemented the Generating screen (`src/ui/Generating.tsx`): a polite
  `role="status"` line, a native `<progress>` bar, a `role="alert"` failure notice with a **Retry
  registration** button (full-width, ≥ 44 px tall below 480 px), and a **Games list** exit. Selecting a
  `[GENERATING]` row in the games list reopens the screen and resumes generation.

- 2026-12-24 — Phase 3 Step 10 implemented the personnel files and bounded log (`src/ui/Personnel.tsx`).
  Roster rows and the per-colonist file are native buttons (tab order: back, then roster/file);
  Escape closes to the previous screen; the file view's "← Roster" returns to the list. It opens from
  the Bar header ("Personnel files"), from the between-days panel ("Review personnel files"), and
  from any room-panel name. The room panel lists only present colonists with a line "N others
  elsewhere on the station". The log shows an **Earlier days** button that fetches one earlier day
  per press and prepends it (kept apart from the polled state so refreshes do not drop it, and
  de-duplicated by journal id). The Bar/Personnel screen is kept in `sessionStorage`, so a refresh
  returns to the same screen; the games list, forms and Generating screen are not persisted.
- 2026-12-25 — Phase 4 Step 0 accepted the UI contracts (`PHASE_4_IMPLEMENTATION_PLAN.md`):
  - **Bar, window state.** While an intervention window is open, the input and Advance are both
    enabled and the input placeholder reads "Step in — or let the hour pass…". There is no meter or
    countdown. Every other Bar behavior is unchanged; a decision beat still disables Advance.
  - **Colony bulletin.** BetweenDays shows a `COLONY BULLETIN` panel above the plan with the headline and
    plain-words effect lines (for example "Supply costs up 20%, easing over 7 days"); the Bar log
    renders the announcement line. The bulletin appears only for the day the event was announced.
  - **NewGame.** A "Draft for me" control with an optional "A few words to start from" input fills the
    editable backstory field. Controls are disabled while a draft is in flight. On failure the screen
    shows "The draft didn't come through. Nothing was written." with Retry and no substitute text;
    creating the game sends the field's text as today.
  - **Personnel.** The relationship word follows the new kinds: lovers "your lover", partners "your
    partner", estranged "estranged from you".

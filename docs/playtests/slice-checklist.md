# Slice Playtest Checklist ("one good evening")

Status: Draft v0.1 (2026-07-20)

The Tier 1 slice exit criterion (`00-PRODUCT_VISION.md`, `14-MVP_SCOPE.md`) is explicitly a
playtest verdict, not a test suite (`13-TEST_STRATEGY.md` layer 5). This is the one-page
checklist for that verdict. Run it with a stranger, not the person who built it, if at all
possible — a solo dev's own read of their own tavern is the least reliable signal available.

## Before the session

- Fresh game (new player, no prior history) and a config pointed at a real, qualified model.
- Don't explain the rules beyond what the UI itself says. If the player is confused by
  something the screen should have made obvious, that confusion _is_ a finding.
- Sit where you can see the screen but say as little as possible. Write down what you observe,
  not what you'd have wanted them to do.

## The one page

**1. Did they want another evening?**
The slice's actual exit bar (`00`). Ask directly at the end: "would you play again?" A polite
"sure" is not the same as reaching for the mouse. Note which.

**2. Did pacing drag?**
Where did the player's attention visibly wander — before the beat fired, during it, waiting on
narration, between days? Note the tick number if it's precise enough to place.

**3. Did the beat land?**
The one narrated colonist<->player decision this evening: did the player understand what was
being asked of them? Did their free-text response get honored the way they expected (`08` — the
honesty principle)? Note the exact input they typed and the stance the response landed on.

**4. Did consequences feel fair?**
After the beat resolved, did the player feel the outcome followed from what they did — even if
it went badly for them? "That's fair, I asked for it" is a pass. "Wait, why did that happen?" is
a fail, regardless of whether the effect was mechanically correct.

**5. Did deflections break immersion?**
If the player typed something impossible or off-tone (intentionally or not), did the in-fiction
non-answer (`08` deflection policy) read as the world responding, or as an error message in a
costume? Note the exact input and the narration that came back.

**6. Did the room feel alive?**
Independent of the one beat — did ambient ticks (arrivals, orders, flavor lines) read as a
place with people in it, or as a log of numbers? Pillar P3's whole bet is on this one.

**7. Did the terminal skin help or hurt?**
Legibility, pacing of the log, whether the phosphor/scanline treatment read as intentional
style or as a rendering bug. Note if reduced-motion or high-contrast modes were ever needed.

**8. Anything that broke, confused, or annoyed them, unprompted.**
Catch-all. Verbatim quotes are more useful than paraphrases here.

## After the session

- File anything actionable into `OPEN_QUESTIONS.md` (design/tuning items) or as a bug, not just
  into this doc — this checklist records the _finding_, not the fix.
- If the finding is about pacing/tone/casting specifically, it may be tuning data
  (`03`/`04`/`07`'s "Tuning" open-questions category) rather than a design decision — don't
  over-index on one session's numbers, but do write down what was observed.
- A verdict of "not fun yet" here is a valid, expected outcome of a first slice playtest — it's
  the decision gate documented in `15-IMPLEMENTATION_ROADMAP.md` ("playtest verdict here can
  send us back to redesign pacing/loop before any breadth is built"). Report it plainly.

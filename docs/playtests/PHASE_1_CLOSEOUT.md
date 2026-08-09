# Phase 1 Closeout — Vertical Slice

Date: 2026-08-08
Verdict: **Pass — Phase 1 is complete**

This record closes the human decision gate in `15-IMPLEMENTATION_ROADMAP.md` and the Tier 1 exit
criterion in `14-MVP_SCOPE.md`. The product owner accepted Playtest 2 as evidence that the evening
is enjoyable enough to continue into the business/economy phase.

## Exit evidence

| Gate                                           | Result                | Evidence                                                                                                                                                                                                 |
| ---------------------------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A stranger plays one evening and wants another | Pass                  | The tester ended with “I’m excited to see where it goes from here” and reported no other concerns.                                                                                                       |
| Ambient room life supports the evening         | Pass                  | Playtest 2 explicitly noted better variance in stock text.                                                                                                                                               |
| One-shot decision beat reads as complete       | Pass                  | The tester explicitly noted that the event ended without an expectation of continuation.                                                                                                                 |
| Free-text affordance is legible                | Pass                  | The tester approved the revised text-box wording.                                                                                                                                                        |
| AI narration stays grounded in sim truth       | Pass after correction | The playtest exposed an invented seven-scrip line while the authoritative price was four. Beat briefs now include every current menu item and exact price; the prompt snapshot pins the four-scrip fact. |
| Four canonical action fixtures                 | Pass                  | Covered by the network-free fixture suite.                                                                                                                                                               |
| Quit/reopen and failure recovery               | Pass                  | Crash/reopen, pending-beat, required-AI retry, and pending-summary tests pass.                                                                                                                           |
| Network-free project checks                    | Pass                  | On 2026-08-08, `npm run ci` passed 22 test files / 424 tests, lint, typecheck, snapshots, and production build.                                                                                          |

## Final finding dispositions

- Stock arrival/departure/order wording was expanded and made deterministically non-repeating
  over a short evening.
- Player-input help now explicitly allows speech, action, or both and uses the neutral verb
  “Respond.”
- One-shot resolutions are prompted and validated to close the moment rather than advertising a
  second response turn the UI cannot accept.
- Menu prices are copied from authoritative sim state into every new beat brief. Narration does
  not determine price, stock, or revenue.
- The free-replacement scenario discovered during playtesting is recorded as a Phase 2 economy
  acceptance case in `06-ECONOMY_SPEC.md`: one extra stock unit, no invented second sale.

## Explicitly not run at closeout

No live-model eval was rerun after the final menu-price prompt grounding change. Live evals incur
external cost and are not a Phase 1 CI gate. The prompt fact is covered by a reviewed snapshot and
fixture assertion; a targeted live check can be included in Phase 2 model/prompt qualification.

## Boundary decision

The playtest did not ask for more cast breadth before business stakes. The roadmap remains in its
documented order: Phase 2 economy and bankruptcy next, then Phase 3 cast and memory breadth.

# Phase 2 Implementation Plan — The Business

Status: Accepted 2026-08-08; Complete 2026-12-08 (Steps 0–12)
Prepared: 2026-08-08
Entry point: `PHASE_2_PLANNING_HANDOFF.md`

This plan divides Phase 2 into session-sized, testable boundaries. Each numbered step is intended
to be completed in a fresh chat after the preceding step is accepted and green. A step is complete
only when its code, schemas, migrations, tests, fixtures, and owning docs agree.

The decisions below were accepted in Step 0 on 2026-08-08 and are published in the owning numbered
specifications. Runtime implementation begins with Step 1; later steps remain gated on the preceding
step being accepted and green.

## Phase boundary and non-goals

Phase 2 delivers the three-drink economy, finite stock and restocking, pricing, a daily ledger,
upkeep, paydays, wage and supply indices, bounded economy shoves, insolvency, bankruptcy, finished
game browsing, the between-days UI, and the layer-3 balance harness.

It does not add cast generation, off-screen cast simulation beyond payday cash, diaries, unprompted
free text, the Phase 4 event scheduler, global-event content, colonist-to-colonist beats, settings,
portraits, mortality, marriage, catastrophe, or release packaging. Phase 2 implements a narrow pure
economy-shove seam for tests; it does not expose a player/server shove endpoint and does not add
`push_economy_index` to playable AI tasks before Phase 4.

## Accepted contracts

### Player flow and deterministic ordering

Price changes and restock orders are between-days-only. The complete day transition is:

1. During Day D, purchases use the prices, finite stock, wage index, and supply-cost index committed
   before the tavern opened. Purchases move colonist cash to tavern cash and accumulate sales and
   cost-of-goods tallies.
2. `closeDay` runs the pure end-of-day reducer for Day D: send patrons home and reset intoxication;
   charge upkeep; close the Day D ledger; pay colonist wages when D is a payday; update insolvency or
   bankruptcy; decay shoves and compute indices for Day D+1; then advance to Day D+1 in `closed`
   phase and reset daily tallies.
3. One transaction saves the snapshot, journal records, immutable Day D ledger, pending daily-summary
   work, and the next beat schedule only if the game remains active. The daily-summary AI call runs
   afterward and outside the transaction. It receives the just-committed Day D journal, including
   ledger and warning facts.
4. While Day D+1 is closed and its summary is complete, the player may replace the full price/restock
   plan. Each accepted plan is one transaction and survives refresh or restart.
5. `openDay` atomically receives the pending order: charge its quoted cost, add its quantities to
   stock, clear the pending quantities, add the spend to Day D+1's running ledger, and open the
   evening. With no intervening economy update, the committed quote cannot change between planning
   and receipt.
6. A finished game never schedules another beat and rejects advance, response, management, and open
   mutations. Its journal, final ledger, summary, cast, and ending remain readable. A failed final
   daily summary remains explicitly retryable.

The bankruptcy check deliberately occurs in the deterministic close transaction before the summary
AI call. This keeps the ending crash-safe and prevents network availability from deciding whether a
run is over. Step 0 updates the ordering in `02`, `03`, and `10` to match.

### Economy state and accounting

The sim/store snapshot gains these authoritative fields:

- Game: `status: active | finished`, `finishedReason: bankruptcy | null`, and
  `finishedDay: number | null`. `phase` remains `evening | closed`; a bankrupt game is `closed`.
- Tavern: existing `cash`, `reputation`, `revenueToday`, and `drinksToday`, plus `openingCash`,
  `costOfGoodsToday`, `restockSpendToday`, `otherIncomeToday`, `otherExpenseToday`, `upkeep`, and
  `insolvencySinceDay`.
- Menu item: existing `key`, `name`, and `price`, plus `displayOrder`, `unitCost`,
  `referencePrice`, finite integer `stock`, and integer `pendingRestock`.
- Economy: `wageIndex`, `supplyCostIndex`, and `activeShoves`.
- Economy shove: `{ id, index: wage | supply_cost, amount, startDay, decayDays }`.

`daily_ledgers` is an immutable per-game/per-day read model with:

`game_id, day, opening_cash, sales_revenue, drinks_sold, cost_of_goods, restock_spend, upkeep,
other_income, other_expense, closing_cash, wage_index, supply_cost_index, payday_total`.

Cost of goods is the replacement cost of every unit consumed, including a free replacement. It is
an informational margin line, not a second cash charge: stock was paid for when it arrived. The cash
identity is:

`closing_cash = opening_cash + sales_revenue + other_income - restock_spend - upkeep - other_expense`

The ledger also shows `gross_margin = sales_revenue - cost_of_goods` as a derived value. Wages are an
external company inflow to colonists and are reported as `payday_total`; they never reduce tavern
cash. Effective per-unit supply cost and wage payments are whole scrip:

- `effectiveUnitCost = max(1, round(unitCost * supplyCostIndex))`
- `paydayAmount = round(wageRate * PAYDAY_INTERVAL_DAYS * wageIndex)`

### Initial tuning data

All values live in `src/content/tuning.ts` for authored/new-game values or `src/sim/tuning.ts` for
pure formula data; no formula literals are left inline.

| Constant                          |                                   Initial value |
| --------------------------------- | ----------------------------------------------: |
| Starting tavern cash / reputation |                                         200 / 0 |
| Daily upkeep                      |                                        18 scrip |
| Payday interval                   |                     7 days; Days 7, 14, 21, ... |
| Wage/supply starting index        |                                       1.0 / 1.0 |
| Wage index bounds                 |                                         0.5–1.5 |
| Supply-cost index bounds          |                                         0.5–2.0 |
| Maximum shove magnitude           |                                             0.3 |
| Shove duration bounds             |                                       1–30 days |
| Insolvency grace                  | 3 full recovery days after the triggering close |
| Price bounds                      |                                      1–99 scrip |
| Pending restock bound             |                        0–99 units per menu line |
| Stock-out reputation penalty      |              −1 per attempted unavailable order |

| Menu line                           | Order | Unit cost | Reference/start price | Starting stock |
| ----------------------------------- | ----: | --------: | --------------------: | -------------: |
| Cheap swill (`swill`)               |     0 |         2 |                     4 |             24 |
| Standard lager (`lager`)            |     1 |         3 |                     6 |             16 |
| Imported spirit (`imported_spirit`) |     2 |         6 |                    10 |              8 |

Migration compatibility is explicit: an existing Phase 1 `swill` row keeps its committed price,
receives unit cost 2/reference price 4/order 0, and `stock = null` becomes 24 units remaining at the
instant of migration. The migration adds lager and imported spirit at the values above. This grants
a predictable finite opening inventory without trying to reconstruct historical infinite pours.
Existing tavern cash, colonist cash, journal rows, relationships, pending AI work, RNG positions,
and current day/tick/phase remain unchanged. For a mid-evening game,
`openingCash = cash - revenueToday`; otherwise it is current cash.

### Demand, choice, arrivals, and stock-outs

For each present colonist, choose one affordable posted item by deterministic weighted draw, then
roll whether they attempt to order it. Out-of-stock items remain in the choice set so shortages are
observable rather than silently rerouted. Items costing more than current cash have weight zero.

Base item weights by display order are cheap/standard/premium = `3/2/1`. Job modifiers are:
hauler or welder `+2 cheap`; admin or med-tech `+2 premium`; botanist `+2 standard`. Item choice is
therefore visibly driven by job and cash without adding a new preference stat.

For the selected item:

```text
trait_term = +0.08 gregarious, +0.03 generous, +0.04 hot_headed,
             +0.05 melancholy when mood < 0, -0.07 private, -0.03 stoic
base_thirst = clamp(0.34 + mood / 500 + intoxication * 0.04 + trait_term, 0.08, 0.75)
price_response = clamp(1.8 - 0.8 * (price / reference_price), 0.02, 1.40)
affordability = cash < price ? 0 : clamp(cash / (4 * price), 0.25, 1.00)
P(order) = clamp(base_thirst * price_response * affordability, 0, 0.90)
```

On a successful roll with stock available: decrement stock, transfer the exact price, increment
sales/drinks, add effective unit cost to cost of goods, and emit `drink_ordered`. With no stock:
move no cash, do not increase intoxication, reduce reputation by one, and emit `stock_out`.

Arrival probability keeps the existing sociability/mood base and adds one legible menu-price path:

```text
menu_ratio = mean(price / reference_price for all three posted items)
price_visit = clamp(1.6 - 0.6 * menu_ratio, 0.20, 1.30)
reputation_visit = clamp(1 + reputation / 200, 0.50, 1.50)
cash_visit = any posted item is affordable ? 1.00 : 0.35
P(arrive) = clamp(existing_sociability_mood_base * price_visit
                  * reputation_visit * cash_visit, 0.02, 0.95)
```

Reputation affects arrivals only, not purchase probability. This preserves one visible path and
resolves the `06` question without double-counting reputation.

### Indices and the narrow shove seam

An active shove contributes linearly:

`contribution(day) = amount * clamp(1 - (day - startDay) / decayDays, 0, 1)`.

The effective index is `clamp(1 + sum(contributions), index bounds)`, rounded to three decimal
places. Expired shoves are removed at end of day. Phase 2 exposes `applyEconomyShove` as a pure sim
operation used by reducer tests and the headless harness. It has no HTTP route, UI, beat seed, or
playable AI permission. `effects/v1` is not bumped merely to expose Phase 4's global-event authority.

### Insolvency and bankruptcy

If closing cash is negative and no insolvency exists, closing Day D sets
`insolvencySinceDay = D` and warns that three full recovery days remain. Continued negative closes
on D+1 and D+2 warn that two and one remain. Continued negative cash on D+3 sets the game to
`finished`, records bankruptcy on Day D+3, and renders an authored in-fiction license-revocation
ending. Nonnegative closing cash before that check clears insolvency and records recovery.

No AI effect can start/clear insolvency, finish a game, set prices, or place a restock order.

### Journal and API contracts

Old journal payloads remain readable. `drink_ordered` retains its existing fields and adds optional
`itemName` and `unitCost` fields for old-row tolerance. New typed payloads are:

- `stock_out { colonistId, name, item, itemName }`
- `menu_prices_set { day, changes: [{ itemKey, from, to }] }`
- `restock_order_set { day, lines: [{ itemKey, quantity, unitCost, total }] }`
- `restock_arrived { day, lines: [{ itemKey, quantity, unitCost, total }], total }`
- `inventory_adjusted { itemKey, requested, applied, unitCost, costOfGoods, source: effect }`
- `upkeep_paid { day, amount }`
- `wages_paid { day, wageIndex, payments: [{ colonistId, amount }], total }`
- `economy_shove_applied { id, index, amount, startDay, decayDays }`
- `economy_indices_updated { day, wageIndex, supplyCostIndex, expiredShoveIds }`
- `day_ledger_closed` carrying every persisted ledger field
- `insolvency_started { day, cash, recoveryDays }`
- `insolvency_warning { day, cash, recoveryDays }`
- `solvency_restored { day, cash }`
- `bankruptcy_declared { day, cash, insolvencySinceDay }`

The shared API adds:

- `game.status`, `game.finishedReason`, and `game.finishedDay`; game-list rows add `status`.
- `menu[]` with key/name/order/unit cost/reference price/price/stock/pending restock and current
  restock unit-cost quote.
- `economy` with both indices and `nextPaydayDay`.
- latest `ledger` with raw fields plus derived gross margin and cash movement.
- `insolvency` with since-day and recovery-days remaining, or null.
- `ending` with reason/day/player-facing authored text, or null.
- `PUT /api/games/:id/management` with the complete three-line
  `{ items: [{ itemKey, price, restockQuantity }] }` plan. It replaces the prior closed-day plan,
  is idempotent when unchanged, rejects missing/duplicate/unknown lines, and is valid only for an
  active closed game whose summary is complete.

All existing and new request/response bodies are parsed by the canonical zod schemas on both server
and UI boundaries.

### Migration sequence

Migrations are forward-only, registered explicitly, and tested from checked-in fixtures:

1. **007 `economy-foundation`** — add the tavern/menu economy columns and create `economy`. Defaults
   preserve Phase 1 behavior: existing stock remains nullable, upkeep remains zero, and no new menu
   rows are inserted yet. Store types and state mapping learn the fields.
2. **008 `daily-ledgers`** — create the immutable `daily_ledgers` table and indexes.
3. **009 `finite-menu`** — activate Phase 2 for old worlds: finite swill backfill, add lager/spirit,
   initialize upkeep/opening cash/economy state. This migration lands in the same step as finite-stock
   sim behavior, so no released revision exposes finite rows to the old `menu[0]` purchase code.
4. **010 `game-endings`** — add nullable `finished_reason` and `finished_day` to `games`; retain the
   existing `status` column.

At the end of Phase 2, add a checked-in schema-6 Phase 1 database with both a mid-evening game and a
closed/pending-summary game to the migration corpus. Continue upgrading the Phase 0 fixture too.

### Automated balance gates

The headless harness uses fixture/no AI and at least 250 fixed seeds per survival strategy:

- **Price response:** identical states at 0.75×, 1.0×, and 1.5× reference prices produce strictly
  descending aggregate arrivals and orders; adjacent bands differ by at least 15% over the fixed
  sample.
- **Deliberate failure:** prices at 2.5× reference, no restocking, and no corrective action bankrupt
  100/100 fixed seeds between Days 8 and 24. Every ending has insolvency warnings on earlier days.
- **Competent survival:** reference prices and restocking each line back to starting stock survive
  84 days for 250/250 seeds; fifth-percentile closing cash is at least 50 scrip and stock is never
  negative.
- **Adverse shove survival:** the competent policy receives simultaneous wage −0.30 for 14 days and
  supply-cost +0.30 for 10 days starting on Day 15, and another pair starting Day 50. It survives
  84 days for 250/250 seeds; at least 95% of seeds finish nonnegative and every temporary insolvency
  clears no later than 14 days after the final shove expires.
- **Generous viability:** prices at 0.80× reference with target-stock restocking survive 56 days for
  at least 245/250 seeds. This protects a friendly pricing style without promising it is optimal.

These are initial acceptance ranges, not permission to weaken a failing test. Step 11 tunes the data
and explains any proposed range change in `06` and `13` before changing the assertion.

## Session plan

### Step 0 — Accept and publish the Phase 2 contract

**Status: Complete — 2026-08-08.** The accepted decisions are published in the owning numbered
specifications; no architecture ADR required amendment.

**Read:** this plan, the handoff, `01`, `02`, `03`, `04`, `06`, `09`, `10`, `12`, `13`, `14`,
`15`, `OPEN_QUESTIONS.md`, ADR-0002, and ADR-0003.

**Change:** review every proposed contract above. Once accepted, move the resolved Phase 2 questions
out of `OPEN_QUESTIONS.md`; update the owning specs with dated decisions, formulas, constants,
ordering, compatibility rule, and balance gates; mark Phase 2 as planned/in progress in `15`; and
change this plan's status to Accepted. Write a new ADR only if review changes authority,
persistence, or another accepted architecture decision. Do not change runtime code.

**Verify:** cross-document terminology and ordering agree; `npx prettier --check` passes for changed
docs; `git diff --check` is clean.

**Demo/done gate:** a reviewer can answer all handoff decision questions from numbered specs and
this accepted plan without inferring behavior. No Phase 2 checkbox remains open.

### Step 1 — Add migration 007 and map the economy foundation

**Status: Complete — 2026-08-08.**

**Owns:** `src/store/migrations/007-economy-foundation.ts`, migration registry,
`src/store/gameRepo.ts`, `src/sim/types.ts`, `src/orchestrator/stateMapping.ts`, store tests, and
`10-DATA_MODEL.md` if implementation detail changes.

**Change:** add the additive foundation columns and `economy` table with Phase 1-preserving defaults;
extend store rows/snapshots and sim mappings; create/load/save new fields without yet changing tick,
end-of-day, new-game menu, or UI behavior. Preserve nullable stock in this step.

**Tests:** migration applies transactionally and idempotently; schema/game ledger versions agree;
round-trip every new field; migrate the existing Phase 0 fixture; load/save a legacy null-stock
game; assert journal, pending work, relationships, and RNG positions are untouched.

**Run:** focused store/migration tests, then `npm run ci`.

**Demo/done gate:** a Phase 1 game migrates to schema 7, reloads identically, and plays another
unchanged infinite-stock tick. No product-visible economy behavior has changed.

### Step 2 — Persist immutable daily ledgers with migration 008

**Status: Complete — 2026-08-08.**

**Owns:** `src/store/migrations/008-daily-ledgers.ts`, a narrow ledger repository,
`src/sim/endOfDay.ts`, journal schemas/templates, `orchestrator.closeDay`, and store/orchestrator
end-of-day tests.

**Change:** create `daily_ledgers`; make the end-of-day reducer return a complete ledger closure;
persist it with snapshot/journal/pending summary in the existing first close transaction; reset
daily tallies for the new closed day. Keep upkeep at zero and stock infinite for compatibility in
this step. Rebuild the daily-summary slice after the deterministic close so it includes ledger facts.

**Tests:** accounting identity; unique `(game_id, day)`; repeated `closeDay`; rollback before and
after ledger insertion; crash after deterministic commit; summary failure/retry; old journal rows;
no duplicate ledger or summary. Update the sim golden only after reviewing and explaining its diff.

**Run:** focused sim/store/orchestrator crash tests, deliberate golden review, then `npm run ci`.

**Demo/done gate:** closing a Phase 1-style day produces one committed, queryable Day 1 ledger and
one pending/completed summary; restart cannot duplicate either.

### Step 3 — Activate the three-drink finite menu and demand with migration 009

**Status: Complete — 2026-08-08.**

**Owns:** `src/store/migrations/009-finite-menu.ts`, `src/content/tuning.ts`, `src/sim/tuning.ts`,
`src/sim/types.ts`, `src/sim/tick.ts`, state mapping/repository code, journal schemas/templates,
new-game creation, beat brief menu facts, and sim/store/narrator tests.

**Change:** apply the exact compatibility backfill; seed all new games with the three menu lines;
replace `menu[0]` logic with display-order choice, demand, finite stock, COGS, and stock-out behavior;
set the migrated/new-game upkeep value to 18 (the generic Step 2 ledger then begins charging it);
include exact item name/price/stock facts in beat briefs. Preserve stream-split RNG and define the
item-choice draw order before updating goldens.

**Tests:** formula boundary/table cases; cheap/reference/expensive statistical response; job/cash
choice; unaffordable visits; every stock-out rule; stock never negative; cash conservation on a
sale; COGS per unit; deterministic resume/RNG positions; input immutability; migration of mid-evening
null stock; three-line new games; prompt snapshots; golden journal diff.

**Run:** focused sim/migration/narrator tests, inspect all golden/snapshot diffs, then `npm run ci`.

**Demo/done gate:** one seeded evening visibly sells different drinks, suppresses demand at high
prices, exhausts a line without negative stock, and reloads with exact remaining stock.

### Step 4 — Implement between-days price and restock planning

**Status: Complete — 2026-08-08.**

**Owns:** a pure sim management reducer/action, orchestrator management method, game repository,
shared API schemas, `PUT /management` server route, `openDay`, journal schemas/templates, and
sim/orchestrator/server tests.

**Change:** validate and atomically replace the complete three-line plan only while active/closed
with a completed summary. Persist price changes and pending quantities. On `openDay`, atomically
charge the fixed quote, receive stock, accumulate restock spending, clear pending quantities, and
open. Repeated identical management writes are no-ops; repeated/open-after-crash calls cannot charge
twice.

**Tests:** price/order bounds; exact key set and duplicate rejection; wrong phase/pending summary/
finished rejection; full replacement and idempotency; exact index-adjusted quote; zero order;
negative resulting tavern cash allowed; atomic receipt; rollback injection before/after save;
refresh/reopen with pending plan; simultaneous logical repeats; server request/response validation.

**Run:** focused sim/orchestrator/server/crash tests, then `npm run ci`.

**Demo/done gate:** via HTTP, close Day 1, commit new prices and orders, restart, inspect the same
plan, open Day 2, and observe exactly one charge and receipt.

### Step 5 — Build the between-days management UI

**Status: Complete — 2026-12-07 (automated and manual gates passed).**

**Handoff:** Steps 5 and 6 are implemented together per `PHASE_2_STEPS_5_6_HANDOFF.md` (2026-12-07).

**Manual checks:** all passed, reported by the project owner on 2026-12-07 with a live AI endpoint:
keyboard-only pass, browser refresh after Save Plan, two-day ledger reconciliation in the rendered
UI, narrow desktop/tablet widths, and the live-AI playtest. The playtest found one layout defect
(the plan table was squeezed to one visible row under the ledger), fixed the same day in
`styles.css` by keeping the between-days children at natural height and scrolling the panel; the
owner confirmed the fix. Automated coverage: server view/derivation/refresh tests, exact
end-of-day ledgers, two-day orchestrator reconciliation.

**Owns:** shared response views, `src/server/app.ts`, `src/ui/api.ts`, `src/ui/Bar.tsx` or a focused
`BetweenDays` component, and `styles.css`.

**Change:** replace the minimal closed-day panel with the explicit flow: summary and ledger header,
warnings, three rows showing stock/unit cost/reference/current price, integer price inputs, restock
quantity inputs, live quoted line/total cost, Save Plan, then Open Tavern. Keep controls disabled
while summary AI work is pending or save/open is in flight. Add evening status-strip stock warnings.

**Tests:** shared schema and server view tests; focused render/interaction smoke tests if the current
tooling supports them without a dependency; otherwise document manual keyboard and accessibility
verification. Do not add a UI-test dependency without an ADR note.

**Run:** shared/server tests, typecheck/build, `npm run ci`; manually verify keyboard order, labels,
error retention, narrow desktop/tablet layout, and refresh after Save Plan.

**Demo/done gate:** a player can understand the three margins, save a plan, refresh safely, and open
the next day without using API tools or seeing a modal pile-up.

### Step 6 — Complete the accounting and end-of-day ledger UI

**Status: Complete — 2026-12-07** (implemented with Step 5; see its handoff and manual-check note).

**Owns:** end-of-day reducer, Phase 2 tuning activation for old/new games, ledger repository/API
view, journal rendering, between-days UI, and sim/orchestrator/server/UI tests.

**Change:** complete the already-active 18-scrip upkeep path through API and UI, expose derived gross
margin/cash movement, and render company-form rows that distinguish COGS from restock cash spend.
`openingCash` rolls forward before next morning's restock. Explain a negative cash movement without
presenting COGS as a second charge.

**Tests:** exact ledger with sales, no sales, restock, other income/expense, and upkeep; cash identity;
close idempotency; day reset; multi-day history; summary brief includes committed ledger facts;
server view derivations; UI empty/positive/negative ledgers.

**Run:** focused end-of-day/accounting tests, then `npm run ci` and a two-day manual ledger check.

**Demo/done gate:** play two days with a restock between them and reconcile every scrip from opening
cash to closing cash using the rendered ledger.

### Step 7 — Add paydays, indices, decay, and the harness-only shove seam

**Owns:** sim economy reducer/module, end-of-day reducer, state mapping/store persistence, journal
schemas/templates, tuning, and sim/orchestrator persistence tests.

**Change:** pay seven days of indexed wage on Days 7/14/...; implement shove validation, linear
decay, index clamping/rounding, expiry, and next-day update ordering; use the current supply index in
restock quotes and COGS. Export only the pure/testable shove seam—no route, UI control, event seed,
or AI permission.

**Tests:** payday/non-payday boundaries; whole-scrip rounding; external-source accounting; overlapping
positive/negative shoves; clamp, decay, expiry, exact same-day/next-day ordering; supply quotes before
and after decay; crash/reload with active shove JSON; determinism and no wall-clock access.

**Run:** focused sim/store/orchestrator tests, then `npm run ci`.

**Demo/done gate:** a deterministic 15-day script shows wages on Days 7 and 14, an adverse shove
changing costs immediately, linear recovery to 1.0, and identical state after a mid-shove restart.

### Step 8 — Make AI money/inventory effects ledger-aware

**Owns:** `src/sim/effects.ts`, shared journal schema, narrator validation fixtures/tests,
orchestrator effect persistence, canonical scenarios, and `06`'s replacement acceptance case.

**Change:** tavern `money_delta` updates other-income/expense tallies; finite-stock
`inventory_delta` applies only available units, never drives stock negative, and adds COGS for actual
negative units without inventing revenue or cash movement. Emit `inventory_adjusted` with requested
and applied values. Do not bump `effects/v1`: the existing shape and documented meaning are being
activated, not changed. Do not add `push_economy_index` to playable tasks.

**Tests:** valid/clamped/structurally invalid/hostile fixtures; unknown item; zero/positive/negative
inventory; insufficient stock; ledger tallies; atomic rollback; exact effect/audit journal linkage;
and the spill/free-replacement integration: one sale, two stock consumed, one revenue, two COGS.

**Run:** focused sim/narrator/orchestrator fixture tests, inspect prompt snapshots only if they truly
change, then `npm run ci`. Live evals are not required because task schemas do not change.

**Demo/done gate:** resolve the replacement fixture and reconcile narration, effects, stock, cash,
COGS, and audit journal without a phantom second sale.

### Step 9 — Add insolvency, warnings, bankruptcy, and migration 010

**Status: Complete — 2026-12-08 (automated and manual gates passed; manual finished-game browse reported passing by the keeper).**

**Owns:** `010-game-endings`, end-of-day reducer, snapshot/store status fields, orchestrator mutation
guards/scheduling, authored ending template, API views/routes, games list and finished-game UI, and
sim/store/orchestrator/server/UI tests.

**Change:** implement the exact grace timeline and recovery; persist ending fields and journal
warnings; mark the game finished in the close transaction; skip future beat scheduling; render the
license-revocation ending; show finished games distinctly and open them read-only. Preserve explicit
retry for a failed final summary while forbidding gameplay mutations.

**Tests:** threshold at zero; first negative close; each remaining-day warning; recovery on the last
allowed day; bankruptcy only on D+3; exact status/phase/reason/day; no next beat; every mutation
rejected; final summary failure/retry; crash before/after finished commit; list/read finished game;
migration of active and already-`finished` legacy rows with null reason.

**Run:** focused sim/store/orchestrator/server tests, then `npm run ci`; manually browse a finished
game and verify no active control remains.

**Demo/done gate:** a deliberate bad run receives all warnings, ends in fiction, survives restart,
appears as finished in the games list, and remains fully readable but unplayable.

### Step 10 — Harden cross-boundary crash and migration compatibility

**Status: Complete — 2026-12-08 (automated gates passed; no manual gate).**

**Owns:** checked-in migration fixture corpus, migration tests, orchestrator crash tests, API
integration tests, golden journals, and `10`/`13` documentation.

**Change:** add the schema-6 Phase 1 fixture described above; exercise the complete economic day at
every transaction seam: mid-tick sale, saved management plan, restock receipt, close/ledger creation,
payday/index decay, insolvency transition, bankruptcy, pending/final summary, and reopen. Make all
recovery paths idempotent. Fix defects within their owning module; do not add reconciliation logic
to server/UI.

**Tests:** migrate Phase 0 and Phase 1 fixtures to schema 10, preserve all historical rows/RNG/pending
AI work, then play a full day; injected rollback/restart at each seam; journal remains append-only;
one ledger/order receipt/upkeep/payday/ending maximum; deterministic post-restart continuation.

**Run:** complete network-free test suite repeatedly, inspect fixture and golden diffs, then
`npm run ci`.

**Demo/done gate:** the documented crash matrix is green and both prior-phase fixture DBs migrate,
play, close, manage, reopen, and—when forced—finish without torn or duplicated state.

### Step 11 — Build the layer-3 economy harness and tune to its gates

**Status: Complete — 2026-12-08 (automated gates passed; no manual gate). The gate revision was accepted by the keeper on 2026-12-08 — see `06` and `13`.**

**Owns:** a new `src/sim/headless/` or similarly narrow layer-3 harness, scripted strategies,
fixed-seed fixtures/reports, tuning data, `06-ECONOMY_SPEC.md`, and `13-TEST_STRATEGY.md`.

**Change:** build a network-free multi-day runner that invokes the same pure reducers/actions as
production and uses fixture AI only when beat/summary plumbing is needed. Implement deliberate
failure, competent, adverse-shove, and generous policies. Run the exact gates above; tune constants
in data, not algorithms or assertions, until the economy passes for understandable reasons.

**Tests:** all balance gates; invariants every tick/day; same seed/policy equality; strategy input
validation; a deliberately broken tuning fixture proves each gate can fail. Keep runtime short enough
for `npm test`/CI and print actionable percentile/failure diagnostics only on assertion failure.

**Run:** focused harness tests, repeated `npm test` to detect flakes, then `npm run ci`. Do not run
live evals; they cannot validate deterministic balance.

**Demo/done gate:** committed reports/assertions show visible-mistake bankruptcy, reference-price
survival, generous viability, and recovery from bounded adverse shoves across the fixed seed set.

### Step 12 — Phase 2 integration, manual playtest, and closeout

**Status: Complete — 2026-12-08. Automated integration gates pass (new `slumlordRun.test.ts`); the keeper accepted the Step 11 price-response gate revision and reported the manual playtest as passed. Record: `playtests/PHASE_2_CLOSEOUT.md`.**

**Owns:** all Phase 2 owning docs, a Phase 2 playtest checklist/closeout record, roadmap status,
golden/snapshot review notes, and only defects discovered by integration.

**Change:** play the complete closed day → ledger/warning → management → restock → next evening loop;
play through payday and shove recovery in a deterministic dev/test script; play a slumlord run to
bankruptcy; browse and restart the finished game. Fix only Phase 2 defects. Record deferred ideas in
`OPEN_QUESTIONS.md` without pulling them forward. Once every gate passes, mark Phase 2 complete and
Phase 3 next in `15`.

**Verify:** `npm run ci`; all balance gates; migration/crash matrix; reviewed golden/snapshot diffs;
manual keyboard/accessibility/responsive pass; multi-restart persistence pass. Record live evals as
not run unless a prompt/schema change unexpectedly required them.

**Demo/done gate:** the roadmap exit statement is literally true: balance runs are green, a deliberate
slumlord run goes bankrupt in fiction with warnings, and a competent run survives index shoves.

## Fresh-chat execution template

For each new chat, give the agent one step number and this instruction:

> Implement only Step N from `docs/PHASE_2_IMPLEMENTATION_PLAN.md`. Read `AGENTS.md`, the plan's
> prerequisites, and the owning numbered specs first. Inspect and preserve existing working-tree
> changes. Confirm the previous step's gate from repository evidence, implement the step through its
> tests and docs, run the named focused checks and `npm run ci`, and report changed files, migrations,
> deliberate golden/snapshot diffs, manual checks, and anything not run. Do not start Step N+1.

If the previous gate is not actually satisfied, the session fixes or reports that prerequisite; it
does not silently build on a broken boundary.

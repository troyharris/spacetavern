# 06 — Economy Spec

Status: Draft v0.1 (2026-07-19)

Pillar P5: small numbers, legible economy. Every mechanism here should be explainable in one sentence. Depth comes from events pushing the levers, not from formula complexity. All tuning values live in a data file, not code.

## The levers (colony level)

| Lever             | Range   | Meaning                                                             |
| ----------------- | ------- | ------------------------------------------------------------------- |
| wage_index        | 0.5–1.5 | multiplier on all colonist wages; the colony's health in one number |
| supply_cost_index | 0.5–2.0 | multiplier on the tavern's cost of goods (shipments, shortages)     |

Both begin at 1.0 with no active shoves. A shove is
`{id, index: wage | supply_cost, amount, startDay, decayDays}`, with
`|amount| ≤ 0.3` and `decayDays` from 1 through 30. Its contribution is:

`amount × clamp(1 - (day - startDay) / decayDays, 0, 1)`

The effective index is `clamp(1 + sum(contributions), bounds)`, rounded to three decimal places.
Applying a shove recomputes its named current-day index immediately; end-of-day removes expired
shoves and calculates both indices for the next day. Phase 2 exposes `applyEconomyShove` only as a
pure sim operation for reducer tests and the headless balance harness. It has no HTTP route, UI,
beat seed, or playable AI permission; Phase 4 owns global events and their authority.

## Money flow (one loop)

```
Company pays wages (round(wage_rate × 7 × wage_index), Days 7, 14, 21, ...)
  → colonist cash
  → drinks at the tavern (demand model)
  → tavern revenue
  → restocking (unit cost × supply_cost_index) + daily upkeep
  → tavern cash  → bankruptcy check
```

Money is conserved in the loop the player sees; the company and the supply chain are the external source/sink (no colony-wide GDP simulation — anti-pillar).

## Tavern operations (player-facing)

- **Menu:** exactly three Phase 2 lines, ordered and initially tuned as follows. Authored/new-game
  values live in `src/content/tuning.ts`; pure formula values live in `src/sim/tuning.ts`.

  | Item                                | Order | Unit cost | Reference/start price | Starting stock |
  | ----------------------------------- | ----: | --------: | --------------------: | -------------: |
  | Cheap swill (`swill`)               |     0 |         2 |                     4 |             24 |
  | Standard lager (`lager`)            |     1 |         3 |                     6 |             16 |
  | Imported spirit (`imported_spirit`) |     2 |         6 |                    10 |              8 |

- **Pricing:** the player replaces the full three-line plan between days only. Each price is a
  whole number from 1 through 99 scrip. The reference price drives demand but is not player-editable.
- **Stock:** pending restock is a whole number from 0 through 99 per line. A saved plan's quote uses
  `effectiveUnitCost = max(1, round(unitCost × supplyCostIndex))`. `openDay` atomically charges that
  quote, adds the stock, clears pending quantities, records the new day's restock spend, and opens
  the evening. No economy update occurs between saving a plan and receiving it, so the quote cannot
  change. Receipt may take tavern cash below zero; the normal close-day insolvency check owns the
  consequence. Event-driven shipment delay remains future global-event work.
- **Upkeep:** 18 scrip at each close. Starting tavern cash is 200 scrip and starting reputation is
  zero. A new day's opening cash is the prior day's closing cash before that morning's restock.

## Demand model

For each present colonist per tick, the sim first chooses one affordable posted item by deterministic
weighted draw. Base weights by display order are cheap/standard/premium = `3/2/1`. Job modifiers
are `+2 cheap` for haulers or welders, `+2 premium` for admins or med-techs, and `+2 standard` for
botanists. Items costing more than the colonist's current cash have weight zero. Out-of-stock items
remain eligible so shortages produce visible failed orders rather than silent substitutions. If no
item is affordable, there is no choice or order roll.

For the chosen item:

```text
trait_term = +0.08 gregarious, +0.03 generous, +0.04 hot_headed,
             +0.05 melancholy when mood < 0, -0.07 private, -0.03 stoic
base_thirst = clamp(0.34 + mood / 500 + intoxication * 0.04 + trait_term, 0.08, 0.75)
price_response = clamp(1.8 - 0.8 * (price / reference_price), 0.02, 1.40)
affordability = cash < price ? 0 : clamp(cash / (4 * price), 0.25, 1.00)
P(order) = clamp(base_thirst * price_response * affordability, 0, 0.90)
```

The Phase 1 sociability/mood arrival base remains:

`existing_base = clamp((sociability / 100) × (1 + mood / 400), 0.02, 0.95)`

Phase 2 adds one legible price/reputation/affordability path:

```text
menu_ratio = mean(price / reference_price for all three posted items)
price_visit = clamp(1.6 - 0.6 * menu_ratio, 0.20, 1.30)
reputation_visit = clamp(1 + reputation / 200, 0.50, 1.50)
cash_visit = any posted item is affordable ? 1.00 : 0.35
P(arrive) = clamp(existing_base * price_visit * reputation_visit * cash_visit, 0.02, 0.95)
```

Reputation affects arrivals only, not purchase probability. A successful stocked order transfers
the exact posted price, decrements one stock, and adds the effective unit cost at consumption time
to cost of goods. A successful attempt against empty stock transfers no cash, adds no intoxication,
reduces reputation by one, and emits `stock_out`.

## Daily accounting

The immutable daily ledger records opening cash, sales revenue, drinks sold, cost of goods, restock
spend, upkeep, other income, other expense, closing cash, both economy indices, and payday total.
Cost of goods is the replacement cost of every unit consumed, including a free replacement. It is
an informational margin line because stock was charged when received, not a second cash charge.

`closing_cash = opening_cash + sales_revenue + other_income - restock_spend - upkeep - other_expense`

`gross_margin = sales_revenue - cost_of_goods` is derived for display. Wages are an external
company inflow to colonists and appear as `payday_total`; they do not enter the tavern cash identity.

## Bankruptcy (MVP game-over)

- Closing below zero on Day D with no active insolvency sets `insolvencySinceDay = D` and warns that
  three full recovery days remain. Continued negative closes on D+1 and D+2 warn that two and one
  days remain. A continued negative close on D+3 declares bankruptcy, finishes the game on Day D+3,
  and uses an authored in-fiction license-revocation ending. Closing nonnegative before that check
  clears insolvency and records recovery.
- 2026-12-08 — Implemented in `runEndOfDay` (`evaluateSolvency`): zero closing cash is solvent; `finishedDay` is the closed day D+3 (the game then reads Day D+4, `closed`); the ending text is authored in `content/templates.ts` (`renderEnding`), never AI-generated.
- The bankruptcy check is deterministic and commits before the daily-summary AI call. Finished
  games are closed and read-only but keep the final ledger, summary, journal, cast, and ending.
- Anti-death-spiral tuning: upkeep is low relative to normal revenue; wage_index shoves are bounded and decay; the design target is that bankruptcy follows visible mistakes or ignored warnings, not silent doom. Validated by simulation harness tests (`13-TEST_STRATEGY.md`) running headless weeks of play across strategies.

## Event hooks into the economy

Global events eventually push levers (wage/supply indices), never edit the tavern's books directly.
Phase 2's pure shove seam is harness-only. Tavern-scoped effects remain small and clamped:
`money_delta` (a colonist buys a round; breakage), `inventory_delta` (a cracked case), and
`reputation_delta`. Tavern money effects accumulate other income/expense. Negative inventory
effects apply only the available units, never make stock negative, and record actual replacement
cost without inventing revenue or cash movement. A catastrophe-tier economy collapse is post-MVP.

### Acceptance scenario — a replacement on the house

A colonist buys a drink, spills it, and the keeper offers a free replacement through a player-action resolution. If the replacement is available, the original sale remains the only revenue, while the replacement applies `inventory_delta: -1` and therefore adds one more unit to cost of goods sold. It does not apply a second sale or an offsetting cash charge. Relationship, mood, or reputation effects may accompany the gesture, but the inventory and ledger result is deterministic and must be covered by the Phase 2 integration and headless-economy tests.

## Scope tiers

- **Slice:** fixed prices, one drink type, infinite stock, no upkeep, no paydays — purchases exist only to make the room feel alive and exercise the ledger plumbing.
- **MVP:** everything above: 3 drinks, pricing, stock, upkeep, paydays, indices, insolvency→bankruptcy.
- **Future:** food/lodging lines, credit tabs, smuggled goods, company contracts, catastrophe economics.

## Assumptions

- Colonist personal economies are wages-and-drinks only (no rent/food ledger for colonists — their other spending is implicit).

## Resolved (dated)

- 2026-07-20 — Currency name: **scrip** (`GLOSSARY.md`; `CURRENCY_NAME` in `src/content/tuning.ts`). Denominations otherwise unspecified — whole-number amounts only so far.
- 2026-08-08 — Phase 2 economy acceptance includes in-fiction giveaways and replacements: stock changes without invented revenue, and the extra unit remains legible in cost of goods sold. Captured from a Phase 1 playtest response offering a free replacement after a spill.
- 2026-08-08 — Phase 2 fixes the three-line menu, whole-scrip costs, price/restock bounds,
  demand and arrival formulas, starting values, daily ledger identity, seven-day paydays, bounded
  shove decay, and the three-full-recovery-day insolvency rule above. Reputation influences visits
  only. These are initial tuning data subject to evidence-driven revision at the Step 11 balance gate.
- 2026-12-07 — Step 7 pins the shove/payday edge semantics. `applyEconomyShove` requires
  `startDay` to equal the current day (full strength that day, one decay step each close). Closing
  Day D pays wages and writes the ledger at Day D's indices, then evaluates both indices at D+1 and
  drops shoves whose contribution has reached zero. Wages go to every colonist with a `wageRate`,
  present or not. `wages_paid` is emitted only on paydays; `economy_indices_updated` (its `day` is
  the day the indices apply to) only when an index changes or a shove expires.
- 2026-12-07 — Stock status is fixed as **out at 0, low at ≤ 5** units
  (`LOW_STOCK_THRESHOLD` in `src/sim/tuning.ts`; `stockStatus` in `src/sim/management.ts`). It is a
  display/warning rule only and does not change demand or stock-out behavior.

- 2026-12-08 — Step 11 balance tuning (evidence: `src/headless/reports/economy-balance.json`,
  gates in `src/headless/gates.ts`). The first harness run against the Step 0 constants found two
  real failures. (1) At 2.5× reference pricing the room still bought a drink or two a day, so the
  deliberate-failure policy went bankrupt on Days 19–47 instead of 8–24: the stocked shelves sold
  at gouging prices kept the till afloat. (2) Arrivals fell only 11.5% from 1.0× to 1.5×. Both were
  fixed in `src/sim/tuning.ts` data only, with no algorithm change:
  `price_visit = clamp(1.6 - 0.6 * menu_ratio, 0.20, 1.30)` (was `1.4 - 0.4 * …, 0.40, 1.20`) and
  the `price_response` floor is 0.02 (was 0.15). Reference pricing is unchanged (both curves are
  exactly 1.0 at 1.0×), so the golden evening journal is unchanged. Resulting evidence: deliberate
  failure goes bankrupt on Days 16–23 (median 18) for 100/100 seeds, each with three earlier
  warning days; competent play survives 250/250 with 5th-percentile closing cash 198; the adverse
  shove pair never even pushes the competent policy below zero; generous play survives 250/250.
  Starting cash (200), upkeep (18), prices, costs, stock, and cast wages are unchanged. Upkeep is
  the knife-edge lever: 24 bankrupts most generous runs and 30 bankrupts competent play, so any
  future upkeep change must re-run the gates.
- 2026-12-08 — **Price-response gate revision (accepted by the keeper 2026-12-08).** The Step 0 gate required
  adjacent bands to differ by at least 15% in both arrivals and orders. Orders do (20% and 55%).
  Arrivals cannot at the cheap end: the five-colonist cast over an eight-tick evening with 1–4 tick
  stays is capacity-limited, and the 1.0× band already realizes about 91% of the capacity the
  harness measures at 0.25× pricing (2549 vs 2796 arrivals over 250 evenings). A 0.75× arrival lift
  of 15% would require cutting reference-price traffic by roughly 40%, which bankrupts 31/250
  competent seeds (tested and rejected), or raising the cast's sociability. The gate is therefore:
  orders strictly descending with ≥15% at each step; arrivals strictly descending at each step with
  ≥15% from 1.0× to 1.5× (measured 17.3%). The 0.75×→1.0× arrival step is measured at 4.1%.
- 2026-12-24 — **Phase 3 Step 5: economy re-tune for rolled 25-colonist casts** (evidence: the
  `rolled25` block of `src/headless/reports/economy-balance.json`). The five Phase 2 gates now run
  for two cast sources: the starter cast (numbers unchanged) and one rolled 25-colonist cast per
  seed (`rolledCast`, names `C01..C25`, 12 seats). Three things differ for rolled casts. (1) The
  price-response gate counts arrival **attempts** (admitted plus turned away), because 12 seats
  truncate admissions; thresholds are unchanged and measured at 10.3% (0.75×→1.0×, strictly
  descending only) and 24.8% (1.0×→1.5×, ≥ 15% required). (2) With `DAILY_UPKEEP` 18 the full room
  out-earned even 2.5× pricing and only 3/100 deliberate-failure seeds went bankrupt by Day 24.
  Upkeep is the only lever moved: **`GENERATED_CAST_DAILY_UPKEEP = 30`** (`src/content/tuning.ts`)
  for games started from a generated cast. Sweep (upkeep: failure days earliest/median/latest;
  generous survivors /250): 30: 15/18/21, 250; 40: 12/14/16, 250; 50: 10/12/13, 250; 60: 9/10/12,
  248; 70: 8/9/11, 0. 30 is the smallest value that restores the gate and matches the starter
  cast's median (18); competent play stays far from the edge (5th-percentile closing cash 487, no
  bankruptcies), generous 250/250. (3) The adverse-shove pair never pushes rolled casts below zero.
  No assertion, seed set, or gate threshold changed. The starter cast and every legacy game keep
  upkeep 18 (persisted per game); the generation path (Step 6) persists 30 for new generated
  games. Starting cash, prices, costs, stock, seat count, and wage/cash ranges are unchanged.

## Unresolved

- None for the Phase 2 economy contract. Any tuning revision must be justified by the acceptance
  harness and updated here before its asserted range changes.
- 2026-12-07 — Step 8 activates the tavern-effect ledger paths. A tavern `money_delta` moves cash and
  adds `|amount|` to other income (positive) or other expense (negative); colonist money effects touch
  neither. `inventory_delta` on a finite item applies `min(requested, stock)` units, never driving
  stock negative; each consumed unit adds the supply-index-adjusted unit cost to cost of goods with no
  revenue, drink count, or cash change. Positive deltas add units at no cost. Every adjustment journals
  `inventory_adjusted { requested, applied, ... source }` immediately before its `effect_applied`. An
  unknown item key is dropped by the narrator validator (when the menu is supplied) and is a sim no-op.
  `effects/v1` is unchanged.
- 2026-12-08 — Phase 3 Step 0: the tavern has **12 seats** (`03`); arrivals past capacity are turned
  away. `JOB_ITEM_BONUS` (data in `sim/tuning.ts`) replaces the hard-coded job branch in the item
  weight: hauler, welder, driller, mechanic → +2 cheap; admin, med-tech, geologist → +2 premium;
  botanist, comms → +2 standard. The five starter-cast jobs keep exactly today's mapping. All five
  Phase 2 balance gates must also pass for rolled 25-colonist casts (one cast per seed); for those
  casts the price-response arrival comparison counts arrival **attempts** (admitted plus turned
  away) because capacity truncates admissions. Tuning moves data only; any gate revision follows
  the Phase 2 rule (evidence here and in `13`, keeper acceptance). Mood drift from the off-screen
  step (`03`) can shift arrivals and orders; Phase 3 Step 5 re-tunes and reports the numbers.
- 2026-12-25 — Phase 4 Step 0 accepted the colony-event catalog and gate 6 (`PHASE_4_IMPLEMENTATION_PLAN.md`, Contracts 6 and 11):
  - **Catalog** (`content/colony-events.ts`, passed to the sim as data; roll rules in `03`). Shoves use
    the existing bounded shove seam (|amount| ≤ 0.3):

    | id                     | shoves                    | adverse | weight | minDay |
    | ---------------------- | ------------------------- | ------- | -----: | -----: |
    | `supply-ship-delayed`  | supply_cost +0.20, 7 days | yes     |      3 |      4 |
    | `shaft-two-accident`   | wage −0.10, 5 days        | yes     |      2 |      4 |
    | `company-inspection`   | none                      | no      |      2 |      4 |
    | `ore-strike-bonus`     | wage +0.15, 7 days        | no      |      2 |      5 |
    | `bulk-shipment-landed` | supply_cost −0.15, 7 days | no      |      2 |      4 |
    | `quota-squeeze`        | wage −0.15, 10 days       | yes     |      1 |      8 |
    | `reactor-maintenance`  | none                      | no      |      1 |      4 |
    | `new-contract`         | wage +0.10, 14 days       | no      |      1 |     10 |

    The shaft accident involves injuries only, never deaths.

  - **Only the catalog moves the indices.** `push_economy_index` remains reserved and unexposed to every
    playable AI task (`09`); events surface through an authored bulletin, never an AI-set number.
  - **Gate 6, colony-event survival** (`13`): with the competent policy and the real catalog, 250/250
    seeds survive 84 days for both cast sources, the fifth-percentile closing cash is ≥ 50 scrip, and
    stock is never negative. Gates 1–5 run unchanged with an empty catalog. Tuning moves catalog data
    only; a gate revision follows the Phase 2 rule (evidence here and in `13`, keeper acceptance).

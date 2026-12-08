# Phase 2 Steps 5 + 6 Handoff — Between-days Management and Ledger UI

Prepared: 2026-12-07 · Parent plan: `PHASE_2_IMPLEMENTATION_PLAN.md` (Steps 5 and 6) · Status: Implemented 2026-12-07 (manual checks passed)

## Context — where the project stands (as of 2026-12-07)

- **Phase 0** (walking skeleton) and **Phase 1** (AI vertical slice) are closed
  (`docs/playtests/PHASE_1_CLOSEOUT.md`).
- **Phase 2 "The Business"** runs from `docs/PHASE_2_IMPLEMENTATION_PLAN.md`, which has 13 steps (0–12).
  **Steps 0–4 are done.** That covers economy state (migration 007), immutable daily ledgers (008), the
  three-drink finite menu with demand and stock-outs (009), and between-days price/restock planning
  through `PUT /api/games/:id/management` and `openDay`.
- The baseline is green: `npm run ci` passes with 24 files and 521 tests.
- **The gap:** the backend can do all of this, but a player can't yet. The closed-day panel in
  `src/ui/Bar.tsx` (around lines 245–266) shows only the AI summary and an "Open the Tavern" button.
  `GET /api/games/:id` returns no menu, stock, quote or ledger data.
- **Still to do after this work:** Step 7 paydays/indices/shoves, Step 8 ledger-aware AI effects,
  Step 9 insolvency/bankruptcy (migration 010), Step 10 crash and migration hardening, Step 11 the
  layer-3 balance harness, and Step 12 closeout. Phase 3 comes after that.

This plan does Steps 5 and 6 together, because both build the same closed-day screen. Decision
(user, 2026-12-07): stock counts as **out at 0** and **low at ≤ 5**.

## Scope guardrails

- No schema change, so no migration. No new dependency, so no ADR note. No UI-test library. We do
  the manual a11y/keyboard verification and record it, as Step 5 allows.
- Leave out the Step 7+ API fields: `nextPaydayDay`, `insolvency`, `ending`, `game.status`. Leave a
  slot in the layout where the insolvency warning will go, and render nothing in it.
- Dependency rule: the server must not import sim. Every game rule (quote, stock status) lives in
  sim, and the orchestrator exposes it to the server.

## Implementation

### 1. Sim: low-stock rule (pure)

- `src/sim/tuning.ts`: add `LOW_STOCK_THRESHOLD = 5`.
- `src/sim/management.ts`: add `stockStatus(item): 'ok' | 'low' | 'out'`. It returns `out` when
  stock is 0 or less (or `null`, for legacy rows), `low` when stock ≤ threshold, and `ok` otherwise.
  Reuse the existing `effectiveRestockUnitCost(item, supplyCostIndex)` for quotes.
- Tests in `src/sim/management.test.ts` cover the boundaries 0, 1, 5, 6 and `null`.

### 2. Orchestrator: view helper for the server

- `src/orchestrator/orchestrator.ts` (or a small `economyView.ts` next to it): export
  `describeMenu(snapshot)`. It returns each menu line with `restockUnitCost`
  (`effectiveRestockUnitCost(item, snapshot.economy.supplyCostIndex)`) and `stockStatus`, in
  display order. It returns plain data; the server maps it to zod views.

### 3. Shared API schemas — `src/shared/api.ts`

- `menuItemView`: key, name, displayOrder, unitCost, referencePrice, price, stock, pendingRestock,
  restockUnitCost, and `stockStatus` (an enum).
- `economyView`: `{ wageIndex, supplyCostIndex }`.
- `ledgerView`: every `DailyLedgerRow` field except gameId, plus the derived `grossMargin`
  (sales − COGS) and `cashMovement` (closing − opening).
- Add `menu`, `economy` and `ledger: ledgerView.nullable()` to `getGameResponse`. Add `menu` to
  `advanceResponse`, so the evening status strip updates as stock sells.
- Export the matching types.

### 4. Server — `src/server/app.ts`

- `GET /api/games/:id`: build `menu` from `describeMenu` and `economy` from the snapshot. When
  closed, `ledger` is the ledger for `snapshot.day - 1`, read with `getDailyLedger` from
  `src/store/dailyLedgerRepo.ts`. During the evening it is null. Derive `grossMargin` and
  `cashMovement` here; these are view derivations, as the plan specifies.
- `POST /advance` also returns `menu`.
- Tests in `src/server/app.test.ts`:
  - The view parses.
  - The quote matches the index.
  - Stock status is correct after sales.
  - The ledger derivations hold, and so does the cash identity
    `closing = opening + sales + otherIncome − restock − upkeep − otherExpense`.
  - The ledger is null during the evening.
  - After a saved plan, a re-GET shows the saved prices and `pendingRestock` (the refresh-safety
    check).

### 5. UI client — `src/ui/api.ts`

- Add a `putJson` helper and `saveManagementPlan(id, items)`. Validate with `okResponse`.

### 6. UI: new `src/ui/BetweenDays.tsx`, which replaces the closed-day section in `Bar.tsx`

The order follows docs/12 §4:

1. **Summary.** Show the AI text, or the existing pending/retry state. While the summary is
   pending, every plan control is disabled.
2. **Company-form ledger, Day N.** The cash column reads: Opening cash, + Sales (n drinks),
   - Other income, − Restock spend, − Upkeep, − Other expense, = Closing cash, then the net cash
     movement. Below it, a separate _informational_ block shows Cost of goods and Gross margin, with
     a one-line note that COGS was already paid when stock arrived, so it is not a second charge. If
     cash movement is negative, explain which cash lines caused it. Use a `<table>` with
     `<caption>`/`<th scope>`.
3. **Insolvency slot.** Leave a placeholder for Step 9 and render nothing in it.
4. **Plan table, one row per drink.** Columns: name; stock with its status glyph; base unit cost
   and quoted unit cost; reference price; a price input; per-unit margin (price − quote); a restock
   quantity input; and the live line total (qty × quote). The footer shows the order total and the
   projected cash after delivery, and notes that delivery can take cash below zero.
   - Inputs are `type="number"` with `step=1`. Their min and max come from `MENU_PRICE_*` and
     `PENDING_RESTOCK_*` in `src/shared/constants.ts`. Each gets a visible `<label>` or an
     `aria-label`, and a field-level error comes back if the value is not an integer or out of
     range.
   - Form state starts from `menu` (price and pendingRestock). Track whether it is dirty.
5. **Buttons: Save Plan, then Open Tavern.** Save calls PUT, then re-fetches the game. When the
   save succeeds, an `aria-live` status says "Plan saved". When it fails, the edits stay and the
   server error is shown. Open Tavern is disabled while the plan has unsaved changes, with a hint
   saying "Save the plan first". Both buttons are disabled while a request is in flight or the
   summary is pending.

- Pass `busy`/`error` and the handlers (`handleOpenDay`, `handleCloseDay` retry, refresh) down
  from `Bar.tsx`.

### 7. `Bar.tsx` changes

- Status strip (header): show tavern cash (`data.game.tavernCash`) and one glyph chip for each line
  that is `low` or `out`, e.g. "◆ Ale low (3)" or "✕ Ale out". Use text plus a glyph, never color
  alone.
- Keep `menu` from `advanceResponse` when merging state.
- Global Space/Enter handler:
  - Also ignore events whose target is a `BUTTON`, `SELECT` or anything inside the plan form. This
    fixes the double-fire, where the focused button and the hotkey both act.
  - In the closed phase, only open the day when a summary exists, the plan is not dirty, and
    nothing is busy. Lift `planDirty` up through a callback from `BetweenDays`.
- `src/ui/styles.css`: a company-form ledger style (letterhead/monospace, matching the "chrome as
  fiction" rule in docs/12), the plan grid, and stock chips. The layout must work at narrow
  desktop and tablet widths.

### 8. Step 6 accounting completeness (backend verification and gap-fill)

Most of the backend already exists: `src/sim/endOfDay.ts` charges upkeep and rolls `openingCash`
forward, `closeDay` inserts the ledger, and the summary `daySlice` is built after the ledger rows,
so it already includes the ledger facts. Confirm each point with a test, and add any test that is
missing:

- `src/sim/endOfDay.test.ts`: exact ledgers for sales-only, no-sales, restock day, other
  income/expense and upkeep. The cash identity must hold for every one. Check the day reset of the
  `*Today` tallies.
- Orchestrator: closing twice produces exactly one ledger row. A two-day history from
  `listDailyLedgers` must have Day 2's `openingCash` equal Day 1's `closingCash` and Day 2's
  `restockSpend` equal the morning receipt. The pending summary request contains the
  `day_ledger_closed` facts. Old and new games both carry `upkeep = 18`; this is the "tuning
  activation" item, and if the migration already covers it, a test is enough.
- Journal: `day_ledger_closed` renders in `src/content/templates.ts:168`. If it is in the
  narrative-type set that `app.ts` shows in the evening log, it duplicates the ledger panel. If so,
  either drop it from that set or keep it, and record which in docs/12. Check
  `src/content/templates.test.ts`.

### 9. Docs

- `docs/06-ECONOMY_SPEC.md` and `docs/12-UI_AND_ART_DIRECTION.md`: a dated (2026-12-07) note on the
  low-stock rule (out = 0, low ≤ 5, `LOW_STOCK_THRESHOLD` in sim tuning).
- `docs/PHASE_2_IMPLEMENTATION_PLAN.md`: mark Steps 5 and 6 complete, update the status line to
  "Step 7 is next", and record the manual checks that were run.

## Verification

1. Run the focused tests: `npx vitest run src/sim/management.test.ts src/sim/endOfDay.test.ts src/server/app.test.ts src/orchestrator`.
2. Run `npm run ci`, which covers format, lint (including the architecture guards), typecheck, tests
   and build. If any golden or snapshot diff appears, review it before re-blessing with
   `UPDATE_GOLDEN=1`.
3. Manual playtest with `npm run dev:server` and `npm run dev:ui`. This needs a configured AI
   endpoint, because ADR-0007 makes AI required.
   - Play Day 1 and confirm the stock chips appear in the status strip as drinks sell.
   - Close the day. Confirm the ledger reconciles from opening to closing cash, and that COGS is
     shown separately.
   - Change the prices and orders. Check that the line and order totals update live, then Save
     Plan.
   - **Refresh the browser** and confirm the plan persists.
   - Open Day 2. Close it and reconcile every scrip in the Day 2 ledger: restock spend shows up
     there and opening cash equals Day 1's closing cash.
   - Keyboard-only pass: tab order through the form, no hotkey firing from inputs or buttons, and
     a bad value keeps its edits.
   - Check narrow desktop and tablet widths.
4. Done gates (from the Phase 2 plan):
   - A player understands the three margins, saves, refreshes safely and opens the next day
     without using API tools.
   - Two days with a restock between them reconcile to the scrip from the rendered ledger.

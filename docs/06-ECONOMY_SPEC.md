# 06 — Economy Spec

Status: Draft v0.1 (2026-07-19)

Pillar P5: small numbers, legible economy. Every mechanism here should be explainable in one sentence. Depth comes from events pushing the levers, not from formula complexity. All tuning values live in a data file, not code.

## The levers (colony level)

| Lever             | Range    | Meaning                                                             |
| ----------------- | -------- | ------------------------------------------------------------------- |
| wage_index        | ~0.5–1.5 | multiplier on all colonist wages; the colony's health in one number |
| supply_cost_index | ~0.5–2.0 | multiplier on the tavern's cost of goods (shipments, shortages)     |

Both drift slowly toward 1.0 and get shoved by global events ("the company cut hazard pay": wage_index −0.15 for 20 days; "supply ship delayed": supply_cost_index +0.4 until arrival). Shoves arrive as validated effects or authored event data — bounded, with decay/expiry.

## Money flow (one loop)

```
Company pays wages (wage_rate × wage_index, payday every 7 days)
  → colonist cash
  → drinks at the tavern (demand model)
  → tavern revenue
  → restocking (unit cost × supply_cost_index) + daily upkeep
  → tavern cash  → bankruptcy check
```

Money is conserved in the loop the player sees; the company and the supply chain are the external source/sink (no colony-wide GDP simulation — anti-pillar).

## Tavern operations (player-facing)

- **Menu:** small fixed drink list at MVP (**assumption: 3 items** — e.g. cheap swill, standard lager, imported spirit) each with unit cost, player-set price, and stock count.
- **Pricing:** player sets prices between days. Each drink has a reference price; demand responds to the ratio (see below).
- **Stock:** restock orders placed between days arrive next morning (MVP; delays/shortages via events). Unfilled orders during shortages are an event hook, not a logistics sim.
- **Upkeep:** flat daily cost (rent to the company, power, cleaning). Ensures doing nothing loses money slowly.

## Demand model

Per present colonist per tick:

`P(order) = base_thirst(traits, mood, intoxication) × price_response(price/reference) × affordability(cash)`

- `price_response` is a simple downward curve; cheap prices boost volume but can attract over-intoxication beats; high prices suppress visits _and_ orders (feeds back into the arrival model, `03`).
- Colonists pick menu items by trait and cash (haulers drink swill; the administrator orders the import).
- Broke colonists don't order — they may still visit (and may ask for credit: an event hook, not a ledger feature at MVP).

## Bankruptcy (MVP game-over)

- Tavern cash below zero at end-of-day starts **insolvency**: a grace period (**assumption: 3 days**) with in-fiction warnings (company notices, repossession threats — authored event content).
- Cash still below zero when the grace period ends → the company revokes the license. Closing narration, run ends, game record marked finished.
- Anti-death-spiral tuning: upkeep is low relative to normal revenue; wage_index shoves are bounded and decay; the design target is that bankruptcy follows visible mistakes or ignored warnings, not silent doom. Validated by simulation harness tests (`13-TEST_STRATEGY.md`) running headless weeks of play across strategies.

## Event hooks into the economy

Global events push levers (wage/supply indices), never edit the tavern's books directly. Tavern-scoped effects are small and clamped: `money_delta` (a colonist buys a round; breakage), `inventory_delta` (a cracked case), `reputation_delta`. A catastrophe-tier economy collapse is post-MVP.

## Scope tiers

- **Slice:** fixed prices, one drink type, infinite stock, no upkeep, no paydays — purchases exist only to make the room feel alive and exercise the ledger plumbing.
- **MVP:** everything above: 3 drinks, pricing, stock, upkeep, paydays, indices, insolvency→bankruptcy.
- **Future:** food/lodging lines, credit tabs, smuggled goods, company contracts, catastrophe economics.

## Assumptions

- 3 menu items; 3-day insolvency grace; payday every 7 days; restock arrives next morning. All tunable data.
- Colonist personal economies are wages-and-drinks only (no rent/food ledger for colonists — their other spending is implicit).

## Resolved (dated)

- 2026-07-20 — Currency name: **scrip** (`GLOSSARY.md`; `CURRENCY_NAME` in `src/content/tuning.ts`). Denominations otherwise unspecified — whole-number amounts only so far.

## Unresolved

- Exact demand-curve shape and coefficients (slice tuning work).
- Whether tavern reputation modifies demand directly or only via arrivals (leaning: arrivals only, single path — simpler to reason about).

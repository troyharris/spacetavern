import type Database from 'better-sqlite3';

// Narrow immutable read model (docs/10). There are intentionally no update/delete operations.
export interface DailyLedgerRow {
  gameId: number;
  day: number;
  openingCash: number;
  salesRevenue: number;
  drinksSold: number;
  costOfGoods: number;
  restockSpend: number;
  upkeep: number;
  otherIncome: number;
  otherExpense: number;
  closingCash: number;
  wageIndex: number;
  supplyCostIndex: number;
  paydayTotal: number;
}

interface DailyLedgerDbRow {
  game_id: number;
  day: number;
  opening_cash: number;
  sales_revenue: number;
  drinks_sold: number;
  cost_of_goods: number;
  restock_spend: number;
  upkeep: number;
  other_income: number;
  other_expense: number;
  closing_cash: number;
  wage_index: number;
  supply_cost_index: number;
  payday_total: number;
}

function fromDb(row: DailyLedgerDbRow): DailyLedgerRow {
  return {
    gameId: row.game_id,
    day: row.day,
    openingCash: row.opening_cash,
    salesRevenue: row.sales_revenue,
    drinksSold: row.drinks_sold,
    costOfGoods: row.cost_of_goods,
    restockSpend: row.restock_spend,
    upkeep: row.upkeep,
    otherIncome: row.other_income,
    otherExpense: row.other_expense,
    closingCash: row.closing_cash,
    wageIndex: row.wage_index,
    supplyCostIndex: row.supply_cost_index,
    paydayTotal: row.payday_total,
  };
}

export function insertDailyLedger(db: Database.Database, ledger: DailyLedgerRow): void {
  db.prepare(
    `INSERT INTO daily_ledgers
       (game_id, day, opening_cash, sales_revenue, drinks_sold, cost_of_goods, restock_spend,
        upkeep, other_income, other_expense, closing_cash, wage_index, supply_cost_index,
        payday_total)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    ledger.gameId,
    ledger.day,
    ledger.openingCash,
    ledger.salesRevenue,
    ledger.drinksSold,
    ledger.costOfGoods,
    ledger.restockSpend,
    ledger.upkeep,
    ledger.otherIncome,
    ledger.otherExpense,
    ledger.closingCash,
    ledger.wageIndex,
    ledger.supplyCostIndex,
    ledger.paydayTotal,
  );
}

export function getDailyLedger(
  db: Database.Database,
  gameId: number,
  day: number,
): DailyLedgerRow | undefined {
  const row = db
    .prepare('SELECT * FROM daily_ledgers WHERE game_id = ? AND day = ?')
    .get(gameId, day) as DailyLedgerDbRow | undefined;
  return row ? fromDb(row) : undefined;
}

export function listDailyLedgers(db: Database.Database, gameId: number): DailyLedgerRow[] {
  return (
    db
      .prepare('SELECT * FROM daily_ledgers WHERE game_id = ? ORDER BY day')
      .all(gameId) as DailyLedgerDbRow[]
  ).map(fromDb);
}

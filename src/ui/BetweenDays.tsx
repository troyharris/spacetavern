import { useEffect, useMemo, useState } from 'react';
import type { GetGameResponse, LedgerView, MenuItemView } from '../shared/api';
import {
  MENU_PRICE_MAX,
  MENU_PRICE_MIN,
  PENDING_RESTOCK_MAX,
  PENDING_RESTOCK_MIN,
} from '../shared/constants';

// The closed-day screen (docs/12 §4): summary, company-form ledger, plan table, then
// Save Plan → Open Tavern. All rules (quotes, stock status) arrive precomputed from the server.

const CURRENCY = 'scrip';

export interface PlanLine {
  itemKey: string;
  price: number;
  restockQuantity: number;
}

interface Draft {
  price: string;
  qty: string;
}

function parseIntegerInRange(raw: string, min: number, max: number): number | null {
  if (raw.trim() === '') return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) return null;
  return value;
}

function stockGlyph(item: MenuItemView): string {
  if (item.stockStatus === 'out') return '✕ out';
  if (item.stockStatus === 'low') return `◆ low (${item.stock})`;
  return `● ${item.stock}`;
}

function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

function Ledger({ ledger, day }: { ledger: LedgerView | null; day: number }) {
  if (!ledger) {
    return (
      <section className="ledger-form" aria-label={`Day ${day} ledger`}>
        <p className="hint">No ledger was recorded for Day {day}.</p>
      </section>
    );
  }
  const outflows = [
    ['restock spend', ledger.restockSpend],
    ['upkeep', ledger.upkeep],
    ['other expense', ledger.otherExpense],
  ] as const;
  const causes = outflows.filter(([, amount]) => amount > 0);
  const inflow = ledger.salesRevenue + ledger.otherIncome;
  return (
    <section className="ledger-form" aria-label={`Day ${ledger.day} ledger`}>
      <table className="ledger-table">
        <caption>Keeper&apos;s ledger — Day {ledger.day}</caption>
        <tbody>
          <tr>
            <th scope="row">Opening cash</th>
            <td>{ledger.openingCash}</td>
          </tr>
          <tr>
            <th scope="row">
              + Sales ({ledger.drinksSold} {ledger.drinksSold === 1 ? 'drink' : 'drinks'})
            </th>
            <td>{ledger.salesRevenue}</td>
          </tr>
          <tr>
            <th scope="row">+ Other income</th>
            <td>{ledger.otherIncome}</td>
          </tr>
          <tr>
            <th scope="row">− Restock spend</th>
            <td>{ledger.restockSpend}</td>
          </tr>
          <tr>
            <th scope="row">− Upkeep</th>
            <td>{ledger.upkeep}</td>
          </tr>
          <tr>
            <th scope="row">− Other expense</th>
            <td>{ledger.otherExpense}</td>
          </tr>
          <tr className="ledger-total">
            <th scope="row">= Closing cash</th>
            <td>{ledger.closingCash}</td>
          </tr>
          <tr>
            <th scope="row">Net cash movement</th>
            <td>{signed(ledger.cashMovement)}</td>
          </tr>
        </tbody>
      </table>
      <table className="ledger-table ledger-info">
        <caption>For information only — not a further charge</caption>
        <tbody>
          <tr>
            <th scope="row">Cost of goods sold</th>
            <td>{ledger.costOfGoods}</td>
          </tr>
          <tr>
            <th scope="row">Gross margin (sales − cost of goods)</th>
            <td>{signed(ledger.grossMargin)}</td>
          </tr>
        </tbody>
      </table>
      <p className="hint">
        Cost of goods was already paid in cash when the stock arrived (restock spend), so it is not
        charged a second time.
      </p>
      {ledger.cashMovement < 0 && (
        <p className="ledger-negative" role="note">
          Cash fell by {-ledger.cashMovement} {CURRENCY}: {inflow} {CURRENCY} came in, but{' '}
          {causes.map(([label, amount]) => `${label} ${amount}`).join(', ')} went out.
        </p>
      )}
    </section>
  );
}

function InsolvencyNotice({
  insolvency,
  cash,
}: {
  insolvency: GetGameResponse['insolvency'];
  cash: number;
}) {
  if (!insolvency) return <div className="insolvency-slot" />;
  const days = insolvency.recoveryDaysRemaining;
  return (
    <section className="insolvency-notice" role="alert" aria-label="Insolvency notice">
      <h3>INSOLVENCY NOTICE</h3>
      <p>
        The tavern has been insolvent since Day {insolvency.sinceDay}. Cash on hand: {cash}{' '}
        {CURRENCY}. {days} full recovery {days === 1 ? 'day remains' : 'days remain'}: close a day
        with a nonnegative balance or the license will be revoked.
      </p>
    </section>
  );
}

function FinishedNotice({ ending }: { ending: GetGameResponse['ending'] }) {
  return (
    <section className="ending-notice" aria-label="Ending">
      <h3>THIS GAME IS FINISHED</h3>
      {ending ? (
        ending.text.split('\n\n').map((paragraph, i) => <p key={i}>{paragraph}</p>)
      ) : (
        <p>The tavern is closed for good. The records remain open for review.</p>
      )}
      <p className="hint">Read-only: no further days can be played.</p>
    </section>
  );
}

export interface BetweenDaysProps {
  data: GetGameResponse;
  busy: boolean;
  error: string | null;
  onSavePlan: (items: PlanLine[]) => Promise<boolean>;
  onOpenDay: () => void;
  onRetrySummary: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onOpenPersonnel: () => void;
}

export function BetweenDays({
  data,
  busy,
  error,
  onSavePlan,
  onOpenDay,
  onRetrySummary,
  onDirtyChange,
  onOpenPersonnel,
}: BetweenDaysProps) {
  const { menu, summary, ledger, game } = data;
  const closedDay = game.day - 1;
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(
      menu.map((m) => [m.key, { price: String(m.price), qty: String(m.pendingRestock) }]),
    ),
  );
  const [justSaved, setJustSaved] = useState(false);

  const dirty = menu.some((m) => {
    const d = drafts[m.key];
    return !d || d.price !== String(m.price) || d.qty !== String(m.pendingRestock);
  });

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const rows = useMemo(
    () =>
      menu.map((m) => {
        const d = drafts[m.key] ?? { price: String(m.price), qty: String(m.pendingRestock) };
        const price = parseIntegerInRange(d.price, MENU_PRICE_MIN, MENU_PRICE_MAX);
        const qty = parseIntegerInRange(d.qty, PENDING_RESTOCK_MIN, PENDING_RESTOCK_MAX);
        return {
          item: m,
          draft: d,
          price,
          qty,
          priceError: price === null ? `Whole number, ${MENU_PRICE_MIN}–${MENU_PRICE_MAX}.` : null,
          qtyError:
            qty === null ? `Whole number, ${PENDING_RESTOCK_MIN}–${PENDING_RESTOCK_MAX}.` : null,
        };
      }),
    [menu, drafts],
  );

  const valid = rows.every((r) => r.price !== null && r.qty !== null);
  const orderTotal = rows.reduce((sum, r) => sum + (r.qty ?? 0) * r.item.restockUnitCost, 0);
  const projectedCash = game.tavernCash - orderTotal;
  const locked = busy || !summary;

  function edit(key: string, field: keyof Draft, value: string) {
    setJustSaved(false);
    setDrafts((prev) => ({
      ...prev,
      [key]: { ...(prev[key] ?? { price: '', qty: '' }), [field]: value },
    }));
  }

  async function save() {
    if (!valid || locked) return;
    const ok = await onSavePlan(
      rows.map((r) => ({
        itemKey: r.item.key,
        price: r.price as number,
        restockQuantity: r.qty as number,
      })),
    );
    setJustSaved(ok);
  }

  return (
    <section className="day-summary between-days" aria-label="Between days">
      <h2>Close of Day {closedDay}</h2>

      {summary ? (
        <p>{summary.text}</p>
      ) : (
        <>
          <p>AI has not completed the keeper&apos;s daily log. The closed day is preserved.</p>
          <button className="primary" onClick={onRetrySummary} disabled={busy}>
            {busy ? 'Retrying…' : 'Retry Daily Summary'}
          </button>
        </>
      )}

      <Ledger ledger={ledger} day={closedDay} />

      <p>
        <button type="button" className="link-button" onClick={onOpenPersonnel}>
          Review personnel files
        </button>
      </p>

      {game.status === 'finished' ? (
        <FinishedNotice ending={data.ending} />
      ) : (
        <InsolvencyNotice insolvency={data.insolvency} cash={game.tavernCash} />
      )}

      {game.status === 'active' && (
        <form
          className="plan-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          noValidate
        >
          <table className="plan-table">
            <caption>Tomorrow&apos;s plan — prices and supply order</caption>
            <thead>
              <tr>
                <th scope="col">Drink</th>
                <th scope="col">Stock</th>
                <th scope="col">Unit cost (base / quoted)</th>
                <th scope="col">Reference price</th>
                <th scope="col">Price</th>
                <th scope="col">Margin / drink</th>
                <th scope="col">Order qty</th>
                <th scope="col">Line total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.item.key}>
                  <th scope="row">{r.item.name}</th>
                  <td className={`stock-${r.item.stockStatus}`}>{stockGlyph(r.item)}</td>
                  <td>
                    {r.item.unitCost} / {r.item.restockUnitCost}
                  </td>
                  <td>{r.item.referencePrice}</td>
                  <td>
                    <input
                      type="number"
                      inputMode="numeric"
                      step={1}
                      min={MENU_PRICE_MIN}
                      max={MENU_PRICE_MAX}
                      aria-label={`${r.item.name} price`}
                      aria-invalid={r.priceError !== null}
                      aria-describedby={r.priceError ? `err-price-${r.item.key}` : undefined}
                      value={r.draft.price}
                      disabled={locked}
                      onChange={(e) => edit(r.item.key, 'price', e.target.value)}
                    />
                    {r.priceError && (
                      <div className="field-error" id={`err-price-${r.item.key}`}>
                        {r.priceError}
                      </div>
                    )}
                  </td>
                  <td>{r.price === null ? '—' : signed(r.price - r.item.restockUnitCost)}</td>
                  <td>
                    <input
                      type="number"
                      inputMode="numeric"
                      step={1}
                      min={PENDING_RESTOCK_MIN}
                      max={PENDING_RESTOCK_MAX}
                      aria-label={`${r.item.name} order quantity`}
                      aria-invalid={r.qtyError !== null}
                      aria-describedby={r.qtyError ? `err-qty-${r.item.key}` : undefined}
                      value={r.draft.qty}
                      disabled={locked}
                      onChange={(e) => edit(r.item.key, 'qty', e.target.value)}
                    />
                    {r.qtyError && (
                      <div className="field-error" id={`err-qty-${r.item.key}`}>
                        {r.qtyError}
                      </div>
                    )}
                  </td>
                  <td>{(r.qty ?? 0) * r.item.restockUnitCost}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={7}>
                  Order total (paid on delivery)
                </th>
                <td>{orderTotal}</td>
              </tr>
              <tr>
                <th scope="row" colSpan={7}>
                  Projected cash after delivery
                </th>
                <td>{projectedCash}</td>
              </tr>
            </tfoot>
          </table>
          <p className="hint">
            Delivery is paid when the tavern opens and can take cash below zero.
          </p>

          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          <div className="plan-actions">
            <button type="submit" className="primary" disabled={locked || !dirty || !valid}>
              {busy ? 'Working…' : 'Save Plan'}
            </button>
            <button
              type="button"
              className="primary"
              onClick={onOpenDay}
              disabled={locked || dirty}
              aria-describedby={dirty ? 'open-hint' : undefined}
            >
              Open the Tavern
            </button>
            {dirty && (
              <span className="hint" id="open-hint">
                Save the plan first.
              </span>
            )}
            <span className="plan-status" role="status" aria-live="polite">
              {justSaved && !dirty ? 'Plan saved' : ''}
            </span>
          </div>
        </form>
      )}
    </section>
  );
}

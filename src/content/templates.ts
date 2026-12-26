import type { JournalPayload } from '../shared/journal.js';
import { cyclePick, pickAmbientLine } from './ambient.js';
import { CURRENCY_NAME } from './tuning.js';

// Journal type -> log-line template. Rendering happens server-side; the UI stays dumb and
// renders whatever text it's given (docs/11: ui imports shared only, no game rules client-side).

export interface RenderContext {
  seed: number;
  day: number;
  tick: number;
}

function formatClock(tick: number): string {
  // 8-tick evening, 16:00-24:00 colony time (docs/02 assumption).
  const hour = 16 + (tick - 1);
  return `${String(hour).padStart(2, '0')}:00`;
}

const DRINK_ORDER_LINES: string[] = [
  '{name} slides {price} {currency} across the bar for {item}.',
  '{name} counts out {price} {currency} and knocks back {item}.',
  '{name} taps the counter twice for {item} and pays {price} {currency}.',
  '{name} orders {item} without a word, drops {price} {currency}, drinks fast.',
  '{name} hooks a stool with one boot and puts down {price} {currency} for {item}.',
  '{name} trades {price} {currency} for {item} and takes it to the far end of the bar.',
  '{name} palms over {price} {currency}; {item} is gone in three pulls.',
  '{name} sets {price} {currency} on the wet counter and claims {item}.',
  '{name} orders {item} and pushes {price} {currency} under the rail.',
  '{name} fishes out {price} {currency} and nurses {item} beneath the bad lights.',
  '{name} leaves {price} {currency} by the till and carries {item} back to the room.',
  '{name} pays {price} {currency} for {item}, no tab and no conversation.',
  '{name} puts {price} {currency} on the bar for {item} and says nothing.',
  '{name} flicks {price} {currency} across the counter and collects {item}.',
  '{name} pays {price} {currency} for {item} and turns to watch the door.',
  '{name} counts {price} {currency} out in small coins and takes {item} to a corner.',
];

const TURNED_AWAY_LINES: string[] = [
  '{name} reaches the door, sees every seat taken, and turns back into the corridor.',
  '{name} looks over the packed room and decides against pushing in.',
  '{name} peers through the hatch at the full house and walks away.',
  '{name} finds no stool free and retreats down the passage.',
  '{name} hovers at the threshold, then gives up on the crowd.',
  '{name} gets as far as the airlock lamp before the crush turns them around.',
  '{name} counts the occupied stools, sighs, and goes back the way they came.',
  '{name} cannot find room to stand and leaves with a shrug.',
  '{name} tries the door, meets a wall of backs, and withdraws.',
  '{name} lingers in the passage, hears the din, and heads off.',
  '{name} squints into the crowded dark and decides it is not worth it tonight.',
  '{name} turns away from the full bar with a muttered word.',
  '{name} sees the last seat go and steps back from the hatch.',
  '{name} stands in the doorway until the room makes it clear there is no space.',
  '{name} shakes their head at the heaving room and leaves.',
  '{name} backs out of the crush and lets the hatch cycle shut.',
];

const STOCK_OUT_LINES: string[] = [
  '{name} asks for {item}. The empty shelf answers first.',
  '{name} orders {item}; there is none left to pour.',
  '{name} puts in for {item}, then looks hard at the bare spot behind the bar.',
  '{name} asks for {item}. The last of it is already gone.',
];

const ARRIVAL_LINES: string[] = [
  '{name} shoulders through the airlock door.',
  '{name} steps in and stamps red dust from their boots.',
  '{name} comes through with the corridor cold at their back.',
  '{name} ducks inside as the pressure door seals behind them.',
  '{name} arrives smelling faintly of machine oil and outside air.',
  '{name} slips in, pauses for the room, then heads toward the bar.',
  '{name} leans into the door and lets it thud shut behind them.',
  '{name} comes off the corridor and into the tavern light.',
  '{name} appears at the hatch, work grit still on their sleeves.',
  '{name} crosses the threshold and takes in who is here.',
  '{name} pushes in from the station passage and makes for an open stool.',
  '{name} enters under the airlock lamp and squints into the dim room.',
  '{name} edges in sideways through the crowd at the hatch.',
  '{name} comes in blinking under the tavern lamps.',
  '{name} slides through the door behind a gust of recycled air.',
  '{name} pushes into the warm noise and looks for a stool.',
];

const DEPARTURE_LINES: string[] = [
  '{name} heads out into the cold.',
  '{name} pulls their collar close and steps back into the corridor.',
  '{name} leaves by the airlock, taking a breath of warm tavern air with them.',
  '{name} pushes away from the bar and disappears into the station passage.',
  '{name} gives the room a last look, then shoulders through the hatch.',
  '{name} steps out beneath the hard white corridor lights.',
  '{name} drains what remains and makes for the airlock.',
  '{name} slips away when the pressure door cycles open.',
  '{name} gets to their feet and leaves the tavern warmth behind.',
  '{name} heads for the shaft-side corridor without ceremony.',
  '{name} gathers their things and goes back out onto the station.',
  '{name} crosses to the hatch and is gone when it seals again.',
  '{name} downs the last of it and ducks out through the hatch.',
  '{name} nods at no one in particular and leaves.',
  '{name} shoulders back into the corridor chill.',
  '{name} pays up, stands, and is swallowed by the passage.',
];

/**
 * Up to 12 colonists are seated and ids run to 25. Pools hold 16 lines. A seven-step walk
 * (coprime to 16) gives one colonist 8 distinct lines across a full evening, and any ids that
 * differ by less than 16 in the same tick get different lines; ids 16 apart (for example 1 and
 * 17) can share a line, which is accepted. The daily offset shifts the cadence on later evenings.
 * Deterministic and presentation-only (never the sim RNG).
 */
function renderRoutineEvent(
  templates: readonly string[],
  category: string,
  name: string,
  colonistId: number,
  ctx: RenderContext,
): string {
  const eventIndex = (ctx.tick - 1) * 7 + colonistId - 1;
  return cyclePick(templates, ctx.seed, category, ctx.day, eventIndex).replaceAll('{name}', name);
}

function renderDrinkOrdered(
  payload: Extract<JournalPayload, { type: 'drink_ordered' }>,
  ctx: RenderContext,
): string {
  const template = cyclePick(
    DRINK_ORDER_LINES,
    ctx.seed,
    'drink',
    ctx.day,
    (ctx.tick - 1) * 7 + payload.colonistId - 1,
  );
  return template
    .replaceAll('{name}', payload.name)
    .replaceAll('{item}', payload.itemName ?? payload.item)
    .replaceAll('{price}', String(payload.price))
    .replaceAll('{currency}', CURRENCY_NAME);
}

function renderStockOut(
  payload: Extract<JournalPayload, { type: 'stock_out' }>,
  ctx: RenderContext,
): string {
  return cyclePick(
    STOCK_OUT_LINES,
    ctx.seed,
    'stock-out',
    ctx.day,
    (ctx.tick - 1) * 7 + payload.colonistId - 1,
  )
    .replaceAll('{name}', payload.name)
    .replaceAll('{item}', payload.itemName);
}

function displayItemKey(itemKey: string): string {
  return itemKey.replaceAll('_', ' ');
}

export function renderJournalLine(payload: JournalPayload, ctx: RenderContext): string {
  switch (payload.type) {
    case 'game_created':
      return `Terminal online. ${payload.name}.`;
    case 'tick_advanced': {
      const clock = `— ${formatClock(payload.tick)} —`;
      const ambient = pickAmbientLine(ctx.seed, payload.day, payload.tick);
      return `${clock}\n${ambient}`;
    }
    case 'colonist_arrived':
      return renderRoutineEvent(ARRIVAL_LINES, 'arrival', payload.name, payload.colonistId, ctx);
    case 'colonist_departed':
      return renderRoutineEvent(
        DEPARTURE_LINES,
        'departure',
        payload.name,
        payload.colonistId,
        ctx,
      );
    case 'colonist_turned_away':
      return renderRoutineEvent(
        TURNED_AWAY_LINES,
        'turned-away',
        payload.name,
        payload.colonistId,
        ctx,
      );
    case 'drink_ordered':
      return renderDrinkOrdered(payload, ctx);
    case 'stock_out':
      return renderStockOut(payload, ctx);
    case 'menu_prices_set':
      return `Day ${payload.day} prices revised: ${payload.changes
        .map((change) => `${displayItemKey(change.itemKey)} ${change.from} → ${change.to}`)
        .join('; ')} ${CURRENCY_NAME}.`;
    case 'restock_order_set': {
      const ordered = payload.lines.filter((line) => line.quantity > 0);
      if (ordered.length === 0) return `Day ${payload.day} supply order cleared.`;
      return `Day ${payload.day} supply order set: ${ordered
        .map(
          (line) =>
            `${line.quantity} ${displayItemKey(line.itemKey)} at ${line.unitCost} each (${line.total})`,
        )
        .join('; ')} ${CURRENCY_NAME}.`;
    }
    case 'restock_arrived':
      return `Day ${payload.day} shipment received: ${payload.lines
        .map((line) => `${line.quantity} ${displayItemKey(line.itemKey)}`)
        .join('; ')}. ${payload.total} ${CURRENCY_NAME} paid.`;
    case 'day_completed':
      return `Day ${payload.day} closes out: ${payload.drinksSold} drinks poured, ${payload.revenue} ${CURRENCY_NAME} in the till.`;
    case 'day_ledger_closed':
      return `Day ${payload.day} ledger: opening cash ${payload.openingCash}; sales ${payload.salesRevenue} from ${payload.drinksSold} drinks; cost of goods ${payload.costOfGoods}; restock spend ${payload.restockSpend}; upkeep ${payload.upkeep}; other income ${payload.otherIncome}; other expense ${payload.otherExpense}; closing cash ${payload.closingCash}; wage index ${payload.wageIndex}; supply-cost index ${payload.supplyCostIndex}; payday total ${payload.paydayTotal} ${CURRENCY_NAME}.`;
    case 'insolvency_started':
      return `Day ${payload.day} closes with the till at ${payload.cash} ${CURRENCY_NAME}. The company flags the tavern insolvent: ${payload.recoveryDays} full days remain to restore a nonnegative balance.`;
    case 'insolvency_warning':
      return `Day ${payload.day} closes with the till still at ${payload.cash} ${CURRENCY_NAME}. Insolvency notice: ${payload.recoveryDays} ${payload.recoveryDays === 1 ? 'day remains' : 'days remain'} before the license is reviewed.`;
    case 'solvency_restored':
      return `Day ${payload.day} closes with ${payload.cash} ${CURRENCY_NAME} in the till. The company lifts the insolvency notice.`;
    case 'bankruptcy_declared':
      return `Day ${payload.day} closes with the till at ${payload.cash} ${CURRENCY_NAME}. The insolvency that began on Day ${payload.insolvencySinceDay} was not cured. Bankruptcy is declared.`;
    case 'wages_paid':
      return `Day ${payload.day} payday: the company pays ${payload.total} ${CURRENCY_NAME} in wages across the colony.`;
    // Successful story prose is always AI-authored (docs/09).
    case 'beat_opened':
      return payload.narration;
    case 'player_acted':
      return `> ${payload.text}`;
    case 'unprompted_action_declined':
      return `> ${payload.text}\n${payload.line}`;
    case 'unprompted_action_withdrawn':
      return 'You let it go, and the evening carries on.';
    case 'beat_resolved':
      return payload.narration;
    case 'beat_resolution_failed':
      return payload.narration;
    case 'day_summary':
      return payload.text;
    case 'day_opened':
      return `Day ${payload.day} begins.`;
    case 'cast_generated':
      return `Colony registry sealed. ${payload.colonists.length} colonists on the books.`;
    // Internal bookkeeping entries — never surfaced to the player (docs/09 unresolved, leaning:
    // never; docs/07 "evening ends without firing" is a scheduling event, not a scene). The
    // server (Chunk 6) filters these out of the player-visible log entirely rather than sending
    // blank lines; this case only keeps the switch exhaustive for callers iterating every row.
    case 'effect_applied':
    case 'effect_rejected':
    case 'validation_clamped':
    case 'memory_added':
    case 'followup_scheduled':
    case 'relationship_kind_changed':
    case 'relationship_step_refused':
    case 'offscreen_day_simulated':
    case 'cast_batch_generated':
    case 'diary_entry_added':
    case 'diary_line_rejected':
    case 'diary_compressed':
    case 'beat_created':
    case 'beat_expired':
    case 'followup_expired':
    case 'followup_consumed':
    case 'ai_task_failed':
    case 'upkeep_paid':
    case 'inventory_adjusted':
    case 'economy_shove_applied':
    case 'economy_indices_updated':
      return '';
  }
}

/** Authored in-fiction ending for a finished game (docs/06, docs/12). Never AI-generated. */
export function renderEnding(reason: 'bankruptcy', day: number): string {
  switch (reason) {
    case 'bankruptcy':
      return [
        `NOTICE OF LICENSE REVOCATION — DAY ${day}`,
        '',
        `The Colonial Commerce Office has reviewed the keeper's accounts and finds the tavern insolvent beyond the period of recovery. Its operating license is revoked, effective at the close of Day ${day}.`,
        '',
        'The taps are sealed, the stock inventoried for the company, and the door is locked behind the last patron. The regulars drift to other tables, and the room goes quiet. The keeper may review the records of the house, but the tavern will not open again.',
      ].join('\n');
  }
}

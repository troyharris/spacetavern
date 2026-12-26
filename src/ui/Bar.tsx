import { useCallback, useEffect, useRef, useState } from 'react';
import {
  actUnprompted,
  advanceGame,
  closeDay,
  getGame,
  getJournalDay,
  openDay,
  passBeat,
  pollBeat,
  respondToBeat,
  retryBeat,
  saveManagementPlan,
  withdrawAction,
} from './api';
import { BetweenDays, type PlanLine } from './BetweenDays';
import type { GetGameResponse, JournalLineView } from '../shared/api';
import { TICKS_PER_EVENING } from '../shared/constants';

const POLL_INTERVAL_MS = 800;

/** The clock label for the hour "Advance" is about to produce next (tick_advanced's own
 * rendering in content/templates.ts labels tick N as 16+(N-1); the button, shown *before* that
 * tick runs, is one step ahead of it — this is 16+tick, not 16+(tick-1)). */
function nextHourClock(tick: number): string {
  const hour = 16 + tick;
  return `${String(hour).padStart(2, '0')}:00`;
}

function aiStatusLabel(status: GetGameResponse['game']['aiStatus']): string {
  if (status === 'ok') return 'AI: ok';
  return 'AI: retry needed';
}

export function Bar({
  gameId,
  onExit,
  onOpenPersonnel,
}: {
  gameId: number;
  onExit: () => void;
  onOpenPersonnel: (colonistId: number | null) => void;
}) {
  const [data, setData] = useState<GetGameResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inputText, setInputText] = useState('');
  const [planDirty, setPlanDirty] = useState(false);
  // "Earlier days" (docs/12): the server sends only today and yesterday; older lines are fetched
  // a day at a time and kept apart so a refresh never discards them.
  const [earlier, setEarlier] = useState<JournalLineView[]>([]);
  const [earlierFloor, setEarlierFloor] = useState<number | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const logEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(async () => {
    try {
      const fresh = await getGame(gameId);
      setData(fresh);
      setError(null);
    } catch {
      setError('Could not reach the terminal.');
    }
  }, [gameId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: 'end' });
  }, [data?.journal.length]);

  // The room holds its breath: poll while a beat is narrating or resolving in the background
  // (docs/11 tick protocol — narration proceeds async and lands via poll).
  useEffect(() => {
    const pending = data?.pendingBeat;
    if (
      !pending ||
      (pending.status !== 'narrating' &&
        pending.status !== 'resolving' &&
        pending.status !== 'closing')
    )
      return;
    const interval = setInterval(() => {
      pollBeat(gameId)
        .then((polled) => {
          if (!polled.pendingBeat || polled.pendingBeat.status !== pending.status) {
            void refresh();
          }
        })
        .catch(() => {
          /* transient — keep polling */
        });
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [gameId, data?.pendingBeat?.status, refresh]);

  useEffect(() => {
    if (data?.pendingBeat?.status === 'awaiting_input') {
      setInputText((current) => current || data.pendingBeat?.playerInput || '');
      inputRef.current?.focus();
    }
  }, [data?.pendingBeat?.playerInput, data?.pendingBeat?.status]);

  const windowFloor = data ? Math.max(1, data.game.day - 1) : 1;
  const floorDay = Math.min(earlierFloor ?? windowFloor, windowFloor);

  async function handleEarlier() {
    if (loadingEarlier || floorDay <= 1) return;
    const target = floorDay - 1;
    setLoadingEarlier(true);
    try {
      const res = await getJournalDay(gameId, target);
      setEarlier((prev) => [...res.journal, ...prev]);
      setEarlierFloor(target);
    } catch {
      setError('Could not fetch earlier days.');
    } finally {
      setLoadingEarlier(false);
    }
  }

  async function handleAdvance() {
    if (busy || !data) return;
    setBusy(true);
    setError(null);
    try {
      const result = await advanceGame(gameId);
      // The response carries only this tick's new lines (docs/12: the log is the game) — append
      // rather than replace, or every advance would wipe the evening's history from view.
      setData((prev) =>
        prev ? { ...prev, ...result, journal: [...prev.journal, ...result.journal] } : prev,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'The terminal did not respond. Try advancing again.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRespond() {
    const text = inputText.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    try {
      await respondToBeat(gameId, text);
      setInputText('');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send that.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAct() {
    const text = inputText.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    try {
      await actUnprompted(gameId, text);
      setInputText('');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not do that.');
    } finally {
      setBusy(false);
    }
  }

  async function handleWithdraw() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await withdrawAction(gameId);
      setInputText('');
      await refresh();
    } catch {
      setError('Could not withdraw that.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRetryBeat() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await retryBeat(gameId);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not retry AI narration.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePass() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await passBeat(gameId);
      await refresh();
    } catch {
      setError('Could not let the moment pass.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCloseDay() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await closeDay(gameId);
      await refresh();
    } catch (err) {
      setError(
        err instanceof Error && err.message === 'ai_unavailable'
          ? 'AI did not return a daily summary. The closed day is preserved; retry when ready.'
          : 'Could not close the day.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenDay() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await openDay(gameId);
      await refresh();
    } catch {
      setError('Could not open the tavern.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePlan(items: PlanLine[]): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      await saveManagementPlan(gameId, items);
      await refresh();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the plan.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  const awaitingInput = data?.pendingBeat?.status === 'awaiting_input';
  const openingFailed =
    data?.pendingBeat?.status === 'opening_failed' ||
    data?.pendingBeat?.status === 'closing_failed';
  const beatInFlight =
    data?.pendingBeat?.status === 'narrating' ||
    data?.pendingBeat?.status === 'resolving' ||
    data?.pendingBeat?.status === 'closing';
  // An open intervention window does not block the evening: typing steps in, Advance lets the
  // hour pass (docs/07). No meter or countdown.
  const windowOpen = data?.pendingBeat?.status === 'window_open';
  const beatPending = !!data?.pendingBeat && !windowOpen;
  const eveningOver =
    !!data && data.game.phase === 'evening' && data.game.tick >= TICKS_PER_EVENING;

  // Unprompted actions (docs/08): typing is open whenever no beat is live during the evening.
  // No counter or meter is shown; past the soft cap the game answers in fiction.
  const canAct =
    !!data &&
    data.game.status === 'active' &&
    data.game.phase === 'evening' &&
    !eveningOver &&
    !beatPending;
  const awaitingUnprompted = awaitingInput && !!data?.pendingBeat?.unprompted;
  const canType = awaitingInput || canAct;

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      // Focused controls and the plan form own their own keys; the hotkey must not double-fire.
      const ownsKeys =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'BUTTON' ||
        target?.tagName === 'SELECT' ||
        !!target?.closest?.('.plan-form');
      if (ownsKeys || awaitingInput || beatInFlight || busy) return;
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        if (data?.game.phase === 'closed') {
          if (!data.summary) void handleCloseDay();
          else if (data.game.status === 'active' && !planDirty) void handleOpenDay();
        } else if (eveningOver) void handleCloseDay();
        else void handleAdvance();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const elsewhere = data ? data.colonists.filter((c) => !c.present).length : 0;
  const currentIds = new Set(data?.journal.map((l) => l.id));

  if (!data) {
    return <div className="tavern-loading">{error ?? 'Connecting to the terminal…'}</div>;
  }

  return (
    <div className="tavern">
      <header className="tavern-header">
        <button className="link-button" onClick={onExit}>
          ← Games
        </button>
        <button className="link-button" onClick={() => onOpenPersonnel(null)}>
          Personnel files
        </button>
        <span>{data.game.name}</span>
        <span>Day {data.game.day}</span>
        <span className="cash-chip">Cash {data.game.tavernCash}</span>
        {data.menu
          .filter((m) => m.stockStatus !== 'ok')
          .map((m) => (
            <span key={m.key} className={`stock-chip stock-chip--${m.stockStatus}`}>
              {m.stockStatus === 'out' ? `✕ ${m.name} out` : `◆ ${m.name} low (${m.stock})`}
            </span>
          ))}
        <span className={`ai-chip ai-chip--${data.game.aiStatus}`}>
          {aiStatusLabel(data.game.aiStatus)}
        </span>
      </header>
      <main className="tavern-main">
        <section className="evening-log" aria-label="Evening log">
          {floorDay > 1 && (
            <button
              className="link-button earlier-days"
              onClick={() => void handleEarlier()}
              disabled={loadingEarlier}
            >
              {loadingEarlier ? 'Retrieving…' : 'Earlier days'}
            </button>
          )}
          {[...earlier.filter((l) => !currentIds.has(l.id)), ...data.journal].map((line) => (
            <p key={line.id} className={`log-line log-line--${line.type}`}>
              {line.text}
            </p>
          ))}
          {beatInFlight && <p className="log-line log-line--pending">The room holds its breath…</p>}
          <div ref={logEndRef} />
        </section>
        <aside className="room-panel" aria-label="Who's here">
          <h2>The Room</h2>
          <ul>
            {data.colonists
              .filter((c) => c.present)
              .map((c) => (
                <li key={c.id} className="present">
                  <button
                    className="link-button colonist-name"
                    onClick={() => onOpenPersonnel(c.id)}
                  >
                    {c.name}
                  </button>
                  <span className="colonist-glimpse"> — {c.glimpse}</span>
                </li>
              ))}
          </ul>
          {elsewhere > 0 && (
            <p className="room-elsewhere">
              {elsewhere} {elsewhere === 1 ? 'other' : 'others'} elsewhere on the station
            </p>
          )}
        </aside>
      </main>

      {data.game.phase === 'closed' && (
        <BetweenDays
          data={data}
          busy={busy}
          error={error}
          onSavePlan={handleSavePlan}
          onOpenDay={() => void handleOpenDay()}
          onRetrySummary={() => void handleCloseDay()}
          onDirtyChange={setPlanDirty}
          onOpenPersonnel={() => onOpenPersonnel(null)}
        />
      )}

      {data.game.phase === 'evening' && (
        <footer className="tavern-footer">
          {error && <div className="error">{error}</div>}
          <div className="input-bar">
            {awaitingUnprompted && (
              <div className="input-prompt">&gt; THAT DID NOT RESOLVE — TRY AGAIN OR WITHDRAW</div>
            )}
            {awaitingInput && !awaitingUnprompted && (
              <>
                <div className="input-prompt">
                  &gt; {(data.pendingBeat?.colonistName ?? 'SOMEONE').toUpperCase()} IS WAITING —
                </div>
                <div className="input-help" id="response-format-help">
                  Describe what you say or do—or both. No special format.
                </div>
              </>
            )}
            {openingFailed && (
              <div className="input-prompt">AI NARRATION FAILED — THIS MOMENT IS PRESERVED</div>
            )}
            <input
              ref={inputRef}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                if (awaitingInput) {
                  e.preventDefault();
                  void handleRespond();
                } else if (canAct) {
                  e.preventDefault();
                  void handleAct();
                }
              }}
              maxLength={500}
              disabled={!canType || busy}
              aria-label="Say or do something"
              aria-describedby={
                awaitingInput && !awaitingUnprompted ? 'response-format-help' : undefined
              }
              placeholder={
                awaitingInput && !awaitingUnprompted
                  ? 'Write your response in plain language…'
                  : windowOpen
                    ? 'Step in — or let the hour pass…'
                    : canType
                      ? 'Say or do something…'
                      : beatInFlight
                        ? 'The room waits…'
                        : 'Nothing to say right now.'
              }
            />
            {canAct && (
              <div className="input-bar-actions">
                <button onClick={() => void handleAct()} disabled={!inputText.trim() || busy}>
                  Do it
                </button>
              </div>
            )}
            {awaitingInput && (
              <div className="input-bar-actions">
                <button onClick={() => void handleRespond()} disabled={!inputText.trim() || busy}>
                  Respond
                </button>
                {awaitingUnprompted ? (
                  <button onClick={() => void handleWithdraw()} disabled={busy}>
                    Withdraw
                  </button>
                ) : (
                  <button onClick={() => void handlePass()} disabled={busy}>
                    Let it pass
                  </button>
                )}
              </div>
            )}
            {openingFailed && (
              <div className="input-bar-actions">
                <button onClick={() => void handleRetryBeat()} disabled={busy}>
                  Retry narration
                </button>
              </div>
            )}
          </div>
          <button
            className="advance-button"
            onClick={() => void (eveningOver ? handleCloseDay() : handleAdvance())}
            disabled={busy || beatPending}
          >
            {busy
              ? 'Working…'
              : eveningOver
                ? 'Close the Tavern'
                : `Advance Hour — ${nextHourClock(data.game.tick)}`}
          </button>
        </footer>
      )}
    </div>
  );
}

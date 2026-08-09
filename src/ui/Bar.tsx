import { useCallback, useEffect, useRef, useState } from 'react';
import {
  advanceGame,
  closeDay,
  getGame,
  openDay,
  passBeat,
  pollBeat,
  respondToBeat,
  retryBeat,
} from './api';
import type { GetGameResponse } from '../shared/api';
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

export function Bar({ gameId, onExit }: { gameId: number; onExit: () => void }) {
  const [data, setData] = useState<GetGameResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inputText, setInputText] = useState('');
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
    if (!pending || (pending.status !== 'narrating' && pending.status !== 'resolving')) return;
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

  async function handleAdvance() {
    if (busy || !data) return;
    setBusy(true);
    setError(null);
    try {
      const result = await advanceGame(gameId);
      // The response carries only this tick's new lines (docs/12: the log is the game) — append
      // rather than replace, or every advance would wipe the evening's history from view.
      setData((prev) =>
        prev
          ? { ...result, journal: [...prev.journal, ...result.journal], summary: prev.summary }
          : { ...result, summary: null },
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

  const awaitingInput = data?.pendingBeat?.status === 'awaiting_input';
  const openingFailed = data?.pendingBeat?.status === 'opening_failed';
  const beatInFlight =
    data?.pendingBeat?.status === 'narrating' || data?.pendingBeat?.status === 'resolving';
  const beatPending = !!data?.pendingBeat;
  const eveningOver =
    !!data && data.game.phase === 'evening' && data.game.tick >= TICKS_PER_EVENING;

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const isTyping = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';
      if (isTyping || awaitingInput || beatInFlight || busy) return;
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        if (data?.game.phase === 'closed') {
          if (data.summary) void handleOpenDay();
          else void handleCloseDay();
        } else if (eveningOver) void handleCloseDay();
        else void handleAdvance();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!data) {
    return <div className="tavern-loading">{error ?? 'Connecting to the terminal…'}</div>;
  }

  return (
    <div className="tavern">
      <header className="tavern-header">
        <button className="link-button" onClick={onExit}>
          ← Games
        </button>
        <span>{data.game.name}</span>
        <span>Day {data.game.day}</span>
        <span className={`ai-chip ai-chip--${data.game.aiStatus}`}>
          {aiStatusLabel(data.game.aiStatus)}
        </span>
      </header>
      <main className="tavern-main">
        <section className="evening-log" aria-label="Evening log">
          {data.journal.map((line) => (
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
            {data.colonists.map((c) => (
              <li key={c.id} className={c.present ? 'present' : 'absent'}>
                <span className="colonist-name">{c.name}</span>
                {c.present && <span className="colonist-glimpse"> — {c.glimpse}</span>}
              </li>
            ))}
          </ul>
        </aside>
      </main>

      {data.game.phase === 'closed' && (
        <section className="day-summary">
          <h2>Ledger — Day {data.summary?.day ?? data.game.day - 1}</h2>
          {data.summary ? (
            <>
              <p>{data.summary.text}</p>
              <button className="primary" onClick={() => void handleOpenDay()} disabled={busy}>
                {busy ? 'Opening…' : 'Open the Tavern'}
              </button>
            </>
          ) : (
            <>
              <p>AI has not completed the keeper's daily log. The closed day is preserved.</p>
              {error && <div className="error">{error}</div>}
              <button className="primary" onClick={() => void handleCloseDay()} disabled={busy}>
                {busy ? 'Retrying…' : 'Retry Daily Summary'}
              </button>
            </>
          )}
        </section>
      )}

      {data.game.phase === 'evening' && (
        <footer className="tavern-footer">
          {error && <div className="error">{error}</div>}
          <div className="input-bar">
            {awaitingInput && (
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
                if (e.key === 'Enter' && awaitingInput) {
                  e.preventDefault();
                  void handleRespond();
                }
              }}
              maxLength={500}
              disabled={!awaitingInput || busy}
              aria-describedby={awaitingInput ? 'response-format-help' : undefined}
              placeholder={
                awaitingInput
                  ? 'Write your response in plain language…'
                  : beatInFlight
                    ? 'The room waits…'
                    : 'Nothing to say right now.'
              }
            />
            {awaitingInput && (
              <div className="input-bar-actions">
                <button onClick={() => void handleRespond()} disabled={!inputText.trim() || busy}>
                  Respond
                </button>
                <button onClick={() => void handlePass()} disabled={busy}>
                  Let it pass
                </button>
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

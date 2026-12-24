import { useEffect, useRef, useState } from 'react';
import type { SetupResponse } from '../shared/api';
import { getSetup, retrySetup } from './api';

const POLL_MS = 800;

// Cast-generation progress (docs/12, docs/09 Contract 8): polls GET /setup, shows the batch in
// progress, offers an explicit Retry when a batch failed, and routes to the Bar once active.
export function Generating({
  gameId,
  onReady,
  onExit,
}: {
  gameId: number;
  onReady: () => void;
  onExit: () => void;
}) {
  const [progress, setProgress] = useState<SetupResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const readyRef = useRef(onReady);
  readyRef.current = onReady;

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll() {
      try {
        const next = await getSetup(gameId);
        if (cancelled) return;
        setError(null);
        setProgress(next);
        if (next.status !== 'generating') {
          readyRef.current();
          return;
        }
      } catch {
        if (cancelled) return;
        setError('Lost contact with the terminal. Still trying…');
      }
      timer = setTimeout(() => void poll(), POLL_MS);
    }

    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [gameId]);

  async function handleRetry() {
    if (retrying) return;
    setRetrying(true);
    try {
      await retrySetup(gameId);
      setProgress((p) => (p ? { ...p, failed: false } : p));
    } catch {
      setError('Could not retry registration.');
    } finally {
      setRetrying(false);
    }
  }

  const batch = progress ? Math.min(progress.completedBatches + 1, progress.totalBatches) : 1;
  const total = progress?.totalBatches ?? 5;
  const failed = progress?.failed ?? false;

  return (
    <div className="screen">
      <header className="screen-header">
        <span>COLONY REGISTRY</span>
      </header>
      <main className="screen-body generating-body">
        <p role="status" aria-live="polite" className="generating-status">
          {failed
            ? `Registration stalled at batch ${batch} of ${total}.`
            : `Registering colonists… batch ${batch} of ${total}`}
        </p>
        <progress
          className="generating-progress"
          max={total}
          value={progress?.completedBatches ?? 0}
          aria-label="Colonist registration progress"
        />
        {failed && (
          <div className="error" role="alert">
            The registry could not be completed. Nothing is lost; try this batch again.
          </div>
        )}
        {error && !failed && <div className="error">{error}</div>}
        <div className="new-game-actions">
          <button type="button" onClick={onExit}>
            Games list
          </button>
          {failed && (
            <button
              type="button"
              className="primary"
              onClick={() => void handleRetry()}
              disabled={retrying}
            >
              {retrying ? 'Retrying…' : 'Retry registration'}
            </button>
          )}
        </div>
      </main>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { advanceResponse, getGameResponse, type GetGameResponse } from '../shared/api';

// ui/ imports src/shared only — no game rules duplicated client-side (docs/11). Responses are
// re-validated with the same zod schemas the server used, so the boundary is checked on both ends.
type GameData = GetGameResponse;

function formatClock(tick: number): string {
  // Cosmetic only — the authoritative text for each tick already arrives in the journal.
  if (tick <= 0) return '16:00';
  const hour = 16 + (tick - 1);
  return `${String(hour).padStart(2, '0')}:00`;
}

export function App() {
  const [data, setData] = useState<GameData | null>(null);
  const [advancing, setAdvancing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    fetch('/api/game')
      .then((res) => res.json())
      .then((body: unknown) => setData(getGameResponse.parse(body)))
      .catch(() => setError('Could not reach the terminal.'));
  }, []);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: 'end' });
  }, [data?.journal.length]);

  async function handleAdvance() {
    if (advancing) return;
    setAdvancing(true);
    setError(null);
    try {
      const res = await fetch('/api/game/advance', { method: 'POST' });
      if (!res.ok) throw new Error(`advance failed: ${res.status}`);
      const body = advanceResponse.parse(await res.json());
      setData((prev) =>
        prev
          ? { game: body.game, colonists: body.colonists, journal: [...prev.journal, ...body.journal] }
          : body,
      );
    } catch {
      setError('The moment slips past — the terminal did not respond.');
    } finally {
      setAdvancing(false);
    }
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        void handleAdvance();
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
        <span>{data.game.name}</span>
        <span>Day {data.game.day}</span>
      </header>
      <main className="tavern-main">
        <section className="evening-log" aria-label="Evening log">
          {data.journal.map((line) => (
            <p key={line.id} className={`log-line log-line--${line.type}`}>
              {line.text}
            </p>
          ))}
          <div ref={logEndRef} />
        </section>
        <aside className="room-panel" aria-label="Who's here">
          <h2>The Room</h2>
          <ul>
            {data.colonists.map((c) => (
              <li key={c.id} className={c.present ? 'present' : 'absent'}>
                {c.name} — {c.present ? 'here' : 'away'}
              </li>
            ))}
          </ul>
        </aside>
      </main>
      <footer className="tavern-footer">
        {error && <div className="error">{error}</div>}
        <button onClick={() => void handleAdvance()} disabled={advancing}>
          {advancing ? 'Advancing…' : `Advance Hour — ${formatClock(data.game.tick)}`}
        </button>
      </footer>
    </div>
  );
}

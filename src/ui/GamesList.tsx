import { useEffect, useState } from 'react';
import { listGames } from './api';
import type { GameStatusView, ListGamesResponse } from '../shared/api';

export function GamesList({
  onSelect,
  onNewGame,
}: {
  onSelect: (id: number, status: GameStatusView) => void;
  onNewGame: () => void;
}) {
  const [data, setData] = useState<ListGamesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listGames()
      .then(setData)
      .catch(() => setError('Could not reach the terminal.'));
  }, []);

  return (
    <div className="screen">
      <header className="screen-header">
        <span>SPACE TAVERN — TERMINAL</span>
      </header>
      <main className="screen-body games-list-body">
        {error && <div className="error">{error}</div>}
        {!data && !error && <p className="hint">Connecting…</p>}
        {data && data.games.length === 0 && (
          <p className="hint">No games on file yet. Open the tavern.</p>
        )}
        {data && data.games.length > 0 && (
          <ul className="games-list-items">
            {data.games.map((g) => (
              <li key={g.id}>
                <button
                  className={`games-list-item${g.status === 'finished' ? ' games-list-item--finished' : ''}`}
                  onClick={() => onSelect(g.id, g.status)}
                >
                  <span>
                    {g.name}
                    {g.status === 'finished' && <span className="finished-badge"> [FINISHED]</span>}
                    {g.status === 'generating' && (
                      <span className="generating-badge"> [GENERATING]</span>
                    )}
                  </span>
                  <span className="games-list-item-meta">
                    {g.playerName} · Day {g.day}
                    {g.status === 'finished'
                      ? ' · license revoked · read-only'
                      : g.status === 'generating'
                        ? ' · registering colonists'
                        : g.phase === 'closed'
                          ? ' · between days'
                          : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <button className="primary" onClick={onNewGame}>
          New Game
        </button>
      </main>
    </div>
  );
}

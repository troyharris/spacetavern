import { useState } from 'react';
import { Bar } from './Bar';
import { GamesList } from './GamesList';
import { NewGame } from './NewGame';

// ui/ imports src/shared only — no game rules duplicated client-side (docs/11). No router
// dependency (no new deps per plan): a simple screen union is enough for this app's shape
// (docs/12: "one screen, one verb").

type Screen = { kind: 'games-list' } | { kind: 'new-game' } | { kind: 'bar'; gameId: number };

export function App() {
  const [screen, setScreen] = useState<Screen>({ kind: 'games-list' });

  if (screen.kind === 'games-list') {
    return (
      <GamesList
        onSelect={(gameId) => setScreen({ kind: 'bar', gameId })}
        onNewGame={() => setScreen({ kind: 'new-game' })}
      />
    );
  }

  if (screen.kind === 'new-game') {
    return (
      <NewGame
        onCreated={(gameId) => setScreen({ kind: 'bar', gameId })}
        onCancel={() => setScreen({ kind: 'games-list' })}
      />
    );
  }

  return <Bar gameId={screen.gameId} onExit={() => setScreen({ kind: 'games-list' })} />;
}

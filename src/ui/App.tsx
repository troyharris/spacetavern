import { useEffect, useState } from 'react';
import { Bar } from './Bar';
import { GamesList } from './GamesList';
import { Generating } from './Generating';
import { NewGame } from './NewGame';
import { Personnel } from './Personnel';

// ui/ imports src/shared only — no game rules duplicated client-side (docs/11). No router
// dependency (no new deps per plan): a simple screen union is enough for this app's shape
// (docs/12: "one screen, one verb").

type Screen =
  | { kind: 'games-list' }
  | { kind: 'new-game' }
  | { kind: 'generating'; gameId: number }
  | { kind: 'bar'; gameId: number }
  | { kind: 'personnel'; gameId: number; colonistId: number | null };

// A refresh keeps you on the Bar or in a personnel file rather than dumping you at the games
// list. Only those two screens persist; anything else (setup, forms) restarts from the list.
const STORAGE_KEY = 'space-tavern.screen';

function loadScreen(): Screen {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
    if (raw && typeof raw === 'object') {
      const r = raw as Record<string, unknown>;
      if (typeof r['gameId'] === 'number') {
        if (r['kind'] === 'bar') return { kind: 'bar', gameId: r['gameId'] };
        if (r['kind'] === 'personnel') {
          return {
            kind: 'personnel',
            gameId: r['gameId'],
            colonistId: typeof r['colonistId'] === 'number' ? r['colonistId'] : null,
          };
        }
      }
    }
  } catch {
    // fall through to the games list
  }
  return { kind: 'games-list' };
}

export function App() {
  const [screen, setScreen] = useState<Screen>(loadScreen);

  useEffect(() => {
    try {
      if (screen.kind === 'bar' || screen.kind === 'personnel') {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(screen));
      } else {
        sessionStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // storage unavailable: refresh simply returns to the list
    }
  }, [screen]);

  if (screen.kind === 'games-list') {
    return (
      <GamesList
        onSelect={(gameId, status) =>
          setScreen(
            status === 'generating' ? { kind: 'generating', gameId } : { kind: 'bar', gameId },
          )
        }
        onNewGame={() => setScreen({ kind: 'new-game' })}
      />
    );
  }

  if (screen.kind === 'new-game') {
    return (
      <NewGame
        onCreated={(gameId) => setScreen({ kind: 'generating', gameId })}
        onCancel={() => setScreen({ kind: 'games-list' })}
      />
    );
  }

  if (screen.kind === 'generating') {
    return (
      <Generating
        gameId={screen.gameId}
        onReady={() => setScreen({ kind: 'bar', gameId: screen.gameId })}
        onExit={() => setScreen({ kind: 'games-list' })}
      />
    );
  }

  if (screen.kind === 'personnel') {
    return (
      <Personnel
        gameId={screen.gameId}
        initialColonistId={screen.colonistId}
        onClose={() => setScreen({ kind: 'bar', gameId: screen.gameId })}
      />
    );
  }

  return (
    <Bar
      gameId={screen.gameId}
      onExit={() => setScreen({ kind: 'games-list' })}
      onOpenPersonnel={(colonistId) =>
        setScreen({ kind: 'personnel', gameId: screen.gameId, colonistId })
      }
    />
  );
}

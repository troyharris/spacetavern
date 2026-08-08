import { useState } from 'react';
import { createGame } from './api';

export function NewGame({
  onCreated,
  onCancel,
}: {
  onCreated: (id: number) => void;
  onCancel: () => void;
}) {
  const [playerName, setPlayerName] = useState('');
  const [backstory, setBackstory] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = playerName.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const { id } = await createGame({ playerName: trimmed, backstory: backstory.trim() });
      onCreated(id);
    } catch {
      setError('Could not start a new game.');
      setSubmitting(false);
    }
  }

  return (
    <div className="screen">
      <header className="screen-header">
        <span>NEW GAME</span>
      </header>
      <form className="screen-body new-game-form" onSubmit={(e) => void handleSubmit(e)}>
        <label>
          Your name
          <input
            value={playerName}
            onChange={(e) => setPlayerName(e.target.value)}
            maxLength={60}
            autoFocus
            placeholder="What do they call you?"
          />
        </label>
        <label>
          Backstory (optional — write your own)
          <textarea
            value={backstory}
            onChange={(e) => setBackstory(e.target.value)}
            maxLength={2000}
            rows={6}
            placeholder="How did you end up running a bar on this rock?"
          />
        </label>
        {error && <div className="error">{error}</div>}
        <div className="new-game-actions">
          <button type="button" onClick={onCancel} disabled={submitting}>
            Back
          </button>
          <button type="submit" className="primary" disabled={!playerName.trim() || submitting}>
            {submitting ? 'Opening the tavern…' : 'Open the Tavern'}
          </button>
        </div>
      </form>
    </div>
  );
}

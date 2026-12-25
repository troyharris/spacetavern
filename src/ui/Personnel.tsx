import { useEffect, useRef, useState } from 'react';
import type { PersonnelColonistView } from '../shared/api';
import { getPersonnel } from './api';

// Personnel files (docs/12, Phase 3 Contract 11): a roster and a per-colonist file. Words only —
// the server never sends cash, mood/affinity numbers, memories, or diary text, so nothing hidden
// can render here. Keyboard-first: Escape leaves to the previous screen.

function lastSeenText(c: PersonnelColonistView): string {
  if (c.present) return 'In the tavern now';
  return c.lastSeenDay === null ? 'Not yet seen at the tavern' : `Day ${c.lastSeenDay}`;
}

function PersonnelFile({ c }: { c: PersonnelColonistView }) {
  return (
    <article className="personnel-file" aria-label={`Personnel file: ${c.name}`}>
      <div className="portrait-slot" role="img" aria-label="No portrait on file">
        NO IMAGE ON FILE
      </div>
      <dl className="personnel-facts">
        <dt>Name</dt>
        <dd>{c.name}</dd>
        <dt>Age</dt>
        <dd>{c.age}</dd>
        <dt>Pronouns</dt>
        <dd>{c.pronouns}</dd>
        <dt>Job</dt>
        <dd>{c.job}</dd>
        <dt>Status</dt>
        <dd>{c.status}</dd>
        <dt>Traits</dt>
        <dd>{c.traits.length > 0 ? c.traits.join(', ') : '—'}</dd>
        <dt>Mood</dt>
        <dd>{c.moodWord}</dd>
        <dt>Toward you</dt>
        <dd>
          {c.relationshipToKeeper.kind}; {c.relationshipToKeeper.word}
        </dd>
        <dt>Last seen</dt>
        <dd>{lastSeenText(c)}</dd>
      </dl>
      <h3>Bio</h3>
      <ul className="personnel-bio">
        {c.bioFacts.map((fact, i) => (
          <li key={i}>{fact}</li>
        ))}
      </ul>
      <h3>Backstory</h3>
      <p className="personnel-backstory">{c.backstory}</p>
    </article>
  );
}

export function Personnel({
  gameId,
  initialColonistId,
  onClose,
}: {
  gameId: number;
  initialColonistId: number | null;
  onClose: () => void;
}) {
  const [colonists, setColonists] = useState<PersonnelColonistView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(initialColonistId);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    let cancelled = false;
    getPersonnel(gameId)
      .then((res) => {
        if (!cancelled) setColonists(res.colonists);
      })
      .catch(() => {
        if (!cancelled) setError('Could not open the personnel files.');
      });
    return () => {
      cancelled = true;
    };
  }, [gameId]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Move focus to the heading whenever the view switches, so keyboard users start at the top.
  useEffect(() => {
    headingRef.current?.focus();
  }, [selectedId, colonists !== null]);

  const selected = colonists?.find((c) => c.id === selectedId) ?? null;

  return (
    <div className="screen personnel">
      <header className="personnel-header">
        {selected ? (
          <button className="link-button" onClick={() => setSelectedId(null)}>
            ← Roster
          </button>
        ) : (
          <button className="link-button" onClick={onClose}>
            ← Back (Esc)
          </button>
        )}
        <h2 ref={headingRef} tabIndex={-1}>
          {selected ? selected.name : 'Personnel files'}
        </h2>
        {selected && (
          <button className="link-button" onClick={onClose}>
            Close (Esc)
          </button>
        )}
      </header>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {!colonists && !error && <p className="hint">Retrieving files…</p>}
      {colonists && selected && <PersonnelFile c={selected} />}
      {colonists && !selected && (
        <ul className="personnel-list">
          {colonists.map((c) => (
            <li key={c.id}>
              <button className="personnel-row" onClick={() => setSelectedId(c.id)}>
                <span className="personnel-row-name">{c.name}</span>
                <span className="personnel-row-meta">
                  {c.job} · {c.present ? 'here now' : 'elsewhere'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

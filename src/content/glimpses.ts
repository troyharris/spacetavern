// Room-panel "glimpse" lines (docs/12): a one-line state read on a present colonist, e.g.
// "third drink, quiet tonight". Rendered server-side from mood/intoxication buckets — the UI
// stays dumb (docs/11: ui imports shared only).

const INTOXICATION_WORDS = [
  'stone sober',
  'one drink in',
  'a couple drinks in',
  'getting loose',
  'well on their way',
  'wrecked',
];

export function moodWord(mood: number): string {
  if (mood >= 60) return 'in great spirits';
  if (mood >= 20) return 'in good spirits';
  if (mood >= -20) return 'even-keeled';
  if (mood >= -60) return 'in a foul mood';
  return 'in a dark place';
}

export function renderGlimpse(input: { mood: number; intoxication: number }): string {
  const intox =
    INTOXICATION_WORDS[Math.min(Math.max(input.intoxication, 0), INTOXICATION_WORDS.length - 1)] ??
    'stone sober';
  return `${intox}, ${moodWord(input.mood)}`;
}

/** Personnel-file word for a colonist's affinity toward the keeper (docs/12). Words only: the
 * number never leaves the server. Thresholds match the beat brief's hot-context wording. */
export function affinityWord(affinity: number): string {
  if (affinity >= 40) return 'warm toward you';
  if (affinity <= -40) return 'cold toward you';
  return 'neutral toward you';
}

/** Personnel-file word for a relationship kind (docs/05, docs/12). Empty when the kind has no word. */
export function kindWord(kind: string): string {
  switch (kind) {
    case 'friends':
      return 'a friend';
    case 'rivals':
      return 'no friend of yours';
    case 'lovers':
      return 'your lover';
    case 'partners':
      return 'your partner';
    case 'estranged':
      return 'estranged from you';
    default:
      return '';
  }
}

/**
 * The word shown beside a colonist's kind on the personnel file: the romance kinds speak for
 * themselves; every other kind keeps the Phase 3 affinity wording (no number leaves the server).
 */
export function relationshipWord(kind: string, affinity: number): string {
  return kind === 'lovers' || kind === 'partners' || kind === 'estranged'
    ? kindWord(kind)
    : affinityWord(affinity);
}

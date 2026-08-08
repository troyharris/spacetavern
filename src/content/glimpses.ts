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

function moodWord(mood: number): string {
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

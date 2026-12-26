import { DIARY_KEEP_RECENT_WORDS, DIARY_MAX_WORDS } from '../content/tuning.js';
import { WORLD_BIBLE } from '../content/world-bible.js';
import { DIARY_LINE_MAX_CHARS, DIARY_OPENING_MAX_CHARS } from '../shared/effects.js';
import type { JournalPayload } from '../shared/journal.js';
import { PROMPT_BUDGET_CHARS } from './budget.js';

// Diaries (docs/09 Contract 6, docs/05 warm tier). Pure narrator logic: who gets a nightly line,
// how the daily_summary response is parsed and audited, when a diary overflows, how a compression
// request is split, and how its response is applied. No I/O; the orchestrator persists the results.
// Diaries are private prompt context and never appear in any player-facing view.

export interface DiaryColonistRef {
  id: number;
  name: string;
}

export interface DiaryEntryText {
  day: number;
  text: string;
}

export interface DiaryState {
  opening: string;
  entries: DiaryEntryText[];
  compressedThroughDay: number;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed === '' ? 0 : trimmed.split(/\s+/).length;
}

export function diaryWordCount(diary: { opening: string; entries: DiaryEntryText[] }): number {
  return countWords(diary.opening) + diary.entries.reduce((n, e) => n + countWords(e.text), 0);
}

export function diaryOverflows(diary: { opening: string; entries: DiaryEntryText[] }): boolean {
  return diaryWordCount(diary) > DIARY_MAX_WORDS;
}

// ---------------------------------------------------------------------------------------------
// Eligibility
// ---------------------------------------------------------------------------------------------

/**
 * Everyone with activity in the day's journal rows: arrived, turned away, ordered, stock_out, beat
 * participant (`beat_created`), memory added, or effect target. `colonists` supplies names (only
 * ids in this list can be eligible, so the player id and unknown ids never appear). Sorted by id.
 */
export function diaryEligibleColonists(
  dayEntries: readonly { payload: JournalPayload }[],
  colonists: readonly DiaryColonistRef[],
): DiaryColonistRef[] {
  const active = new Set<number>();
  for (const { payload } of dayEntries) {
    switch (payload.type) {
      case 'colonist_arrived':
      case 'colonist_turned_away':
      case 'drink_ordered':
      case 'stock_out':
      case 'memory_added':
        active.add(payload.colonistId);
        break;
      case 'beat_created':
        payload.participants.forEach((id) => active.add(id));
        break;
      case 'effect_applied':
        for (const id of effectTargets(payload.effect)) active.add(id);
        break;
      default:
        break;
    }
  }
  return colonists
    .filter((c) => active.has(c.id))
    .map((c) => ({ id: c.id, name: c.name }))
    .sort((a, b) => a.id - b.id);
}

function effectTargets(
  effect: Extract<JournalPayload, { type: 'effect_applied' }>['effect'],
): number[] {
  switch (effect.type) {
    case 'relationship_delta':
    case 'relationship_step':
    case 'update_relationship_note':
      return effect.source === effect.target ? [effect.source] : [effect.source, effect.target];
    case 'mood_delta':
    case 'add_memory':
    case 'update_bio_fact':
    case 'colonist_leaves_tavern':
      return [effect.colonistId];
    case 'money_delta':
      return effect.colonistId === null ? [] : [effect.colonistId];
    case 'schedule_followup':
      return effect.participants;
    case 'inventory_delta':
    case 'reputation_delta':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// daily_summary: prompt pieces and the task-specific parser
// ---------------------------------------------------------------------------------------------

export function dailySummarySystemPrompt(): string {
  return `${WORLD_BIBLE}\n\nTask: daily_summary — write a short in-fiction recap of the day below, styled as a page from the tavern-keeper's log. No effects; this task never changes state, only tells what already happened. Also write, for some or all of the listed diary colonists, one private diary line each: first-person-ish, past tense, at most ${DIARY_LINE_MAX_CHARS} characters, in that colonist's own voice, about what that day was like for them. Use only the listed colonist ids, at most one line per colonist; skip anyone who has nothing to say. If no colonists are listed, return an empty diaryLines array.`;
}

export interface OpenThread {
  id: number;
  hint: string;
  earliestDay: number;
  expiresDay: number | null;
}

export const OPEN_THREADS_HEADING =
  'Open threads (you may foreshadow these; never promise any other recurrence):';

export function dailySummaryUserPrompt(
  daySlice: string,
  diaryColonists: readonly DiaryColonistRef[],
  liveFollowups: readonly OpenThread[] = [],
): string {
  const roster = diaryColonists.length
    ? diaryColonists.map((c) => `- id ${c.id}: ${c.name}`).join('\n')
    : '- (none)';
  const base = `Today's journal:\n${daySlice}\n\nDiary colonists (valid colonistId values):\n${roster}`;
  if (liveFollowups.length === 0) return base;
  const threads = liveFollowups
    .map((t) => `- ${t.hint} (not before day ${t.earliestDay})`)
    .join('\n');
  return `${base}\n\n${OPEN_THREADS_HEADING}\n${threads}`;
}

export interface AcceptedDiaryLine {
  colonistId: number;
  text: string;
}

export interface RejectedDiaryLine {
  colonistId: number | null;
  reason: string;
}

export type DailySummaryValidation =
  | {
      outcome: 'ok';
      narration: string;
      lines: AcceptedDiaryLine[];
      rejected: RejectedDiaryLine[];
    }
  | { outcome: 'failed'; reason: string };

const NARRATION_MAX = 1600;

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
  return fenceMatch ? fenceMatch[1]!.trim() : trimmed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parses a daily_summary response (a task-specific parser — the shared envelope would strip
 * `diaryLines`). Ladder per docs/09: each line's `colonistId` must be eligible, at most one line
 * per colonist; invalid lines are dropped and reported; if more than half of the supplied lines are
 * invalid the whole response fails; missing lines are fine. Narration problems fail the response.
 * Proposed `effects` are ignored (this task never changes state).
 */
export function validateDailySummary(
  raw: string,
  eligible: readonly DiaryColonistRef[],
): DailySummaryValidation {
  let json: unknown;
  try {
    json = JSON.parse(stripCodeFences(raw));
  } catch {
    return { outcome: 'failed', reason: 'response is not valid JSON' };
  }
  if (!isRecord(json)) return { outcome: 'failed', reason: 'response is not a JSON object' };

  const narration = typeof json['narration'] === 'string' ? json['narration'].trim() : '';
  if (narration === '') return { outcome: 'failed', reason: 'narration is required' };
  if (narration.length > NARRATION_MAX) {
    return { outcome: 'failed', reason: 'narration exceeds cap' };
  }

  const rawLines = json['diaryLines'] ?? [];
  if (!Array.isArray(rawLines)) {
    return { outcome: 'failed', reason: 'diaryLines must be an array' };
  }

  const eligibleIds = new Set(eligible.map((c) => c.id));
  const seen = new Set<number>();
  const lines: AcceptedDiaryLine[] = [];
  const rejected: RejectedDiaryLine[] = [];

  for (const item of rawLines) {
    if (
      !isRecord(item) ||
      typeof item['colonistId'] !== 'number' ||
      !Number.isInteger(item['colonistId']) ||
      typeof item['text'] !== 'string'
    ) {
      const id =
        isRecord(item) && Number.isInteger(item['colonistId'])
          ? (item['colonistId'] as number)
          : null;
      rejected.push({ colonistId: id, reason: 'malformed' });
      continue;
    }
    const colonistId = item['colonistId'];
    const text = item['text'].trim();
    if (!eligibleIds.has(colonistId)) {
      rejected.push({ colonistId, reason: 'unknown_colonist' });
    } else if (seen.has(colonistId)) {
      rejected.push({ colonistId, reason: 'duplicate' });
    } else if (text === '') {
      rejected.push({ colonistId, reason: 'empty' });
    } else if (text.length > DIARY_LINE_MAX_CHARS) {
      rejected.push({ colonistId, reason: 'oversized' });
    } else {
      seen.add(colonistId);
      lines.push({ colonistId, text });
    }
  }

  if (rawLines.length > 0 && rejected.length / rawLines.length > 0.5) {
    return {
      outcome: 'failed',
      reason: 'mostly invalid: more than half the diary lines were rejected',
    };
  }
  return { outcome: 'ok', narration, lines, rejected };
}

// ---------------------------------------------------------------------------------------------
// compress_diary
// ---------------------------------------------------------------------------------------------

export interface CompressDiaryRequest {
  colonistId: number;
  throughDay: number;
  openingBefore: string;
  entriesToCompress: DiaryEntryText[];
}

export function compressDiarySystemPrompt(): string {
  return `${WORLD_BIBLE}\n\nTask: compress_diary — fold an older span of one colonist's private diary into a single opening paragraph (at most ${DIARY_OPENING_MAX_CHARS} characters). Keep what shapes who they are now: relationships, grudges, hopes, changes in routine. Drop filler. Keep the first-person-ish, past-tense voice. Return only the new opening, which must cover the earlier opening text as well as the entries.`;
}

export function compressDiaryUserPrompt(request: CompressDiaryRequest): string {
  const entries = request.entriesToCompress.map((e) => `- Day ${e.day}: ${e.text}`).join('\n');
  return `Earlier opening:\n${request.openingBefore === '' ? '(none)' : request.openingBefore}\n\nEntries to fold in (through day ${request.throughDay}):\n${entries}`;
}

/**
 * Splits an overflowing diary: every entry except the newest ones whose words total at most
 * DIARY_KEEP_RECENT_WORDS is compressed; `throughDay` is the newest compressed entry's day. Returns
 * null when nothing is compressible. If the request would exceed the `compress_diary` prompt
 * budget (a long backlog after repeated failures), only the oldest entries that fit are taken; the
 * next overflow pass handles the rest.
 */
export function planDiaryCompression(
  colonistId: number,
  diary: { opening: string; entries: DiaryEntryText[] },
): CompressDiaryRequest | null {
  let keptWords = 0;
  let keepFrom = diary.entries.length;
  for (let i = diary.entries.length - 1; i >= 0; i--) {
    const w = countWords(diary.entries[i]!.text);
    if (keptWords + w > DIARY_KEEP_RECENT_WORDS) break;
    keptWords += w;
    keepFrom = i;
  }
  let toCompress = diary.entries.slice(0, keepFrom);
  if (toCompress.length === 0) return null;

  const build = (entries: DiaryEntryText[]): CompressDiaryRequest => ({
    colonistId,
    throughDay: entries[entries.length - 1]!.day,
    openingBefore: diary.opening,
    entriesToCompress: entries,
  });
  while (
    toCompress.length > 1 &&
    compressDiaryUserPrompt(build(toCompress)).length > PROMPT_BUDGET_CHARS.compress_diary
  ) {
    toCompress = toCompress.slice(0, -1);
  }
  return build(toCompress);
}

export type CompressDiaryValidation =
  { outcome: 'ok'; opening: string } | { outcome: 'failed'; reason: string };

export function validateCompressDiary(raw: string): CompressDiaryValidation {
  let json: unknown;
  try {
    json = JSON.parse(stripCodeFences(raw));
  } catch {
    return { outcome: 'failed', reason: 'response is not valid JSON' };
  }
  if (!isRecord(json)) return { outcome: 'failed', reason: 'response is not a JSON object' };
  if (Object.keys(json).some((k) => k !== 'opening')) {
    return { outcome: 'failed', reason: 'unexpected keys in response' };
  }
  const opening = typeof json['opening'] === 'string' ? json['opening'].trim() : '';
  if (opening === '') return { outcome: 'failed', reason: 'opening is required' };
  if (opening.length > DIARY_OPENING_MAX_CHARS) {
    return { outcome: 'failed', reason: 'opening exceeds cap' };
  }
  return { outcome: 'ok', opening };
}

/**
 * Idempotent application (docs/09): only if `compressedThroughDay < throughDay`. Replaces the
 * opening, drops entries with `day <= throughDay`, and advances `compressedThroughDay`. Returns
 * null when already applied.
 */
export function applyDiaryCompression(
  diary: DiaryState,
  throughDay: number,
  opening: string,
): DiaryState | null {
  if (diary.compressedThroughDay >= throughDay) return null;
  return {
    opening,
    entries: diary.entries.filter((e) => e.day > throughDay),
    compressedThroughDay: throughDay,
  };
}

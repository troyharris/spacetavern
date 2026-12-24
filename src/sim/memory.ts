// Memory decay (docs/05, Phase 3 contract 5). Pure and clock-free: callers pass the age.
// Importance 5 never decays; 4, 3, 2, 1 lose one point every 60, 30, 14, 7 days (floor 0).
// Effective importance 0 leaves hot context; rows are never deleted.
import { HOT_MEMORY_COUNT, MEMORY_DECAY_DAYS } from './tuning.js';

export function effectiveImportance(importance: number, ageDays: number): number {
  const period = MEMORY_DECAY_DAYS[importance];
  if (period === undefined) return Math.max(0, importance); // 5 (and anything off-table) never decays
  return Math.max(0, importance - Math.floor(Math.max(0, ageDays) / period));
}

export interface RankableMemory {
  id: number;
  day: number;
  importance: number;
}

/**
 * Hot-context ranking: effective importance desc, day desc, id desc; drops effective 0; keeps K.
 */
export function rankHotMemories<T extends RankableMemory>(
  memories: T[],
  currentDay: number,
  limit: number = HOT_MEMORY_COUNT,
): (T & { effectiveImportance: number })[] {
  return memories
    .map((m) => ({
      ...m,
      effectiveImportance: effectiveImportance(m.importance, currentDay - m.day),
    }))
    .filter((m) => m.effectiveImportance > 0)
    .sort((a, b) => b.effectiveImportance - a.effectiveImportance || b.day - a.day || b.id - a.id)
    .slice(0, limit);
}

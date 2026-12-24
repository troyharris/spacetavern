// Prompt budgets (docs/09, Phase 3 contract 7). Budgets cap the *user* prompt in characters.
// The guard is deterministic and only ever trims optional context — it never trims sim facts,
// the menu, or the player's text. If the prompt still does not fit, `fits` is false and the
// caller reports it; the budget is never raised to make a prompt fit.

export const PROMPT_BUDGET_CHARS = {
  narrate_beat: 16_000,
  resolve_player_action: 16_000,
  daily_summary: 14_000,
  generate_colonist: 8_000,
  compress_diary: 8_000,
} as const;

export type BudgetedTask = keyof typeof PROMPT_BUDGET_CHARS;

/** Memories always kept per participant by the guard; only ones ranked beyond this are trimmable. */
export const PROTECTED_MEMORY_COUNT = 3;

export interface TrimmableDiary {
  opening: string;
  entries: { day: number; text: string }[];
}

export interface TrimmableContext<M extends { importance: number; day: number }> {
  /** Ranked best-first (effective importance desc, day desc, id desc). */
  memories: M[];
  diary: TrimmableDiary | null;
}

export interface TrimReport {
  diaryEntries: number;
  diaryOpenings: number;
  memories: number;
}

export interface TrimResult<M extends { importance: number; day: number }> {
  contexts: TrimmableContext<M>[];
  trimmed: TrimReport;
  fits: boolean;
}

/**
 * Trim, in order, until `measure(contexts) <= budget`: (1) oldest diary entries (lowest day
 * first; ties go to the earlier participant), (2) diary openings (earlier participant first),
 * (3) the lowest-importance memories ranked beyond the top three (oldest first on ties, later
 * participant first). Inputs are not mutated.
 */
export function trimContextToBudget<M extends { importance: number; day: number }>(
  input: TrimmableContext<M>[],
  measure: (contexts: TrimmableContext<M>[]) => number,
  budget: number,
): TrimResult<M> {
  const contexts: TrimmableContext<M>[] = input.map((c) => ({
    memories: [...c.memories],
    diary: c.diary ? { opening: c.diary.opening, entries: [...c.diary.entries] } : null,
  }));
  const trimmed: TrimReport = { diaryEntries: 0, diaryOpenings: 0, memories: 0 };

  while (measure(contexts) > budget) {
    // 1. oldest diary entry
    let pick: { ctx: number; entry: number } | null = null;
    contexts.forEach((c, ci) => {
      c.diary?.entries.forEach((e, ei) => {
        if (!pick || e.day < contexts[pick.ctx]!.diary!.entries[pick.entry]!.day) {
          pick = { ctx: ci, entry: ei };
        }
      });
    });
    const entryPick = pick as { ctx: number; entry: number } | null;
    if (entryPick) {
      contexts[entryPick.ctx]!.diary!.entries.splice(entryPick.entry, 1);
      trimmed.diaryEntries++;
      continue;
    }

    // 2. diary opening
    const openingCtx = contexts.find((c) => c.diary !== null && c.diary.opening !== '');
    if (openingCtx) {
      openingCtx.diary!.opening = '';
      trimmed.diaryOpenings++;
      continue;
    }

    // 3. lowest-importance memory beyond the protected top three
    let memPick: { ctx: number; mem: number } | null = null;
    contexts.forEach((c, ci) => {
      for (let mi = PROTECTED_MEMORY_COUNT; mi < c.memories.length; mi++) {
        const m = c.memories[mi]!;
        const best = memPick ? contexts[memPick.ctx]!.memories[memPick.mem]! : null;
        if (
          !best ||
          m.importance < best.importance ||
          (m.importance === best.importance && m.day <= best.day)
        ) {
          memPick = { ctx: ci, mem: mi };
        }
      }
    });
    const mp = memPick as { ctx: number; mem: number } | null;
    if (mp) {
      contexts[mp.ctx]!.memories.splice(mp.mem, 1);
      trimmed.memories++;
      continue;
    }

    return { contexts, trimmed, fits: false };
  }
  return { contexts, trimmed, fits: true };
}

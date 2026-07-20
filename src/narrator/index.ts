// Phase 0 stub. narrator/ will turn sim output into beat briefs and prompts, and validate AI
// responses (schema -> rules -> clamps) into applicable effects (docs/09). Imports sim *types*
// only, never sim internals (docs/11). Wired up starting Phase 1.

export interface Narrator {
  narrateBeat(brief: unknown): Promise<unknown>;
}

export function createStubNarrator(): Narrator {
  return {
    narrateBeat() {
      return Promise.reject(new Error('narrator not wired until Phase 1 (see docs/09-AI_CONTRACTS.md)'));
    },
  };
}

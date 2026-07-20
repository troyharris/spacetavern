// sim owns its own types; sim imports nothing outside src/sim/ (docs/11 module boundaries).
// narrator (Phase 1+) imports sim *types* only, never sim internals.

export interface SimColonist {
  id: number;
  name: string;
  /** 0-100 trait: baseline pull toward the tavern (docs/04). */
  sociability: number;
  present: boolean;
  /** Tick after which a present colonist leaves; null when absent. */
  departsAfterTick: number | null;
}

export interface SimState {
  day: number;
  tick: number;
  colonists: SimColonist[];
}

export type SimAction = { type: 'advance' };

export type SimJournalEntry =
  | { type: 'game_created'; seed: number; name: string }
  | { type: 'tick_advanced'; day: number; tick: number; rngPositions: Record<string, number> }
  | { type: 'colonist_arrived'; colonistId: number; name: string }
  | { type: 'colonist_departed'; colonistId: number; name: string };

export interface TickResult {
  state: SimState;
  entries: SimJournalEntry[];
}

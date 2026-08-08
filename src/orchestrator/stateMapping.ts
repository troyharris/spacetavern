import type { SimState } from '../sim/types.js';
import type { GameSnapshot } from '../store/gameRepo.js';

// The orchestrator translates between the store's row shapes and the sim's pure state shape
// (docs/11: only the orchestrator touches both). Shared by orchestrator.ts and beats.ts.

export function snapshotToSimState(snapshot: GameSnapshot): SimState {
  return {
    day: snapshot.day,
    tick: snapshot.tick,
    phase: snapshot.phase,
    colonists: snapshot.colonists.map((c) => ({
      id: c.id,
      name: c.name,
      age: c.age,
      pronouns: c.pronouns,
      sociability: c.sociability,
      present: c.present,
      departsAfterTick: c.departsAfterTick,
      job: c.job,
      wageRate: c.wageRate,
      portraitRef: c.portraitRef,
      traits: c.traits,
      mood: c.mood,
      cash: c.cash,
      intoxication: c.intoxication,
      bioFacts: c.bioFacts,
    })),
    relationships: snapshot.relationships.map((r) => ({
      source: r.sourceId,
      target: r.targetId,
      affinity: r.affinity,
      romance: r.romance,
      note: r.note,
    })),
    tavern: {
      cash: snapshot.tavern.cash,
      reputation: snapshot.tavern.reputation,
      revenueToday: snapshot.tavern.revenueToday,
      drinksToday: snapshot.tavern.drinksToday,
    },
    menu: snapshot.menu.map((m) => ({ key: m.key, name: m.name, price: m.price, stock: m.stock })),
  };
}

/** Merges sim-owned fields back into a store snapshot, preserving store-only fields (job title
 * text, backstory, etc.) that the sim doesn't carry. */
export function mergeStateIntoSnapshot(
  snapshot: GameSnapshot,
  state: SimState,
  rngPositions: Record<string, number>,
): GameSnapshot {
  const colonistsById = new Map(state.colonists.map((c) => [c.id, c]));
  return {
    ...snapshot,
    day: state.day,
    tick: state.tick,
    phase: state.phase,
    rngPositions,
    colonists: snapshot.colonists.map((row) => {
      const c = colonistsById.get(row.id);
      if (!c) return row;
      return {
        ...row,
        present: c.present,
        departsAfterTick: c.departsAfterTick,
        mood: c.mood,
        cash: c.cash,
        intoxication: c.intoxication,
        bioFacts: c.bioFacts,
      };
    }),
    relationships: state.relationships.map((r) => ({
      sourceId: r.source,
      targetId: r.target,
      affinity: r.affinity,
      romance: r.romance,
      note: r.note,
    })),
    tavern: {
      cash: state.tavern.cash,
      reputation: state.tavern.reputation,
      revenueToday: state.tavern.revenueToday,
      drinksToday: state.tavern.drinksToday,
    },
  };
}

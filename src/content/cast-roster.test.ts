import { describe, expect, it } from 'vitest';
import { createRng } from '../sim/rng.js';
import { rollCastArchetypes } from '../sim/cast.js';
import { runTick } from '../sim/tick.js';
import type { SimState } from '../sim/types.js';
import { renderJournalLine } from './templates.js';
import { CAST_ROSTER } from './cast-roster.js';
import { TRAITS } from './traits.js';

const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
const roll = (seed: number) => rollCastArchetypes(createRng(seed), CAST_ROSTER);

describe('rollCastArchetypes', () => {
  it('has an authored pool of at least 30 distinct hints', () => {
    expect(new Set(CAST_ROSTER.hints).size).toBe(CAST_ROSTER.hints.length);
    expect(CAST_ROSTER.hints.length).toBeGreaterThanOrEqual(30);
  });

  it.each(SEEDS)('seed %i rolls a valid 25-colonist set', (seed) => {
    const cast = roll(seed);
    expect(cast.map((c) => c.id)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    for (const entry of CAST_ROSTER.jobs) {
      const members = cast.filter((c) => c.job === entry.job);
      expect(members).toHaveLength(entry.count);
      for (const c of members) {
        expect(c.wageRate).toBeGreaterThanOrEqual(entry.wageMin);
        expect(c.wageRate).toBeLessThanOrEqual(entry.wageMax);
      }
    }
    for (const c of cast) {
      expect(Number.isInteger(c.age) && c.age >= 22 && c.age <= 60).toBe(true);
      expect(['she/her', 'he/him', 'they/them']).toContain(c.pronouns);
      expect(c.sociability >= 15 && c.sociability <= 90).toBe(true);
      expect(c.cash >= 20 && c.cash <= 80).toBe(true);
      expect(c.mood >= -10 && c.mood <= 30).toBe(true);
      expect([2, 3]).toContain(c.traits.length);
      expect(new Set(c.traits).size).toBe(c.traits.length);
      for (const t of c.traits) expect(TRAITS as readonly string[]).toContain(t);
      expect(c.traits.includes('gregarious') && c.traits.includes('private')).toBe(false);
      expect(c.traits.includes('stoic') && c.traits.includes('hot_headed')).toBe(false);
    }
    const hints = cast.map((c) => c.archetypeHint);
    expect(new Set(hints).size).toBe(25);
    for (const h of hints) expect(CAST_ROSTER.hints).toContain(h);
  });

  it('is deterministic per seed, varies across seeds, and uses only the cast stream', () => {
    expect(roll(7)).toEqual(roll(7));
    expect(roll(7)).not.toEqual(roll(8));
    const rng = createRng(7);
    rollCastArchetypes(rng, CAST_ROSTER);
    expect(Object.keys(rng.positions())).toEqual(['cast']);
  });

  it('produces both 2- and 3-trait colonists and all pronoun sets across seeds', () => {
    const all = SEEDS.flatMap(roll);
    expect(new Set(all.map((c) => c.traits.length))).toEqual(new Set([2, 3]));
    expect(new Set(all.map((c) => c.pronouns)).size).toBe(3);
  });
});

describe('Step 4 demo: a rolled 25-colonist evening', () => {
  it('fills the room, turns arrivals away, and renders every line', () => {
    const menu = [
      {
        key: 'swill',
        name: 'cheap swill',
        displayOrder: 0,
        unitCost: 2,
        referencePrice: 4,
        price: 4,
      },
      {
        key: 'lager',
        name: 'standard lager',
        displayOrder: 1,
        unitCost: 3,
        referencePrice: 6,
        price: 6,
      },
      {
        key: 'imported_spirit',
        name: 'imported spirit',
        displayOrder: 2,
        unitCost: 6,
        referencePrice: 10,
        price: 10,
      },
    ].map((item) => ({ ...item, stock: null, pendingRestock: 0 }));
    let turnedAway = 0;
    let maxPresent = 0;
    for (const seed of SEEDS) {
      let state: SimState = {
        day: 1,
        tick: 0,
        phase: 'evening',
        colonists: roll(seed).map((a) => ({
          id: a.id,
          name: `Colonist${a.id}`,
          sociability: a.sociability,
          present: false,
          departsAfterTick: null,
          job: a.job,
          traits: a.traits,
          mood: a.mood,
          cash: a.cash,
          intoxication: 0,
          status: 'active' as const,
          presentTicksToday: [],
          bioFacts: [],
        })),
        relationships: [],
        tavern: {
          beatBudgetToday: 3,
          cash: 200,
          reputation: 0,
          revenueToday: 0,
          drinksToday: 0,
          openingCash: 200,
          costOfGoodsToday: 0,
          restockSpendToday: 0,
          otherIncomeToday: 0,
          otherExpenseToday: 0,
          upkeep: 18,
          insolvencySinceDay: null,
          unpromptedActionsToday: 0,
        },
        menu,
        economy: { colonyEventHistory: [], wageIndex: 1, supplyCostIndex: 1, activeShoves: [] },
      };
      const rng = createRng(seed);
      for (let t = 0; t < 8; t++) {
        const result = runTick(state, { type: 'advance' }, rng);
        state = result.state;
        maxPresent = Math.max(maxPresent, state.colonists.filter((c) => c.present).length);
        expect(state.colonists.filter((c) => c.present).length).toBeLessThanOrEqual(12);
        for (const entry of result.entries) {
          if (entry.type === 'colonist_turned_away') {
            turnedAway++;
            const text = renderJournalLine(entry, { seed, day: 1, tick: state.tick });
            expect(text).toContain(entry.name);
          }
        }
      }
    }
    expect(maxPresent).toBe(12);
    expect(turnedAway).toBeGreaterThan(0);
  });
});

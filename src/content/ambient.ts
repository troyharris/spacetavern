// Ambient flavor pool (docs/07): "Ambient content is real content — a curated, tagged
// template pool rendered from journal entries... It costs nothing and guarantees P3." Selection
// is deterministic and purely presentational (a hash of seed/day/tick), never drawn from the
// sim RNG (docs/03: rendering must never consume sim draws — the RNG position feeds the journal).

export const AMBIENT_LINES: string[] = [
  "Someone's welding torch flickers past the porthole.",
  'The recycled air tastes faintly of solder.',
  'A cargo hauler grinds past outside, headed for the shaft elevators.',
  'The overhead lights buzz, then steady.',
  'Company muzak loops for the third time tonight.',
  'Somewhere down the corridor, a pressure door seals with a thud.',
  "The bar's old holoscreen flickers a weather report nobody asked for.",
  'Boots scuff grit across the deck plating.',
  'A drone whines past the window, running the night patrol.',
  'The tavern radiator ticks as it cools.',
  'Static crackles briefly over the comms speaker, then clears.',
  'Someone laughs too loud two tables over.',
  "The station's long groan settles into the walls, same as every night.",
  'A stray spark from the kitchen hits the floor and dies.',
  'The vending unit by the door hums its idle tune.',
  'Dust motes drift through a shaft of work-light.',
  'A distant klaxon tests itself, then falls silent.',
  'The barometric readout by the airlock ticks up half a point.',
  "Someone's boots leave a trail of red mining dust across the floor.",
  'The jukebox nobody fixed skips on the same three seconds of a song.',
  'A supply manifest scrolls, ignored, on the wall terminal.',
  'The espresso machine — company-issue, always slightly broken — hisses.',
];

function fnv1a32(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Walk a pool from a deterministic daily offset. Consecutive indices cannot repeat until the
 * pool is exhausted, which makes short play sessions feel curated without consuming sim RNG.
 */
export function cyclePick<T>(
  pool: readonly T[],
  seed: number,
  category: string,
  day: number,
  index: number,
): T {
  const offset = fnv1a32(`${seed}:${category}:${day}`) % pool.length;
  return pool[(offset + index) % pool.length]!;
}

export function pickAmbientLine(seed: number, day: number, tick: number): string {
  return cyclePick(AMBIENT_LINES, seed, 'ambient', day, tick - 1);
}

// Seeded, deterministic, stream-split RNG (docs/03 determinism rules).
//
// Each named stream is an independent sequence: drawing from one stream never shifts
// another. A stream's Nth draw is computed directly from N (state = base + N * golden-ratio,
// mod 2^32, then avalanche-mixed) rather than by replaying N-1 prior draws, so resuming a
// stream from a stored draw-count is O(1) — this is what lets a persisted snapshot's
// `rngPositions` reproduce the exact same future sequence after quit/reopen.

const GOLDEN_RATIO_32 = 0x9e3779b9;

function fnv1a32(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mix32(input: number): number {
  let z = input >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x21f0aaad) >>> 0;
  z = Math.imul(z ^ (z >>> 15), 0x735a2d97) >>> 0;
  z = (z ^ (z >>> 15)) >>> 0;
  return z;
}

export interface Rng {
  /** Float in [0, 1) — the next draw from the named stream. */
  next(stream: string): number;
  /** Draw counts per stream so far; persist this to resume identically later. */
  positions(): Record<string, number>;
}

export function createRng(seed: number, initialPositions: Record<string, number> = {}): Rng {
  const positions: Record<string, number> = { ...initialPositions };
  const streamBases = new Map<string, number>();

  function baseFor(stream: string): number {
    let base = streamBases.get(stream);
    if (base === undefined) {
      base = fnv1a32(`${seed}:${stream}`);
      streamBases.set(stream, base);
    }
    return base;
  }

  return {
    next(stream: string): number {
      const n = positions[stream] ?? 0;
      const base = baseFor(stream);
      const state = (base + Math.imul(n, GOLDEN_RATIO_32)) >>> 0;
      positions[stream] = n + 1;
      return mix32(state) / 4294967296;
    },
    positions(): Record<string, number> {
      return { ...positions };
    },
  };
}

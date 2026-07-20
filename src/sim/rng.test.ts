import { describe, expect, it } from 'vitest';
import { createRng } from './rng.js';

describe('createRng', () => {
  it('same seed produces the same sequence', () => {
    const a = createRng(42);
    const b = createRng(42);
    const drawsA = Array.from({ length: 10 }, () => a.next('arrivals'));
    const drawsB = Array.from({ length: 10 }, () => b.next('arrivals'));
    expect(drawsA).toEqual(drawsB);
  });

  it('draws are in [0, 1)', () => {
    const rng = createRng(7);
    for (let i = 0; i < 200; i++) {
      const v = rng.next('arrivals');
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('streams are independent: interleaving draws does not shift other streams', () => {
    const interleaved = createRng(123);
    const interleavedA: number[] = [];
    const interleavedB: number[] = [];
    for (let i = 0; i < 5; i++) {
      interleavedA.push(interleaved.next('a'));
      interleavedB.push(interleaved.next('b'));
    }

    const pureA = createRng(123);
    const drawsA = Array.from({ length: 5 }, () => pureA.next('a'));

    const pureB = createRng(123);
    const drawsB = Array.from({ length: 5 }, () => pureB.next('b'));

    expect(interleavedA).toEqual(drawsA);
    expect(interleavedB).toEqual(drawsB);
  });

  it('resuming from stored positions continues the same sequence', () => {
    const continuous = createRng(99);
    const firstFive = Array.from({ length: 5 }, () => continuous.next('arrivals'));
    const sixthContinuous = continuous.next('arrivals');

    const fresh = createRng(99);
    for (let i = 0; i < 5; i++) fresh.next('arrivals');
    const positions = fresh.positions();

    const resumed = createRng(99, positions);
    const sixthResumed = resumed.next('arrivals');

    expect(sixthResumed).toBe(sixthContinuous);
    expect(firstFive.length).toBe(5);
  });

  it('positions() reports draw counts per stream', () => {
    const rng = createRng(1);
    rng.next('arrivals');
    rng.next('arrivals');
    rng.next('purchases');
    expect(rng.positions()).toEqual({ arrivals: 2, purchases: 1 });
  });
});

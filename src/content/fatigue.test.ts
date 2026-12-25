import { describe, expect, it } from 'vitest';
import { FATIGUE_LINES } from './fatigue.js';

describe('FATIGUE_LINES', () => {
  it('has at least 8 distinct, non-empty lines that never read as an error', () => {
    expect(FATIGUE_LINES.length).toBeGreaterThanOrEqual(8);
    expect(new Set(FATIGUE_LINES).size).toBe(FATIGUE_LINES.length);
    for (const line of FATIGUE_LINES) {
      expect(line.trim()).not.toBe('');
      expect(line).not.toMatch(/limit|error|cap\b|too many|try again/i);
    }
  });
});

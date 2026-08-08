import { describe, expect, it } from 'vitest';
import { ESLint } from 'eslint';

describe('ESLint architecture guards', () => {
  it('simultaneously rejects outward, Node built-in, and package imports in production sim code', async () => {
    const eslint = new ESLint({ cwd: process.cwd() });
    const [result] = await eslint.lintText(
      ["import '../content/tuning.js';", "import 'node:fs';", "import 'zod';"].join('\n'),
      { filePath: 'src/sim/intentionally-invalid.ts' },
    );
    const restricted =
      result?.messages.filter((message) => message.ruleId === 'no-restricted-imports') ?? [];
    expect(restricted).toHaveLength(3);
  });
});

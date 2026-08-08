// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import eslintConfigPrettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'src/ui/dist/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  eslintConfigPrettier,
  {
    // sim/ is pure: no importing outward to the rest of the app (docs/11), for both
    // production code and its tests — only relative imports within src/sim/ are allowed.
    files: ['src/sim/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../*', '../**'],
              message: 'sim/ may not import from outside src/sim/ (see docs/11 module boundaries).',
            },
          ],
        },
      ],
    },
  },
  {
    // Production sim code additionally has zero I/O and zero dependencies — no package
    // imports at all (this repo's full dependency list, so an accidental import is caught).
    files: ['src/sim/**/*.ts'],
    ignores: ['src/sim/**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../*', '../**'],
              message: 'sim/ may not import from outside src/sim/ (see docs/11 module boundaries).',
            },
            {
              regex: '^(?:node:|@?[^./])',
              message: 'production sim/ code may not import Node built-ins or packages.',
            },
          ],
        },
      ],
    },
  },
  {
    // ui/ imports src/shared only; no game rules duplicated client-side (docs/11).
    files: ['src/ui/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '../sim/*',
                '../store/*',
                '../orchestrator/*',
                '../server/*',
                '../narrator/*',
                '../ai/*',
                '../content/*',
              ],
              message: 'ui/ may only import from src/shared (see docs/11 dependency direction).',
            },
          ],
        },
      ],
    },
  },
);

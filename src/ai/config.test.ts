import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertAiTasksConfigured, loadAiConfig, resolveApiKey } from './config.js';

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'space-tavern-ai-config-test-'));
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

describe('loadAiConfig', () => {
  it('fails clearly when the required config file is missing', () => {
    expect(() => loadAiConfig(join(tmpDir, 'does-not-exist.json'))).toThrow(
      'AI configuration is required',
    );
  });

  it('parses a well-formed config file', () => {
    const path = join(tmpDir, 'config.json');
    writeFileSync(
      path,
      JSON.stringify({
        endpoints: { default: { baseUrl: 'https://api.example.com/v1', apiKeyEnv: 'TEST_KEY' } },
        tasks: { narrate_beat: { model: 'gpt-strong' } },
      }),
    );
    const config = loadAiConfig(path);
    expect(config.endpoints['default']?.baseUrl).toBe('https://api.example.com/v1');
    // Defaults fill in (docs/11): endpoint 'default', structuredOutput 'instructed', timeoutMs 30000.
    expect(config.tasks['narrate_beat']).toEqual({
      model: 'gpt-strong',
      endpoint: 'default',
      structuredOutput: 'instructed',
      timeoutMs: 30000,
    });
  });

  it('throws loudly for a present-but-malformed JSON file', () => {
    const path = join(tmpDir, 'config.json');
    writeFileSync(path, '{ not valid json');
    expect(() => loadAiConfig(path)).toThrow();
  });

  it('throws loudly for a present file that fails schema validation', () => {
    const path = join(tmpDir, 'config.json');
    writeFileSync(path, JSON.stringify({ endpoints: {}, tasks: { narrate_beat: {} } })); // missing required `model`
    expect(() => loadAiConfig(path)).toThrow();
  });
});

describe('assertAiTasksConfigured', () => {
  it('accepts required tasks whose endpoints exist', () => {
    const config = {
      endpoints: { default: { baseUrl: 'https://api.example.com/v1' } },
      tasks: {
        narrate_beat: {
          model: 'model',
          endpoint: 'default',
          structuredOutput: 'instructed' as const,
          timeoutMs: 30000,
        },
      },
    };
    expect(() => assertAiTasksConfigured(config, ['narrate_beat'])).not.toThrow();
  });

  it('rejects a missing required task before startup', () => {
    expect(() => assertAiTasksConfigured({ endpoints: {}, tasks: {} }, ['daily_summary'])).toThrow(
      'missing required task',
    );
  });
});

describe('resolveApiKey', () => {
  it('prefers an inline apiKey over apiKeyEnv', () => {
    process.env['SPACE_TAVERN_TEST_KEY'] = 'from-env';
    expect(
      resolveApiKey({ baseUrl: 'x', apiKey: 'inline-key', apiKeyEnv: 'SPACE_TAVERN_TEST_KEY' }),
    ).toBe('inline-key');
    delete process.env['SPACE_TAVERN_TEST_KEY'];
  });

  it('reads apiKeyEnv from the environment when no inline key is set', () => {
    process.env['SPACE_TAVERN_TEST_KEY'] = 'from-env';
    expect(resolveApiKey({ baseUrl: 'x', apiKeyEnv: 'SPACE_TAVERN_TEST_KEY' })).toBe('from-env');
    delete process.env['SPACE_TAVERN_TEST_KEY'];
  });

  it('returns undefined when neither is set', () => {
    expect(resolveApiKey({ baseUrl: 'x' })).toBeUndefined();
  });
});

describe('config.example.json', () => {
  it('configures every required startup task, including the Phase 3 cast and diary tasks', () => {
    const config = loadAiConfig(join(process.cwd(), 'config.example.json'));
    expect(() =>
      assertAiTasksConfigured(config, [
        'narrate_beat',
        'resolve_player_action',
        'daily_summary',
        'generate_colonist',
        'compress_diary',
      ]),
    ).not.toThrow();
    expect(config.tasks['generate_colonist']?.timeoutMs).toBe(60000);
    expect(config.tasks['compress_diary']?.timeoutMs).toBe(60000);
  });
});

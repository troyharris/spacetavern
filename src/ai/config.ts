import { readFileSync } from 'node:fs';
import { z } from 'zod';

// Per-task config (docs/11, ADR-0004): {endpoint, model, structuredOutputMode, timeout}.
// No model or provider name appears anywhere outside this config (core principle) —
// ai/ knows nothing about the game; task names here are plain strings, not a game-aware enum.

export const structuredOutputModeSchema = z.enum(['json_schema', 'instructed']);
export type StructuredOutputMode = z.infer<typeof structuredOutputModeSchema>;

export const endpointConfigSchema = z.object({
  baseUrl: z.string().min(1),
  apiKey: z.string().optional(),
  apiKeyEnv: z.string().optional(),
});
export type EndpointConfig = z.infer<typeof endpointConfigSchema>;

export const taskConfigSchema = z.object({
  model: z.string().min(1),
  endpoint: z.string().min(1).default('default'),
  structuredOutput: structuredOutputModeSchema.default('instructed'),
  timeoutMs: z.number().int().positive().default(30000),
});
export type TaskConfig = z.infer<typeof taskConfigSchema>;

export const aiConfigSchema = z.object({
  endpoints: z.record(z.string(), endpointConfigSchema),
  tasks: z.record(z.string(), taskConfigSchema),
});
export type AiConfig = z.infer<typeof aiConfigSchema>;

/** Inline `apiKey` wins; otherwise reads `apiKeyEnv` from the environment. Neither ⇒ undefined. */
export function resolveApiKey(endpoint: EndpointConfig): string | undefined {
  if (endpoint.apiKey) return endpoint.apiKey;
  if (endpoint.apiKeyEnv) return process.env[endpoint.apiKeyEnv];
  return undefined;
}

/** AI is a required runtime dependency. Missing and malformed configuration both fail startup. */
export function loadAiConfig(path: string): AiConfig {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf-8');
  } catch (error) {
    if (
      error instanceof Error &&
      'code' in error &&
      (error as NodeJS.ErrnoException).code === 'ENOENT'
    ) {
      throw new Error(
        `AI configuration is required. Copy config.example.json to ${path} and configure its API key.`,
      );
    }
    throw error;
  }
  return aiConfigSchema.parse(JSON.parse(raw));
}

/** App entrypoints use this generic guard to fail before world state is opened or migrated. */
export function assertAiTasksConfigured(config: AiConfig, requiredTasks: string[]): void {
  for (const task of requiredTasks) {
    const taskConfig = config.tasks[task];
    if (!taskConfig) throw new Error(`AI configuration is missing required task "${task}".`);
    if (!config.endpoints[taskConfig.endpoint]) {
      throw new Error(`AI task "${task}" references missing endpoint "${taskConfig.endpoint}".`);
    }
  }
}

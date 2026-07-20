// Phase 0 stub. The eventual thin client speaking the OpenAI-compatible chat/completions
// shape, with per-task {endpoint, model, structuredOutputMode, timeout, fallback} config.
// Knows nothing about the game (docs/09, docs/decisions/ADR-0004-ai-provider-boundary.md).
// Wired up starting Phase 1.

export interface AiClient {
  completeTask(task: string, input: unknown): Promise<unknown>;
}

export function createStubAiClient(): AiClient {
  return {
    completeTask() {
      return Promise.reject(new Error('AI not wired until Phase 1 (see docs/09-AI_CONTRACTS.md)'));
    },
  };
}

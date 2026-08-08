export * from './client.js';
export * from './config.js';

import type { AiClient, AiTaskRequest, AiTaskResult, AttemptRecord } from './client.js';

/** Throws if ever called — a guard for code paths that must not reach the AI client. */
export function createStubAiClient(): AiClient {
  return {
    completeTask() {
      return Promise.reject(new Error('AI client not configured for this call'));
    },
  };
}

/**
 * Canned responses for tests (docs/13 layer 2/3: stub-AI harness). Each task maps to either a
 * literal response string (run through the real `validate` callback, so fixture tests exercise
 * the actual validation ladder) or a function returning a string or a full `AiTaskResult`
 * (bypassing `validate` entirely — the way to simulate terminal failure deterministically).
 */
export type FixtureResponder = string | ((request: AiTaskRequest) => string | AiTaskResult);

export function createFixtureAiClient(responders: Record<string, FixtureResponder>): AiClient {
  return {
    completeTask(request: AiTaskRequest): Promise<AiTaskResult> {
      const responder = responders[request.task];
      if (responder === undefined) {
        return Promise.resolve({
          outcome: 'failed',
          attempts: [],
          errorMessage: `no fixture response for task "${request.task}"`,
        });
      }
      const resolved = typeof responder === 'function' ? responder(request) : responder;
      if (typeof resolved !== 'string') {
        return Promise.resolve(resolved);
      }
      const validated = request.validate(resolved);
      const record: AttemptRecord = {
        model: 'fixture',
        endpoint: 'fixture',
        outcome: validated.ok ? 'parse_ok' : 'validate_failed',
        latencyMs: 0,
        request: {
          url: 'fixture://local',
          body: { system: request.system, user: request.user, jsonSchema: request.jsonSchema },
        },
        responseText: resolved,
        errorMessage: validated.errorReport,
        validationReport: validated.validationReport,
      };
      if (validated.ok) {
        return Promise.resolve({
          outcome: 'ok',
          text: resolved,
          model: 'fixture',
          latencyMs: 0,
          attempts: [record],
        });
      }
      return Promise.resolve({ outcome: 'failed', attempts: [record] });
    },
  };
}

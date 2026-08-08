import {
  type AiConfig,
  type EndpointConfig,
  resolveApiKey,
  type StructuredOutputMode,
} from './config.js';

// The thin OpenAI-compatible client (docs/11, ADR-0004): one choke point for every model call.
// Knows nothing about the game — task names are opaque strings, and interpretation of failures
// lives in narrator/orchestrator (the `validate` callback below is how the game-aware caller
// plugs in without this module knowing the game, per docs/11).

export interface AiTaskRequest {
  task: string;
  system: string;
  user: string;
  /** JSON-schema for the expected response shape, used per `structuredOutput` mode (see config). */
  jsonSchema?: object;
  validate: (text: string) => { ok: boolean; errorReport?: string; validationReport?: unknown };
}

export type AttemptOutcome = 'parse_ok' | 'validate_failed' | 'transport_error' | 'timeout';

export interface AttemptRecord {
  model: string;
  endpoint: string;
  outcome: AttemptOutcome;
  latencyMs: number;
  request: { url: string; body: unknown };
  responseText?: string;
  errorMessage?: string;
  validationReport?: unknown;
}

export type AiTaskResult =
  | { outcome: 'ok'; text: string; model: string; latencyMs: number; attempts: AttemptRecord[] }
  | { outcome: 'failed'; attempts: AttemptRecord[]; errorMessage?: string };

export interface AiClient {
  completeTask(request: AiTaskRequest): Promise<AiTaskResult>;
}

interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

function buildMessages(
  system: string,
  user: string,
  structuredOutput: StructuredOutputMode,
  jsonSchema: object | undefined,
  priorErrorReport?: string,
): ChatMessage[] {
  let userContent = user;
  if (structuredOutput === 'instructed' && jsonSchema) {
    userContent += `\n\nRespond only with JSON matching this schema:\n${JSON.stringify(jsonSchema)}`;
  }
  const messages: ChatMessage[] = [
    { role: 'system', content: system },
    { role: 'user', content: userContent },
  ];
  if (priorErrorReport) {
    messages.push({
      role: 'user',
      content: `Your previous response was invalid: ${priorErrorReport}\n\nRespond again with corrected JSON.`,
    });
  }
  return messages;
}

function responseFormatFor(
  structuredOutput: StructuredOutputMode,
  jsonSchema: object | undefined,
): unknown {
  if (structuredOutput !== 'json_schema' || !jsonSchema) return undefined;
  return {
    type: 'json_schema',
    json_schema: { name: 'response', schema: jsonSchema, strict: true },
  };
}

interface RawCallResult {
  outcome: 'parse_ok' | 'transport_error' | 'timeout';
  text?: string;
  responseText?: string;
  errorMessage?: string;
  request: { url: string; body: unknown };
}

async function rawCall(
  transport: typeof fetch,
  endpoint: EndpointConfig,
  model: string,
  messages: ChatMessage[],
  responseFormat: unknown,
  timeoutMs: number,
): Promise<RawCallResult> {
  const apiKey = resolveApiKey(endpoint);
  const url = `${endpoint.baseUrl}/chat/completions`;
  const body = {
    model,
    messages,
    ...(responseFormat ? { response_format: responseFormat } : {}),
  };
  const request = { url, body };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let receivedResponseText: string | undefined;
  try {
    const res = await transport(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      receivedResponseText = await res.text();
      return {
        outcome: 'transport_error',
        responseText: receivedResponseText,
        errorMessage: `HTTP ${res.status}`,
        request,
      };
    }
    const rawResponse = await res.text();
    receivedResponseText = rawResponse;
    const json = JSON.parse(rawResponse) as { choices?: { message?: { content?: string } }[] };
    const text = json.choices?.[0]?.message?.content;
    if (typeof text !== 'string') {
      return {
        outcome: 'transport_error',
        responseText: rawResponse,
        errorMessage: 'response missing choices[0].message.content',
        request,
      };
    }
    return { outcome: 'parse_ok', text, responseText: text, request };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        outcome: 'timeout',
        responseText: receivedResponseText,
        errorMessage: `timed out after ${timeoutMs}ms`,
        request,
      };
    }
    return {
      outcome: 'transport_error',
      responseText: receivedResponseText,
      errorMessage: err instanceof Error ? err.message : String(err),
      request,
    };
  } finally {
    clearTimeout(timer);
  }
}

interface AttemptOutcomeResult {
  record: AttemptRecord;
  success?: { text: string };
}

async function attemptOnce(
  transport: typeof fetch,
  endpoint: EndpointConfig,
  endpointKey: string,
  model: string,
  messages: ChatMessage[],
  responseFormat: unknown,
  timeoutMs: number,
  validate: AiTaskRequest['validate'],
): Promise<AttemptOutcomeResult> {
  const start = Date.now();
  const raw = await rawCall(transport, endpoint, model, messages, responseFormat, timeoutMs);
  const latencyMs = Date.now() - start;
  if (raw.outcome !== 'parse_ok') {
    return {
      record: {
        model,
        endpoint: endpointKey,
        outcome: raw.outcome,
        latencyMs,
        request: raw.request,
        responseText: raw.responseText,
        errorMessage: raw.errorMessage,
      },
    };
  }
  const validated = validate(raw.text!);
  if (validated.ok) {
    return {
      record: {
        model,
        endpoint: endpointKey,
        outcome: 'parse_ok',
        latencyMs,
        request: raw.request,
        responseText: raw.text,
        validationReport: validated.validationReport,
      },
      success: { text: raw.text! },
    };
  }
  return {
    record: {
      model,
      endpoint: endpointKey,
      outcome: 'validate_failed',
      latencyMs,
      request: raw.request,
      responseText: raw.text,
      errorMessage: validated.errorReport,
      validationReport: validated.validationReport,
    },
  };
}

/**
 * The bounded retry ladder (docs/09): attempt with the configured model, then retry that same
 * model once. Validation failures include the validator report in the retry prompt; transport
 * failures and timeouts repeat the original request. After the second failure the task remains
 * failed so the application can preserve it for an explicit player retry. API keys remain
 * optional for configured bearerless/local endpoints.
 */
export function createAiClient(config: AiConfig, transport: typeof fetch = fetch): AiClient {
  return {
    async completeTask(request: AiTaskRequest): Promise<AiTaskResult> {
      const taskConfig = config.tasks[request.task];
      const endpoint = taskConfig ? config.endpoints[taskConfig.endpoint] : undefined;
      if (!taskConfig) {
        return {
          outcome: 'failed',
          attempts: [],
          errorMessage: `no AI configuration for task "${request.task}"`,
        };
      }
      if (!endpoint) {
        return {
          outcome: 'failed',
          attempts: [],
          errorMessage: `no AI endpoint configuration for "${taskConfig.endpoint}"`,
        };
      }

      const attempts: AttemptRecord[] = [];
      const responseFormat = responseFormatFor(taskConfig.structuredOutput, request.jsonSchema);

      // Attempt 1: primary model.
      const messages1 = buildMessages(
        request.system,
        request.user,
        taskConfig.structuredOutput,
        request.jsonSchema,
      );
      const attempt1 = await attemptOnce(
        transport,
        endpoint,
        taskConfig.endpoint,
        taskConfig.model,
        messages1,
        responseFormat,
        taskConfig.timeoutMs,
        request.validate,
      );
      attempts.push(attempt1.record);
      if (attempt1.success) {
        return {
          outcome: 'ok',
          text: attempt1.success.text,
          model: taskConfig.model,
          latencyMs: attempt1.record.latencyMs,
          attempts,
        };
      }

      // Attempt 2: same endpoint and model. Only validation failures add a correction report;
      // connection failures retry the identical request.
      const messages2 = buildMessages(
        request.system,
        request.user,
        taskConfig.structuredOutput,
        request.jsonSchema,
        attempt1.record.outcome === 'validate_failed' ? attempt1.record.errorMessage : undefined,
      );
      const attempt2 = await attemptOnce(
        transport,
        endpoint,
        taskConfig.endpoint,
        taskConfig.model,
        messages2,
        responseFormat,
        taskConfig.timeoutMs,
        request.validate,
      );
      attempts.push(attempt2.record);
      if (attempt2.success) {
        return {
          outcome: 'ok',
          text: attempt2.success.text,
          model: taskConfig.model,
          latencyMs: attempt2.record.latencyMs,
          attempts,
        };
      }

      return { outcome: 'failed', attempts };
    },
  };
}

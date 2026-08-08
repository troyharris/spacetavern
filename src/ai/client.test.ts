import { describe, expect, it } from 'vitest';
import { createAiClient } from './client.js';
import type { AiConfig } from './config.js';

function chatResponse(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
}

interface RecordedCall {
  url: string;
  body: { messages: { role: string; content: string }[]; model: string; response_format?: unknown };
  authorization: string | null;
}

function sequenceTransport(responses: (() => Promise<Response> | Response)[]): {
  transport: typeof fetch;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  let i = 0;
  const transport: typeof fetch = async (url, init) => {
    calls.push({
      url: String(url),
      body: JSON.parse(init!.body as string),
      authorization: new Headers(init?.headers).get('authorization'),
    });
    const responder = responses[Math.min(i, responses.length - 1)]!;
    i++;
    return responder();
  };
  return { transport, calls };
}

const baseConfig: AiConfig = {
  endpoints: {
    default: { baseUrl: 'https://api.example.com/v1', apiKey: 'test-key' },
  },
  tasks: {
    narrate_beat: {
      model: 'strong-model',
      endpoint: 'default',
      structuredOutput: 'instructed',
      timeoutMs: 5000,
    },
  },
};

describe('createAiClient — success paths', () => {
  it('succeeds on the first attempt when the response validates', async () => {
    const { transport, calls } = sequenceTransport([() => chatResponse('ok text')]);
    const client = createAiClient(baseConfig, transport);
    const result = await client.completeTask({
      task: 'narrate_beat',
      system: 'sys',
      user: 'usr',
      validate: (text) => ({ ok: text === 'ok text' }),
    });
    expect(result.outcome).toBe('ok');
    if (result.outcome !== 'ok') throw new Error('expected ok');
    expect(result.model).toBe('strong-model');
    expect(result.attempts).toHaveLength(1);
    expect(calls).toHaveLength(1);
  });

  it('sends response_format for json_schema structured output mode', async () => {
    const schemaConfig: AiConfig = {
      ...baseConfig,
      tasks: {
        narrate_beat: { ...baseConfig.tasks['narrate_beat']!, structuredOutput: 'json_schema' },
      },
    };
    const { transport, calls } = sequenceTransport([() => chatResponse('{"ok":true}')]);
    const client = createAiClient(schemaConfig, transport);
    await client.completeTask({
      task: 'narrate_beat',
      system: 's',
      user: 'u',
      jsonSchema: { type: 'object' },
      validate: () => ({ ok: true }),
    });
    expect(calls[0]?.body.response_format).toBeDefined();
  });

  it('embeds the schema in the prompt for instructed mode instead of using response_format', async () => {
    const { transport, calls } = sequenceTransport([() => chatResponse('{"ok":true}')]);
    const client = createAiClient(baseConfig, transport); // instructed mode
    await client.completeTask({
      task: 'narrate_beat',
      system: 's',
      user: 'u',
      jsonSchema: { type: 'object' },
      validate: () => ({ ok: true }),
    });
    expect(calls[0]?.body.response_format).toBeUndefined();
    expect(calls[0]?.body.messages.some((m) => m.content.includes('"type":"object"'))).toBe(true);
  });
});

describe('createAiClient — retry ladder', () => {
  it('retries the same model once with the error report after a validate failure', async () => {
    const { transport, calls } = sequenceTransport([
      () => chatResponse('bad'),
      () => chatResponse('good'),
    ]);
    const client = createAiClient(baseConfig, transport);
    const result = await client.completeTask({
      task: 'narrate_beat',
      system: 'sys',
      user: 'usr',
      validate: (text) =>
        text === 'good' ? { ok: true } : { ok: false, errorReport: 'bad shape' },
    });
    expect(result.outcome).toBe('ok');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body.messages.some((m) => m.content.includes('bad shape'))).toBe(true);
  });

  it('fails after exactly two validation failures without changing model or endpoint', async () => {
    const { transport, calls } = sequenceTransport([
      () => chatResponse('bad 1'),
      () => chatResponse('bad 2'),
    ]);
    const client = createAiClient(baseConfig, transport);
    const result = await client.completeTask({
      task: 'narrate_beat',
      system: 'sys',
      user: 'usr',
      validate: () => ({ ok: false, errorReport: 'nope' }),
    });
    expect(result.outcome).toBe('failed');
    expect(calls).toHaveLength(2);
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts.every((attempt) => attempt.model === 'strong-model')).toBe(true);
  });

  it('never exceeds two automatic attempts', async () => {
    const { transport, calls } = sequenceTransport([
      () => chatResponse('bad 1'),
      () => chatResponse('bad 2'),
    ]);
    const client = createAiClient(baseConfig, transport);
    const result = await client.completeTask({
      task: 'narrate_beat',
      system: 'sys',
      user: 'usr',
      validate: () => ({ ok: false, errorReport: 'still nope' }),
    });
    expect(result.outcome).toBe('failed');
    expect(calls).toHaveLength(2);
    expect(result.attempts).toHaveLength(2);
  });

  it('retries the same model once after a transport error', async () => {
    const { transport, calls } = sequenceTransport([
      () => {
        throw new Error('network down');
      },
      () => chatResponse('good after retry'),
    ]);
    const client = createAiClient(baseConfig, transport);
    const result = await client.completeTask({
      task: 'narrate_beat',
      system: 'sys',
      user: 'usr',
      validate: (text) => ({ ok: text === 'good after retry' }),
    });
    expect(result.outcome).toBe('ok');
    expect(calls).toHaveLength(2);
    if (result.outcome !== 'ok') throw new Error('expected ok');
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0]?.outcome).toBe('transport_error');
  });

  it('preserves the exact failed response text, request, and transport error', async () => {
    const { transport } = sequenceTransport([
      () => new Response('provider unavailable', { status: 503 }),
    ]);
    const result = await createAiClient(baseConfig, transport).completeTask({
      task: 'narrate_beat',
      system: 'sys',
      user: 'usr',
      validate: () => ({ ok: true }),
    });
    expect(result.outcome).toBe('failed');
    expect(result.attempts[0]?.responseText).toBe('provider unavailable');
    expect(result.attempts[0]?.errorMessage).toBe('HTTP 503');
    expect(result.attempts[0]?.request).toEqual(
      expect.objectContaining({ url: 'https://api.example.com/v1/chat/completions' }),
    );
  });

  it('preserves a malformed successful HTTP body when transport parsing fails', async () => {
    const { transport } = sequenceTransport([
      () => new Response('not-json-at-the-wire', { status: 200 }),
    ]);
    const result = await createAiClient(baseConfig, transport).completeTask({
      task: 'narrate_beat',
      system: 'sys',
      user: 'usr',
      validate: () => ({ ok: true }),
    });
    expect(result.outcome).toBe('failed');
    expect(result.attempts[0]?.responseText).toBe('not-json-at-the-wire');
    expect(result.attempts[0]?.outcome).toBe('transport_error');
  });

  it('aborts on timeout and retries the same model', async () => {
    let callIndex = 0;
    const transport: typeof fetch = async (_url, init) => {
      callIndex++;
      if (callIndex === 1) {
        return new Promise((resolve, reject) => {
          const signal = init?.signal;
          const timer = setTimeout(() => resolve(chatResponse('too slow')), 500);
          signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        });
      }
      return chatResponse('good after retry');
    };
    const shortTimeoutConfig: AiConfig = {
      ...baseConfig,
      tasks: { narrate_beat: { ...baseConfig.tasks['narrate_beat']!, timeoutMs: 20 } },
    };
    const client = createAiClient(shortTimeoutConfig, transport);
    const result = await client.completeTask({
      task: 'narrate_beat',
      system: 'sys',
      user: 'usr',
      validate: (text) => ({ ok: text === 'good after retry' }),
    });
    expect(result.outcome).toBe('ok');
    if (result.outcome !== 'ok') throw new Error('expected ok');
    expect(result.attempts[0]?.outcome).toBe('timeout');
  }, 10000);
});

describe('createAiClient — required configuration', () => {
  const refuse: typeof fetch = async () => {
    throw new Error('transport should not be called for invalid configuration');
  };

  it('fails immediately when the task has no config entry', async () => {
    const client = createAiClient(baseConfig, refuse);
    const result = await client.completeTask({
      task: 'unknown_task',
      system: 's',
      user: 'u',
      validate: () => ({ ok: true }),
    });
    expect(result).toEqual({
      outcome: 'failed',
      attempts: [],
      errorMessage: 'no AI configuration for task "unknown_task"',
    });
  });

  it('calls a configured bearerless endpoint and omits the authorization header', async () => {
    const noKeyConfig: AiConfig = {
      endpoints: { default: { baseUrl: 'https://api.example.com/v1' } },
      tasks: {
        narrate_beat: {
          model: 'm',
          endpoint: 'default',
          structuredOutput: 'instructed',
          timeoutMs: 5000,
        },
      },
    };
    const { transport, calls } = sequenceTransport([() => chatResponse('ok')]);
    const client = createAiClient(noKeyConfig, transport);
    const result = await client.completeTask({
      task: 'narrate_beat',
      system: 's',
      user: 'u',
      validate: () => ({ ok: true }),
    });
    expect(result.outcome).toBe('ok');
    expect(calls[0]?.authorization).toBeNull();
  });
});

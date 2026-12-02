import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { LLMClient, getLLMClient, resetLLMClient } from '../src/core/llm.js';
import { loadConfig, resetConfigCache } from '../src/core/config.js';
import { z } from 'zod';

// Use vi.hoisted to define mock factory at top level
const { mockCreate, mockOpenAIClient, MockAPIError } = vi.hoisted(() => {
  const mockCreate = vi.fn();
  
  class MockAPIError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.name = 'APIError';
      this.status = status;
    }
  }
  
  return {
    mockCreate,
    mockOpenAIClient: {
      chat: {
        completions: {
          create: mockCreate,
        },
      },
    },
    MockAPIError,
  };
});

// Mock the OpenAI module using the hoisted factory
vi.mock('openai', () => ({
  default: vi.fn().mockImplementation(() => mockOpenAIClient),
  APIError: MockAPIError,
}));

const TEST_PREFS_PATH = new URL('../profile/preferences.yaml.example', import.meta.url).pathname;

describe('llm', () => {
  beforeEach(() => {
    resetConfigCache();
    resetLLMClient();
    
    // Set up test env
    process.env.OPENROUTER_API_KEY = 'test-api-key-12345';
    process.env.OPENROUTER_FAST_MODEL = 'openai/gpt-4o-mini';
    process.env.OPENROUTER_SMART_MODEL = 'openai/gpt-4o';
    process.env.DATABASE_PATH = './data/test.db';
    process.env.LOG_LEVEL = 'info';
    
    loadConfig(TEST_PREFS_PATH);
    
    // Reset mock
    mockCreate.mockReset();
  });

  afterEach(() => {
    vi.resetModules();
    resetConfigCache();
    resetLLMClient();
    vi.clearAllMocks();
  });

  function createMockResponse(content: string, usage = { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 }, model = 'openai/gpt-4o-mini') {
    return {
      id: 'chatcmpl-test123',
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content },
          finish_reason: 'stop',
        },
      ],
      usage,
      object: 'chat.completion',
      created: Date.now(),
    };
  }

  it('completes structured output with valid Zod schema', async () => {
    const schema = z.object({
      name: z.string(),
      age: z.number(),
      skills: z.array(z.string()),
    });
    
    mockCreate.mockResolvedValue(createMockResponse(JSON.stringify({
      name: 'John Doe',
      age: 30,
      skills: ['TypeScript', 'React', 'Node.js'],
    })));
    
    const client = new LLMClient();
    const result = await client.complete(schema, [
      { role: 'user', content: 'Generate a person profile' },
    ]);
    
    expect(result.data).toEqual({
      name: 'John Doe',
      age: 30,
      skills: ['TypeScript', 'React', 'Node.js'],
    });
    expect(result.usage.promptTokens).toBe(10);
    expect(result.usage.completionTokens).toBe(20);
    expect(result.usage.totalTokens).toBe(30);
    expect(result.model).toBe('openai/gpt-4o-mini');
  });

  it('throws when LLM response fails Zod validation', async () => {
    const schema = z.object({
      name: z.string(),
      age: z.number(),
    });
    
    mockCreate.mockResolvedValue(createMockResponse(JSON.stringify({
      name: 'John Doe',
      age: 'thirty', // Invalid type
    })));
    
    const client = new LLMClient();
    
    await expect(client.complete(schema, [
      { role: 'user', content: 'Generate a person profile' },
    ])).rejects.toThrow('LLM response validation failed');
  });

  it('throws when LLM returns invalid JSON', async () => {
    const schema = z.object({
      name: z.string(),
    });
    
    mockCreate.mockResolvedValue(createMockResponse('not valid json'));
    
    const client = new LLMClient();
    
    await expect(client.complete(schema, [
      { role: 'user', content: 'Generate a person profile' },
    ])).rejects.toThrow('Failed to parse LLM response as JSON');
  });

  it('uses smart model when useSmartModel is true', async () => {
    const schema = z.object({ result: z.string() });
    
    mockCreate.mockResolvedValue(createMockResponse(JSON.stringify({ result: 'ok' }), undefined, 'openai/gpt-4o'));
    
    const client = new LLMClient();
    const result = await client.complete(schema, [
      { role: 'user', content: 'Test' },
    ], { useSmartModel: true });
    
    expect(result.model).toBe('openai/gpt-4o');
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'openai/gpt-4o' })
    );
  });

  it('allows overriding model via settings', async () => {
    const schema = z.object({ result: z.string() });
    
    mockCreate.mockResolvedValue(createMockResponse(JSON.stringify({ result: 'ok' }), undefined, 'custom/model'));
    
    const client = new LLMClient();
    const result = await client.complete(schema, [
      { role: 'user', content: 'Test' },
    ], { model: 'custom/model' });
    
    expect(result.model).toBe('custom/model');
  });

  it('retries on retryable errors with exponential backoff', async () => {
    const schema = z.object({ result: z.string() });
    
    const error = new MockAPIError('Rate limited', 429);
    
    mockCreate
      .mockRejectedValueOnce(error)
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(createMockResponse(JSON.stringify({ result: 'success' })));
    
    const client = new LLMClient();
    const result = await client.complete(schema, [
      { role: 'user', content: 'Test' },
    ]);
    
    expect(result.data.result).toBe('success');
    expect(mockCreate).toHaveBeenCalledTimes(3);
  });

  it('does not retry on non-retryable errors', async () => {
    const schema = z.object({ result: z.string() });
    
    const error = new MockAPIError('Invalid request', 400);
    
    mockCreate.mockRejectedValue(error);
    
    const client = new LLMClient();
    
    await expect(client.complete(schema, [
      { role: 'user', content: 'Test' },
    ])).rejects.toThrow('Invalid request');
    
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it('accumulates usage across multiple calls', async () => {
    const schema = z.object({ result: z.string() });
    
    mockCreate
      .mockResolvedValueOnce(createMockResponse(JSON.stringify({ result: '1' }), { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }))
      .mockResolvedValueOnce(createMockResponse(JSON.stringify({ result: '2' }), { prompt_tokens: 20, completion_tokens: 20, total_tokens: 40 }));
    
    const client = new LLMClient();
    await client.complete(schema, [{ role: 'user', content: 'Test 1' }]);
    await client.complete(schema, [{ role: 'user', content: 'Test 2' }]);
    
    const usage = client.getTotalUsage();
    expect(usage.promptTokens).toBe(30);
    expect(usage.completionTokens).toBe(30);
    expect(usage.totalTokens).toBe(60);
    expect(usage.estimatedCostUSD).toBeGreaterThan(0);
  });

  it('resetUsage clears accumulated usage', async () => {
    const schema = z.object({ result: z.string() });
    
    mockCreate.mockResolvedValue(createMockResponse(JSON.stringify({ result: '1' }), { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }));
    
    const client = new LLMClient();
    await client.complete(schema, [{ role: 'user', content: 'Test' }]);
    
    client.resetUsage();
    const usage = client.getTotalUsage();
    
    expect(usage.promptTokens).toBe(0);
    expect(usage.completionTokens).toBe(0);
    expect(usage.totalTokens).toBe(0);
    expect(usage.estimatedCostUSD).toBe(0);
  });

  it('completeText returns raw text response', async () => {
    mockCreate.mockResolvedValue(createMockResponse('Hello, world!', { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 }));
    
    const client = new LLMClient();
    const result = await client.completeText([
      { role: 'user', content: 'Say hello' },
    ]);
    
    expect(result.data).toBe('Hello, world!');
    expect(result.usage.totalTokens).toBe(10);
  });

  it('calculates cost based on model pricing', async () => {
    const schema = z.object({ result: z.string() });
    
    // gpt-4o: $5/1M input, $15/1M output
    mockCreate.mockResolvedValue(createMockResponse(
      JSON.stringify({ result: 'test' }),
      { prompt_tokens: 1_000_000, completion_tokens: 1_000_000, total_tokens: 2_000_000 },
      'openai/gpt-4o'
    ));
    
    const client = new LLMClient();
    const result = await client.complete(schema, [
      { role: 'user', content: 'Test' },
    ], { useSmartModel: true });
    
    // Expected: (1M/1M * $5) + (1M/1M * $15) = $20
    expect(result.usage.estimatedCostUSD).toBe(20);
  });

  it('getLLMClient returns singleton', () => {
    const client1 = getLLMClient();
    const client2 = getLLMClient();
    
    expect(client1).toBe(client2);
  });

  it('resetLLMClient creates new instance', () => {
    const client1 = getLLMClient();
    resetLLMClient();
    const client2 = getLLMClient();
    
    expect(client1).not.toBe(client2);
  });
});
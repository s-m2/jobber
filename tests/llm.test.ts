import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { z } from 'zod';

// Mock OpenAI before importing the module
const mockCreate = vi.fn();

vi.mock('openai', () => {
  return {
    default: vi.fn().mockImplementation(() => ({
      chat: {
        completions: {
          create: mockCreate,
        },
      },
    })),
  };
});

import { getLLMClient, resetLLMClient, llmCall, llmFastCall, llmSmartCall } from '../src/core/llm.js';

describe('LLM Client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetLLMClient();
    // Set required env
    process.env.OPENROUTER_API_KEY = 'test-key';
  });

  afterEach(() => {
    resetLLMClient();
  });

  describe('llmCall', () => {
    const testSchema = z.object({
      name: z.string(),
      age: z.number(),
    });

    it('should return validated data on success', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: '{"name": "John", "age": 30}' } }],
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
        model: 'gpt-4o-mini',
      });

      const result = await llmCall({
        schema: testSchema,
        systemPrompt: 'You are a helpful assistant.',
        userPrompt: 'Return JSON with name and age.',
        tier: 'fast',
      });

      expect(result.data).toEqual({ name: 'John', age: 30 });
      expect(result.usage.promptTokens).toBe(100);
      expect(result.usage.completionTokens).toBe(50);
      expect(result.usage.totalTokens).toBe(150);
      expect(result.model).toBe('gpt-4o-mini');
      expect(result.tier).toBe('fast');
    });

    it('should use smart model by default', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: '{"name": "Jane", "age": 25}' } }],
        usage: { prompt_tokens: 50, completion_tokens: 25, total_tokens: 75 },
        model: 'gpt-4o',
      });

      const result = await llmCall({
        schema: testSchema,
        systemPrompt: 'Test',
        userPrompt: 'Test',
      });

      expect(result.tier).toBe('smart');
      expect(result.model).toBe('gpt-4o'); // default smart model
    });

    it('should throw on validation error', async () => {
      // missing age in response
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: '{"name": "John"}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        model: 'gpt-4o-mini',
      });

      await expect(
        llmCall({
          schema: testSchema,
          systemPrompt: 'Test',
          userPrompt: 'Test',
        })
      ).rejects.toThrow('LLM response validation failed');
    });

    it('should throw on empty response', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: '' } }],
        usage: { prompt_tokens: 10, completion_tokens: 0, total_tokens: 10 },
        model: 'gpt-4o-mini',
      });

      await expect(
        llmCall({
          schema: testSchema,
          systemPrompt: 'Test',
          userPrompt: 'Test',
          maxRetries: 0, // Don't retry for this test
        })
      ).rejects.toThrow('Empty response from LLM');
    });

    it('should throw on invalid JSON', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'not valid json' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        model: 'gpt-4o-mini',
      });

      await expect(
        llmCall({
          schema: testSchema,
          systemPrompt: 'Test',
          userPrompt: 'Test',
          maxRetries: 0, // Don't retry for this test
        })
      ).rejects.toThrow('Failed to parse JSON response');
    });

    it('should retry on network error and succeed', async () => {
      mockCreate
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce({
          choices: [{ message: { content: '{"name": "Retry", "age": 40}' } }],
          usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
          model: 'gpt-4o-mini',
        });

      const result = await llmCall({
        schema: testSchema,
        systemPrompt: 'Test',
        userPrompt: 'Test',
        maxRetries: 2,
        retryDelayMs: 1, // Fast retry for tests
      });

      expect(result.data).toEqual({ name: 'Retry', age: 40 });
      expect(mockCreate).toHaveBeenCalledTimes(2);
    });

    it('should throw after max retries exhausted', async () => {
      mockCreate.mockRejectedValue(new Error('Persistent network error'));

      await expect(
        llmCall({
          schema: testSchema,
          systemPrompt: 'Test',
          userPrompt: 'Test',
          maxRetries: 2,
          retryDelayMs: 1,
        })
      ).rejects.toThrow('LLM call failed after 3 attempts');

      expect(mockCreate).toHaveBeenCalledTimes(3);
    });

    it('should not retry on validation error', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: '{"invalid": true}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        model: 'gpt-4o-mini',
      });

      await expect(
        llmCall({
          schema: testSchema,
          systemPrompt: 'Test',
          userPrompt: 'Test',
          maxRetries: 3,
        })
      ).rejects.toThrow('LLM response validation failed');

      expect(mockCreate).toHaveBeenCalledTimes(1);
    });
  });

  describe('llmFastCall / llmSmartCall', () => {
    it('llmFastCall should use fast tier', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: '{"result": "fast"}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        model: 'gpt-4o-mini',
      });

      const result = await llmFastCall({
        schema: z.object({ result: z.string() }),
        systemPrompt: 'Test',
        userPrompt: 'Test',
      });

      expect(result.tier).toBe('fast');
    });

    it('llmSmartCall should use smart tier', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: '{"result": "smart"}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        model: 'gpt-4o',
      });

      const result = await llmSmartCall({
        schema: z.object({ result: z.string() }),
        systemPrompt: 'Test',
        userPrompt: 'Test',
      });

      expect(result.tier).toBe('smart');
    });
  });

  describe('Cost Tracking', () => {
    it('should accumulate total usage across calls', async () => {
      resetLLMClient();
      const client = getLLMClient();

      mockCreate
        .mockResolvedValueOnce({
          choices: [{ message: { content: '{"v": 1}' } }],
          usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
          model: 'gpt-4o-mini',
        })
        .mockResolvedValueOnce({
          choices: [{ message: { content: '{"v": 2}' } }],
          usage: { prompt_tokens: 200, completion_tokens: 100, total_tokens: 300 },
          model: 'gpt-4o',
        });

      await client.call({
        schema: z.object({ v: z.number() }),
        systemPrompt: 'Test',
        userPrompt: 'Test 1',
        tier: 'fast',
      });

      await client.call({
        schema: z.object({ v: z.number() }),
        systemPrompt: 'Test',
        userPrompt: 'Test 2',
        tier: 'smart',
      });

      const total = client.getTotalUsage();
      expect(total.promptTokens).toBe(300);
      expect(total.completionTokens).toBe(150);
      expect(total.totalTokens).toBe(450);
      expect(total.estimatedCostUsd).toBeGreaterThan(0);
    });

    it('should reset total usage', async () => {
      resetLLMClient();
      const client = getLLMClient();

      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: '{"v": 1}' } }],
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
        model: 'gpt-4o-mini',
      });

      await client.call({
        schema: z.object({ v: z.number() }),
        systemPrompt: 'Test',
        userPrompt: 'Test',
      });

      client.resetTotalUsage();
      const total = client.getTotalUsage();

      expect(total.promptTokens).toBe(0);
      expect(total.completionTokens).toBe(0);
      expect(total.totalTokens).toBe(0);
      expect(total.estimatedCostUsd).toBe(0);
    });
  });

  describe('Model Pricing', () => {
    it('should calculate cost for known models', async () => {
      resetLLMClient();
      const client = getLLMClient();

      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: '{"v": 1}' } }],
        usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000, total_tokens: 2_000_000 },
        model: 'gpt-4o-mini',
      });

      await client.call({
        schema: z.object({ v: z.number() }),
        systemPrompt: 'Test',
        userPrompt: 'Test',
        tier: 'fast',
      });

      const usage = client.getTotalUsage();
      // gpt-4o-mini: $0.15/M input, $0.60/M output
      // 1M input = $0.15, 1M output = $0.60, total = $0.75
      expect(usage.estimatedCostUsd).toBeCloseTo(0.75, 2);
    });

    it('should use fallback pricing for unknown models', async () => {
      resetLLMClient();
      const client = getLLMClient();

      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: '{"v": 1}' } }],
        usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000, total_tokens: 2_000_000 },
        model: 'unknown-model-v123',
      });

      await client.call({
        schema: z.object({ v: z.number() }),
        systemPrompt: 'Test',
        userPrompt: 'Test',
      });

      const usage = client.getTotalUsage();
      // Fallback: $1.00/M input, $3.00/M output = $4.00 total
      expect(usage.estimatedCostUsd).toBeCloseTo(4.0, 2);
    });
  });
});
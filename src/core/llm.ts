import OpenAI from 'openai';
import { z } from 'zod';
import { getEnv } from './config.js';

// ============================================================================
// Types & Schemas
// ============================================================================

export type ModelTier = 'fast' | 'smart';

export interface LLMUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
}

export interface LLMResponse<T> {
  data: T;
  usage: LLMUsage;
  model: string;
  tier: ModelTier;
}

export interface LLMOptions<T> {
  schema: z.ZodSchema<T>;
  systemPrompt: string;
  userPrompt: string;
  tier?: ModelTier;
  temperature?: number;
  maxTokens?: number;
  maxRetries?: number;
  retryDelayMs?: number;
}

// Pricing per 1M tokens (USD) - updated periodically
const MODEL_PRICING: Record<string, { input: number; output: number }> = {
  // OpenRouter models (approximate)
  'openrouter/auto': { input: 0.5, output: 1.5 },
  'openrouter/gpt-4o': { input: 5.0, output: 15.0 },
  'openrouter/gpt-4o-mini': { input: 0.15, output: 0.6 },
  'openrouter/claude-3.5-sonnet': { input: 3.0, output: 15.0 },
  'openrouter/claude-3-haiku': { input: 0.25, output: 1.25 },
  'openrouter/llama-3.1-70b': { input: 0.9, output: 0.9 },
  'openrouter/llama-3.1-8b': { input: 0.1, output: 0.1 },
  // Direct OpenAI
  'gpt-4o': { input: 5.0, output: 15.0 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4-turbo': { input: 10.0, output: 30.0 },
  // Anthropic direct
  'claude-3-5-sonnet-20241022': { input: 3.0, output: 15.0 },
  'claude-3-haiku-20240307': { input: 0.25, output: 1.25 },
};

// ============================================================================
// LLM Client
// ============================================================================

export class LLMClient {
  private client: OpenAI;
  private fastModel: string;
  private smartModel: string;
  private totalUsage: LLMUsage = {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
  };

  constructor(overrides?: { fastModel?: string; smartModel?: string }) {
    const env = getEnv();
    this.client = new OpenAI({
      apiKey: env.OPENROUTER_API_KEY,
      baseURL: env.OPENAI_BASE_URL,
      defaultHeaders: {
        'HTTP-Referer': 'https://github.com/jobber',
        'X-Title': 'Jobber',
      },
    });
    this.fastModel = overrides?.fastModel ?? env.FAST_MODEL;
    this.smartModel = overrides?.smartModel ?? env.SMART_MODEL;
  }

  getModel(tier: ModelTier): string {
    return tier === 'fast' ? this.fastModel : this.smartModel;
  }

  getPricing(model: string): { input: number; output: number } {
    // Try exact match first
    if (MODEL_PRICING[model]) return MODEL_PRICING[model];
    // Try prefix match for versioned models
    for (const [key, pricing] of Object.entries(MODEL_PRICING)) {
      if (model.startsWith(key)) return pricing;
    }
    // Default fallback
    return { input: 1.0, output: 3.0 };
  }

  calculateCost(model: string, promptTokens: number, completionTokens: number): number {
    const pricing = this.getPricing(model);
    return (promptTokens / 1_000_000) * pricing.input + (completionTokens / 1_000_000) * pricing.output;
  }

  async sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async call<T>(options: LLMOptions<T>): Promise<LLMResponse<T>> {
    const {
      schema,
      systemPrompt,
      userPrompt,
      tier = 'smart',
      temperature = 0.1,
      maxTokens = 4096,
      maxRetries = 3,
      retryDelayMs = 1000,
    } = options;

    const model = this.getModel(tier);
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const completion = await this.client.chat.completions.create({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature,
          max_tokens: maxTokens,
          response_format: { type: 'json_object' },
        });

        // Use the model from the response if available (e.g., OpenRouter returns actual model)
        const responseModel = completion.model ?? model;

        const content = completion.choices[0]?.message?.content;
        if (!content) {
          throw new Error('Empty response from LLM');
        }

        let parsed: unknown;
        try {
          const cleaned = content
            .trim()
            .replace(/^```(?:json)?\s*\n?/i, '')
            .replace(/\n?```\s*$/i, '')
            .trim();
          parsed = JSON.parse(cleaned);
        } catch (e) {
          throw new Error(`Failed to parse JSON response: ${(e as Error).message}`);
        }

        // Validate with Zod schema
        const validated = schema.parse(parsed);

        const promptTokens = completion.usage?.prompt_tokens ?? 0;
        const completionTokens = completion.usage?.completion_tokens ?? 0;
        const totalTokens = completion.usage?.total_tokens ?? promptTokens + completionTokens;
        const estimatedCostUsd = this.calculateCost(responseModel, promptTokens, completionTokens);

        const usage: LLMUsage = {
          promptTokens,
          completionTokens,
          totalTokens,
          estimatedCostUsd,
        };

        // Accumulate totals
        this.totalUsage.promptTokens += promptTokens;
        this.totalUsage.completionTokens += completionTokens;
        this.totalUsage.totalTokens += totalTokens;
        this.totalUsage.estimatedCostUsd += estimatedCostUsd;

        return {
          data: validated,
          usage,
          model: responseModel,
          tier,
        };
      } catch (error) {
        lastError = error as Error;

        // Don't retry on validation errors
        if (error instanceof z.ZodError) {
          throw new Error(`LLM response validation failed: ${error.errors.map(e => `${e.path.join('.')}: ${e.message}`).join('; ')}`);
        }

        // Retry on network/rate limit errors
        if (attempt < maxRetries) {
          const delay = retryDelayMs * Math.pow(2, attempt); // Exponential backoff
          await this.sleep(delay);
          continue;
        }
      }
    }

    throw new Error(`LLM call failed after ${maxRetries + 1} attempts: ${lastError?.message}`);
  }

  getTotalUsage(): LLMUsage {
    return { ...this.totalUsage };
  }

  resetTotalUsage(): void {
    this.totalUsage = {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
    };
  }
}

export function createLLMClient(overrides?: { fastModel?: string; smartModel?: string }): LLMClient {
  return new LLMClient(overrides);
}

// Singleton instance
let clientInstance: LLMClient | null = null;

export function getLLMClient(): LLMClient {
  if (!clientInstance) {
    clientInstance = new LLMClient();
  }
  return clientInstance;
}

export function resetLLMClient(): void {
  clientInstance = null;
}

// ============================================================================
// Convenience Functions
// ============================================================================

export async function llmCall<T>(options: LLMOptions<T>): Promise<LLMResponse<T>> {
  const client = getLLMClient();
  return client.call(options);
}

export async function llmFastCall<T>(options: Omit<LLMOptions<T>, 'tier'>): Promise<LLMResponse<T>> {
  return llmCall({ ...options, tier: 'fast' });
}

export async function llmSmartCall<T>(options: Omit<LLMOptions<T>, 'tier'>): Promise<LLMResponse<T>> {
  return llmCall({ ...options, tier: 'smart' });
}
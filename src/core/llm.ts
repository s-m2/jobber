import OpenAI from 'openai';
import { z } from 'zod';
import { getEnv } from './config.js';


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
  responseFormat?: 'json_object' | 'text';
  plainText?: boolean;
}

const MODEL_PRICING: Record<string, { input: number; output: number }> = {
  'openrouter/auto': { input: 0.5, output: 1.5 },
  'openrouter/gpt-4o': { input: 5.0, output: 15.0 },
  'openrouter/gpt-4o-mini': { input: 0.15, output: 0.6 },
  'openrouter/claude-3.5-sonnet': { input: 3.0, output: 15.0 },
  'openrouter/claude-3-haiku': { input: 0.25, output: 1.25 },
  'openrouter/llama-3.1-70b': { input: 0.9, output: 0.9 },
  'openrouter/llama-3.1-8b': { input: 0.1, output: 0.1 },
  'gpt-4o': { input: 5.0, output: 15.0 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4-turbo': { input: 10.0, output: 30.0 },
  'claude-3-5-sonnet-20241022': { input: 3.0, output: 15.0 },
  'claude-3-haiku-20240307': { input: 0.25, output: 1.25 },
};


function isReasoningModel(model: string): boolean {
  const lower = model.toLowerCase();
  return lower.includes('nemotron') || lower.includes('reasoning') || lower.includes('r1') || lower.includes('o1');
}

function extractJsonObject(text: string): unknown {
  const startIdx = text.indexOf('{');
  if (startIdx === -1) return null;

  let depth = 0;
  let inString = false;
  let escape = false;

  for (let i = startIdx; i < text.length; i++) {
    const ch = text[i];

    if (escape) {
      escape = false;
      continue;
    }
    if (ch === '\\') {
      escape = true;
      continue;
    }
    if (inString) {
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') depth++;
    if (ch === '}') {
      depth--;
      if (depth === 0) {
        const candidate = text.slice(startIdx, i + 1);
        try {
          return JSON.parse(candidate);
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}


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
    if (model.includes(':free')) return { input: 0, output: 0 };
    if (MODEL_PRICING[model]) return MODEL_PRICING[model];
    for (const [key, pricing] of Object.entries(MODEL_PRICING)) {
      if (model.startsWith(key)) return pricing;
    }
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
      maxTokens = 6144,
      maxRetries = 3,
      retryDelayMs = 1000,
      responseFormat = 'text',
      plainText = false,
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
          ...(responseFormat === 'json_object' && !isReasoningModel(model)
            ? { response_format: { type: 'json_object' } }
            : {}),
        });

        const responseModel = completion.model ?? model;

        const message = completion.choices[0]?.message as {
          content?: string;
          reasoning?: string;
        };
        let content = message?.content;
        if (!content) {
          const reasoning = message?.reasoning;
          if (reasoning && typeof reasoning === 'string' && reasoning.trim().length > 0) {
            const extracted = extractJsonObject(reasoning);
            if (extracted) {
              content = JSON.stringify(extracted);
            } else {
              throw new Error(`Empty response from LLM (reasoning only, no content): ${reasoning.slice(0, 200)}`);
            }
          } else {
            throw new Error('Empty response from LLM');
          }
        }

        let parsed: unknown;
        if (plainText) {
          parsed = content;
        } else {
          try {
            const cleaned = content
              .trim()
              .replace(/^```(?:json)?\s*\n?/i, '')
              .replace(/\n?```\s*$/i, '')
              .trim();
            parsed = JSON.parse(cleaned);
          } catch (e) {
            const extracted = extractJsonObject(content);
            if (extracted) {
              parsed = extracted;
            } else {
              throw new Error(`Failed to parse JSON response: ${(e as Error).message}`, { cause: e });
            }
          }
        }

        const validated = schema.parse(parsed);

        const promptTokens = completion.usage?.prompt_tokens ?? 0;
        const completionTokens = completion.usage?.completion_tokens ?? 0;
        const totalTokens = completion.usage?.total_tokens ?? promptTokens + completionTokens;
        const usageRaw = completion.usage as { cost?: number } | undefined;
        const openrouterCost = usageRaw?.cost;
        const estimatedCostUsd =
          openrouterCost !== undefined ? openrouterCost : this.calculateCost(responseModel, promptTokens, completionTokens);

        const usage: LLMUsage = {
          promptTokens,
          completionTokens,
          totalTokens,
          estimatedCostUsd,
        };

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

        if (error instanceof z.ZodError) {
          throw new Error(`LLM response validation failed: ${error.errors.map(e => `${e.path.join('.')}: ${e.message}`).join('; ')}`, { cause: error });
        }

        if (attempt < maxRetries) {
          const delay = retryDelayMs * Math.pow(2, attempt); 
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
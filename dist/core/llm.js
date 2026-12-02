import OpenAI, { APIError } from 'openai';
import { getConfig } from './config.js';
// Token pricing per 1M tokens (USD) - update as needed
const MODEL_PRICING = {
    'openai/gpt-4o': { input: 5.00, output: 15.00 },
    'openai/gpt-4o-mini': { input: 0.15, output: 0.60 },
    'openai/gpt-4-turbo': { input: 10.00, output: 30.00 },
    'anthropic/claude-3.5-sonnet': { input: 3.00, output: 15.00 },
    'anthropic/claude-3.5-haiku': { input: 0.80, output: 4.00 },
    'google/gemini-1.5-pro': { input: 3.50, output: 10.50 },
    'google/gemini-1.5-flash': { input: 0.075, output: 0.30 },
    'meta-llama/llama-3.1-405b-instruct': { input: 3.00, output: 3.00 },
    'meta-llama/llama-3.1-70b-instruct': { input: 0.80, output: 0.80 },
    'meta-llama/llama-3.1-8b-instruct': { input: 0.05, output: 0.05 },
    'mistralai/mistral-large': { input: 2.00, output: 6.00 },
    'mistralai/mistral-nemo': { input: 0.15, output: 0.15 },
};
function getPricing(model) {
    if (MODEL_PRICING[model])
        return MODEL_PRICING[model];
    for (const [key, pricing] of Object.entries(MODEL_PRICING)) {
        if (model.includes(key) || key.includes(model))
            return pricing;
    }
    return { input: 1.00, output: 3.00 };
}
function calculateCost(usage, model) {
    const pricing = getPricing(model);
    const inputCost = (usage.prompt_tokens / 1_000_000) * pricing.input;
    const outputCost = (usage.completion_tokens / 1_000_000) * pricing.output;
    return Number((inputCost + outputCost).toFixed(6));
}
function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}
function isRetryableError(error) {
    if (error instanceof APIError) {
        return error.status === 429 || error.status >= 500;
    }
    if (error instanceof Error) {
        return error.name === 'ECONNRESET' ||
            error.name === 'ETIMEDOUT' ||
            error.name === 'ENOTFOUND' ||
            error.message.includes('network') ||
            error.message.includes('timeout');
    }
    return false;
}
function buildChatParams(model, messages, settings, jsonMode = false) {
    const config = getConfig();
    const params = {
        model,
        messages,
        temperature: settings?.temperature ?? config.preferences.llm.temperature,
        max_tokens: settings?.maxTokens ?? config.preferences.llm.max_tokens,
    };
    if (settings?.topP !== undefined)
        params.top_p = settings.topP;
    if (settings?.frequencyPenalty !== undefined)
        params.frequency_penalty = settings.frequencyPenalty;
    if (settings?.presencePenalty !== undefined)
        params.presence_penalty = settings.presencePenalty;
    if (settings?.seed !== undefined)
        params.seed = settings.seed;
    if (jsonMode)
        params.response_format = { type: 'json_object' };
    return params;
}
export class LLMClient {
    client;
    defaultFastModel;
    defaultSmartModel;
    totalUsage = {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        estimatedCostUSD: 0,
    };
    constructor(apiKey, baseURL) {
        const config = getConfig();
        this.defaultFastModel = config.env.OPENROUTER_FAST_MODEL;
        this.defaultSmartModel = config.env.OPENROUTER_SMART_MODEL;
        this.client = new OpenAI({
            apiKey: apiKey || config.env.OPENROUTER_API_KEY,
            baseURL: baseURL || 'https://openrouter.ai/api/v1',
            defaultHeaders: {
                'HTTP-Referer': 'https://github.com/jobber',
                'X-Title': 'Jobber Autonomous Agent',
            },
            dangerouslyAllowBrowser: false,
        });
    }
    getTotalUsage() {
        return { ...this.totalUsage };
    }
    resetUsage() {
        this.totalUsage = {
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            estimatedCostUSD: 0,
        };
    }
    async complete(schema, messages, settings) {
        const model = settings?.useSmartModel ? this.defaultSmartModel : this.defaultFastModel;
        const modelToUse = settings?.model || model;
        const response = await this.chatWithRetry(buildChatParams(modelToUse, messages, settings, true));
        const content = response.choices[0]?.message?.content;
        if (!content) {
            throw new Error('Empty response from LLM');
        }
        let parsed;
        try {
            parsed = JSON.parse(content);
        }
        catch (e) {
            throw new Error(`Failed to parse LLM response as JSON: ${e instanceof Error ? e.message : String(e)}`);
        }
        const validated = schema.safeParse(parsed);
        if (!validated.success) {
            const issues = validated.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('\n');
            throw new Error(`LLM response validation failed:\n${issues}\n\nRaw response:\n${content}`);
        }
        const usage = response.usage;
        const cost = calculateCost({ prompt_tokens: usage.prompt_tokens, completion_tokens: usage.completion_tokens }, modelToUse);
        const usageRecord = {
            promptTokens: usage.prompt_tokens,
            completionTokens: usage.completion_tokens,
            totalTokens: usage.total_tokens,
            estimatedCostUSD: cost,
        };
        this.accumulateUsage(usageRecord);
        return {
            data: validated.data,
            usage: usageRecord,
            model: modelToUse,
            responseId: response.id,
        };
    }
    async chatWithRetry(params, maxRetries = 3, baseDelayMs = 1000) {
        let lastError = null;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            try {
                return await this.client.chat.completions.create(params);
            }
            catch (error) {
                lastError = error instanceof Error ? error : new Error(String(error));
                if (attempt === maxRetries || !isRetryableError(error)) {
                    throw lastError;
                }
                const delay = baseDelayMs * Math.pow(2, attempt) + Math.random() * 1000;
                await sleep(delay);
            }
        }
        throw lastError;
    }
    async completeText(messages, settings) {
        const model = settings?.useSmartModel ? this.defaultSmartModel : this.defaultFastModel;
        const modelToUse = settings?.model || model;
        const response = await this.chatWithRetry(buildChatParams(modelToUse, messages, settings, false));
        const content = response.choices[0]?.message?.content ?? '';
        const usage = response.usage;
        const cost = calculateCost({ prompt_tokens: usage.prompt_tokens, completion_tokens: usage.completion_tokens }, modelToUse);
        const usageRecord = {
            promptTokens: usage.prompt_tokens,
            completionTokens: usage.completion_tokens,
            totalTokens: usage.total_tokens,
            estimatedCostUSD: cost,
        };
        this.accumulateUsage(usageRecord);
        return {
            data: content,
            usage: usageRecord,
            model: modelToUse,
            responseId: response.id,
        };
    }
    accumulateUsage(usage) {
        this.totalUsage.promptTokens += usage.promptTokens;
        this.totalUsage.completionTokens += usage.completionTokens;
        this.totalUsage.totalTokens += usage.totalTokens;
        this.totalUsage.estimatedCostUSD = Number((this.totalUsage.estimatedCostUSD + usage.estimatedCostUSD).toFixed(6));
    }
}
// Singleton instance
let clientInstance = null;
export function getLLMClient() {
    if (!clientInstance) {
        clientInstance = new LLMClient();
    }
    return clientInstance;
}
export function resetLLMClient() {
    clientInstance = null;
}
//# sourceMappingURL=llm.js.map
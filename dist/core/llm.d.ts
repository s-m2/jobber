import OpenAI from 'openai';
import { z, ZodSchema } from 'zod';
export interface LLMUsage {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCostUSD: number;
}
export interface LLMResponse<T> {
    data: T;
    usage: LLMUsage;
    model: string;
    responseId: string;
}
export interface LLMSettings {
    model?: string;
    temperature?: number;
    maxTokens?: number;
    topP?: number;
    frequencyPenalty?: number;
    presencePenalty?: number;
    seed?: number;
}
type ChatParams = OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming;
export declare class LLMClient {
    private client;
    private defaultFastModel;
    private defaultSmartModel;
    private totalUsage;
    constructor(apiKey?: string, baseURL?: string);
    getTotalUsage(): LLMUsage;
    resetUsage(): void;
    complete<T extends ZodSchema>(schema: T, messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[], settings?: LLMSettings & {
        useSmartModel?: boolean;
    }): Promise<LLMResponse<z.infer<T>>>;
    chatWithRetry(params: ChatParams, maxRetries?: number, baseDelayMs?: number): Promise<OpenAI.Chat.Completions.ChatCompletion>;
    completeText(messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[], settings?: LLMSettings & {
        useSmartModel?: boolean;
    }): Promise<LLMResponse<string>>;
    private accumulateUsage;
}
export declare function getLLMClient(): LLMClient;
export declare function resetLLMClient(): void;
export {};
//# sourceMappingURL=llm.d.ts.map
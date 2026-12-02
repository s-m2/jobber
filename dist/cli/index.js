#!/usr/bin/env node
import { Command } from 'commander';
import { loadConfig, getConfig } from '../core/config.js';
import { getLLMClient } from '../core/llm.js';
import { z } from 'zod';
const program = new Command();
program
    .name('jobber')
    .description('Autonomous Job Application Agent')
    .version('0.1.0')
    .option('-c, --config <path>', 'Path to preferences.yaml', 'profile/preferences.yaml')
    .option('-v, --verbose', 'Verbose output')
    .hook('preAction', (thisCommand) => {
    const opts = thisCommand.opts();
    try {
        loadConfig(opts.config);
        if (opts.verbose) {
            const config = getConfig();
            console.log('Config loaded successfully');
            console.log(`Track: ${config.preferences.work_authorization.track}`);
            console.log(`Fast model: ${config.env.OPENROUTER_FAST_MODEL}`);
            console.log(`Smart model: ${config.env.OPENROUTER_SMART_MODEL}`);
        }
    }
    catch (error) {
        console.error('Config error:', error instanceof Error ? error.message : String(error));
        process.exit(1);
    }
});
program
    .command('test-llm')
    .description('Test LLM connection with a simple prompt')
    .option('-s, --smart', 'Use smart model instead of fast model')
    .action(async (options) => {
    const client = getLLMClient();
    const schema = z.object({
        message: z.string(),
        timestamp: z.string(),
    });
    try {
        const result = await client.complete(schema, [
            { role: 'system', content: 'You are a helpful assistant. Respond with a JSON object containing a message and timestamp.' },
            { role: 'user', content: 'Say hello and include the current timestamp' },
        ], { useSmartModel: options.smart });
        console.log('LLM Response:');
        console.log(JSON.stringify(result.data, null, 2));
        console.log('\nUsage:');
        console.log(`  Prompt tokens: ${result.usage.promptTokens}`);
        console.log(`  Completion tokens: ${result.usage.completionTokens}`);
        console.log(`  Total tokens: ${result.usage.totalTokens}`);
        console.log(`  Estimated cost: $${result.usage.estimatedCostUSD.toFixed(6)}`);
        console.log(`  Model: ${result.model}`);
    }
    catch (error) {
        console.error('LLM test failed:', error instanceof Error ? error.message : String(error));
        process.exit(1);
    }
});
program
    .command('config')
    .description('Show current configuration')
    .action(() => {
    const config = getConfig();
    console.log('Environment:');
    console.log(`  OPENROUTER_FAST_MODEL: ${config.env.OPENROUTER_FAST_MODEL}`);
    console.log(`  OPENROUTER_SMART_MODEL: ${config.env.OPENROUTER_SMART_MODEL}`);
    console.log(`  DATABASE_PATH: ${config.env.DATABASE_PATH}`);
    console.log(`  LOG_LEVEL: ${config.env.LOG_LEVEL}`);
    console.log('\nPreferences:');
    console.log(`  Track: ${config.preferences.work_authorization.track}`);
    console.log(`  Name: ${config.preferences.personal.full_name}`);
    console.log(`  Email: ${config.preferences.personal.email}`);
    console.log(`  Roles: ${config.preferences.job_preferences.roles.join(', ')}`);
    console.log(`  Technologies: ${config.preferences.job_preferences.technologies.join(', ')}`);
    console.log(`  Fast model: ${config.preferences.llm.fast_model}`);
    console.log(`  Smart model: ${config.preferences.llm.smart_model}`);
});
program
    .command('usage')
    .description('Show LLM usage statistics')
    .action(() => {
    const client = getLLMClient();
    const usage = client.getTotalUsage();
    console.log('Total LLM Usage:');
    console.log(`  Prompt tokens: ${usage.promptTokens}`);
    console.log(`  Completion tokens: ${usage.completionTokens}`);
    console.log(`  Total tokens: ${usage.totalTokens}`);
    console.log(`  Estimated cost: $${usage.estimatedCostUSD.toFixed(6)}`);
});
program.parse(process.argv);
//# sourceMappingURL=index.js.map
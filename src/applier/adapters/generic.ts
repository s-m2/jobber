
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

import type { ApplyContext, ApplyResult, PendingQuestion } from '../types.js';
import type { AtsAdapter } from './types.js';
import { runFormEngine } from '../form-engine.js';
import { scanSnapshotForBlockers } from '../safety.js';
import { createCamofoxClient } from '../camofox-client.js';
import { type LLMClient } from '../../core/llm.js';


const GenericFormAnalysisSchema = z.object({
  
  isMultiStepAccountCreation: z.boolean().default(false),
  
  isCaptcha: z.boolean().default(false),
  
  isLoginWall: z.boolean().default(false),
  
  confidence: z.number().min(0).max(100),
  
  reason: z.string(),
  
  fieldAnswers: z
    .array(
      z.object({
        fieldRef: z.string(),
        answer: z.string(),
      })
    )
    .default([]),
  
  submitButtonRef: z.string().optional(),
});

type GenericFormAnalysis = z.infer<typeof GenericFormAnalysisSchema>;


const KNOWN_ATS_DOMAINS = [
  'boards.greenhouse.io',
  'greenhouse.io',
  'jobs.lever.co',
  'lever.co',
  'jobs.ashbyhq.com',
  'ashbyhq.com',
  'justjoin.it',
  'nofluffjobs.com',
  'dice.com',
  'myworkdayjobs.com',
  'workday.com',
  'linkedin.com/jobs',
  'linkedin.com/easy-apply',
  'indeed.com/apply',
  'indeed.com/viewjob',
];

function isKnownAtsUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return KNOWN_ATS_DOMAINS.some((d) => lower.includes(d));
}


function makeSessionIds(ctx: ApplyContext): { userId: string; sessionKey: string } {
  return {
    userId: `agent-${ctx.workspaceId}`,
    sessionKey: `apply-${ctx.applicationId}`,
  };
}


function saveScreenshot(
  buffer: Uint8Array,
  ctx: ApplyContext,
  prefix: string
): string {
  mkdirSync(ctx.artifactsDir, { recursive: true });
  const fileName = `${prefix}-${ctx.applicationId}-${Date.now()}.png`;
  const filePath = resolve(ctx.artifactsDir, fileName);
  writeFileSync(filePath, Buffer.from(buffer));
  return filePath;
}


function snapshotToText(snapshot: { elements: Array<{ ref: string; role: string; name: string; value?: string; type?: string; required?: boolean; options?: string[] }> }): string {
  const lines = snapshot.elements.map((e) => {
    const req = e.required ? ' (required)' : '';
    const val = e.value ? ` value="${e.value}"` : '';
    const tp = e.type ? ` type="${e.type}"` : '';
    const opts = e.options && e.options.length ? ` options=[${e.options.join(', ')}]` : '';
    return `  ref=${e.ref} role=${e.role} name="${e.name}"${tp}${val}${req}${opts}`;
  });
  return lines.join('\n');
}


function profileToText(profile: { contact: { fullName?: string | null; email?: string | null; phone?: string | null; location?: string | null; citizenship?: string[]; workAuthorization?: { us?: string[]; eu?: string[] } } }): string {
  const c = profile.contact;
  const lines: string[] = [];
  if (c.fullName) lines.push(`  Full name: ${c.fullName}`);
  if (c.email) lines.push(`  Email: ${c.email}`);
  if (c.phone) lines.push(`  Phone: ${c.phone}`);
  if (c.location) lines.push(`  Location: ${c.location}`);
  if (c.citizenship && c.citizenship.length) lines.push(`  Citizenship: ${c.citizenship.join(', ')}`);
  if (c.workAuthorization) {
    if (c.workAuthorization.us?.length) lines.push(`  US work authorization: ${c.workAuthorization.us.join(', ')}`);
    if (c.workAuthorization.eu?.length) lines.push(`  EU work authorization: ${c.workAuthorization.eu.join(', ')}`);
  }
  return lines.length ? lines.join('\n') : '  (none)';
}


export class GenericAdapter implements AtsAdapter {
  readonly atsType = 'generic';
  private readonly client = createCamofoxClient();

  
  canHandle(url: string): boolean {
    return !isKnownAtsUrl(url);
  }

  async apply(ctx: ApplyContext): Promise<ApplyResult> {
    const { userId, sessionKey } = makeSessionIds(ctx);

    return this.client.withTab(
      { userId, sessionKey, url: ctx.applyUrl },
      async (tabId) => {
        await this.client.wait({ tabId, userId, timeout: 15000 });

        let snapshot;
        try {
          snapshot = await this.client.snapshot({ tabId, userId });
        } catch (error) {
          return {
            outcome: 'failed',
            error: `Failed to read ARIA snapshot: ${error instanceof Error ? error.message : String(error)}`,
          };
        }

        const blocker = scanSnapshotForBlockers(snapshot.elements);
        if (blocker.isCaptcha || blocker.isLoginWall) {
          const screenshot = await this.client.screenshot({
            tabId,
            userId,
            fullPage: true,
          });
          const screenshotPath = saveScreenshot(screenshot, ctx, 'blocker');
          return {
            outcome: 'needs_review',
            reason: blocker.reason ?? 'Blocker detected on application page',
            screenshotPath,
          };
        }

        const formResult = runFormEngine(
          snapshot,
          ctx.profile.contact,
          ctx.preferences.qaMemory,
          [] 
        );

        let analysis: GenericFormAnalysis;
        try {
          analysis = await this.analyzeForm(snapshot, formResult, ctx.profile, ctx.preferences, ctx.llm);
        } catch (error) {
          analysis = {
            isMultiStepAccountCreation: false,
            isCaptcha: false,
            isLoginWall: false,
            confidence: 30,
            reason: `LLM analysis failed: ${error instanceof Error ? error.message : String(error)}`,
            fieldAnswers: [],
          };
        }

        if (analysis.isMultiStepAccountCreation) {
          const screenshot = await this.client.screenshot({ tabId, userId, fullPage: true });
          const screenshotPath = saveScreenshot(screenshot, ctx, 'multi-step');
          return {
            outcome: 'needs_review',
            reason: `Multi-step account creation detected: ${analysis.reason}`,
            screenshotPath,
            pendingQuestions: formResult.pendingQuestions,
          };
        }

        if (analysis.isCaptcha || analysis.isLoginWall) {
          const screenshot = await this.client.screenshot({ tabId, userId, fullPage: true });
          const screenshotPath = saveScreenshot(screenshot, ctx, 'blocker');
          return {
            outcome: 'needs_review',
            reason: analysis.reason,
            screenshotPath,
            pendingQuestions: formResult.pendingQuestions,
          };
        }

        const LOW_CONFIDENCE_THRESHOLD = 50;
        if (analysis.confidence < LOW_CONFIDENCE_THRESHOLD) {
          const screenshot = await this.client.screenshot({ tabId, userId, fullPage: true });
          const screenshotPath = saveScreenshot(screenshot, ctx, 'low-confidence');
          return {
            outcome: 'needs_review',
            reason: `Low confidence (${analysis.confidence}%): ${analysis.reason}`,
            screenshotPath,
            pendingQuestions: formResult.pendingQuestions,
          };
        }

        if (!formResult.fullyResolved) {
          const screenshot = await this.client.screenshot({ tabId, userId, fullPage: true });
          const screenshotPath = saveScreenshot(screenshot, ctx, 'unresolved');
          return {
            outcome: 'needs_review',
            reason: `Unresolved required fields: ${formResult.pendingQuestions.map((p) => p.fieldLabel).join(', ')}`,
            screenshotPath,
            pendingQuestions: formResult.pendingQuestions,
          };
        }

        const llmAnswers = new Map(analysis.fieldAnswers.map((a) => [a.fieldRef, a.answer]));
        const finalMappings = formResult.mappings.map((m) => {
          const llmAnswer = llmAnswers.get(m.fieldRef);
          if (llmAnswer !== undefined && !m.resolved) {
            return { ...m, answer: llmAnswer, resolved: true, source: 'llm' as const };
          }
          return m;
        });

        const submittedAnswers: Record<string, string> = {};
        for (const mapping of finalMappings) {
          if (!mapping.resolved || !mapping.answer) continue;

          const element = snapshot.elements.find((e) => e.ref === mapping.fieldRef);
          if (!element) continue;

          try {
            switch (element.role) {
              case 'textbox':
              case 'search':
              case 'email':
              case 'tel':
              case 'url':
                await this.client.type({ tabId, userId, ref: mapping.fieldRef, text: mapping.answer });
                break;
              case 'combobox':
              case 'listbox':
                await this.client.click({ tabId, userId, ref: mapping.fieldRef });
                if (element.options && element.options.includes(mapping.answer)) {
                  await this.client.type({ tabId, userId, ref: mapping.fieldRef, text: mapping.answer });
                }
                break;
              case 'checkbox':
                if (mapping.answer.toLowerCase() === 'yes' || mapping.answer.toLowerCase() === 'true') {
                  await this.client.click({ tabId, userId, ref: mapping.fieldRef });
                }
                break;
              case 'radio':
                if (element.options && element.options.includes(mapping.answer)) {
                  await this.client.click({ tabId, userId, ref: mapping.fieldRef });
                }
                break;
              case 'button':
              case 'link':
                break;
              default:
                await this.client.type({ tabId, userId, ref: mapping.fieldRef, text: mapping.answer });
            }
          } catch (_err) {
            void _err;
          }

          submittedAnswers[mapping.fieldRef] = mapping.answer;
        }

        const preScreenshot = await this.client.screenshot({ tabId, userId, fullPage: true });
        const preScreenshotPath = saveScreenshot(preScreenshot, ctx, 'pre-submit');

        if (ctx.dryRun) {
          return {
            outcome: 'dry_run_ok',
            receiptScreenshotPath: preScreenshotPath,
            submittedAnswers,
          };
        }

        const submitRef = analysis.submitButtonRef;
        if (!submitRef) {
          const submitElement = snapshot.elements.find(
            (e) =>
              (e.role === 'button' || e.role === 'link') &&
              (e.name.toLowerCase().includes('submit') ||
                e.name.toLowerCase().includes('apply') ||
                e.name.toLowerCase().includes('send application'))
          );
          if (submitElement) {
            analysis.submitButtonRef = submitElement.ref;
          }
        }

        if (analysis.submitButtonRef) {
          await this.client.click({ tabId, userId, ref: analysis.submitButtonRef });
          await this.client.wait({ tabId, userId, timeout: 5000 });
        }

        const receiptScreenshot = await this.client.screenshot({ tabId, userId, fullPage: true });
        const receiptPath = saveScreenshot(receiptScreenshot, ctx, 'receipt');

        return {
          outcome: 'applied',
          receiptScreenshotPath: receiptPath,
          submittedAnswers,
        };
      }
    );
  }


  private async analyzeForm(
    snapshot: { elements: Array<{ ref: string; role: string; name: string; value?: string; type?: string; required?: boolean; options?: string[] }> },
    formResult: { mappings: Array<{ fieldRef: string; fieldLabel: string; answer: string; resolved: boolean; source: string }>; pendingQuestions: PendingQuestion[]; fullyResolved: boolean },
    profile: { contact: { fullName?: string | null; email?: string | null; phone?: string | null; location?: string | null; citizenship?: string[]; workAuthorization?: { us?: string[]; eu?: string[] } } },
    preferences: { qaMemory: Array<{ question: string; answer: string }> },
    llm: LLMClient
  ): Promise<GenericFormAnalysis> {
    const unresolvedFields = formResult.pendingQuestions
      .map((p) => `  - ref=${p.fieldRef} label="${p.fieldLabel}" type=${p.fieldType} required=${p.required}`)
      .join('\n') || '  (none)';

    const resolvedFields = formResult.mappings
      .filter((m) => m.resolved)
      .map((m) => `  - ref=${m.fieldRef} label="${m.fieldLabel}" answer="${m.answer}" source=${m.source}`)
      .join('\n') || '  (none)';

    const qaMemoryText = preferences.qaMemory
      .map((q) => `  - Q: ${q.question} → A: ${q.answer}`)
      .join('\n') || '  (none)';

    const systemPrompt = `You are an expert form-filling assistant for an autonomous job application agent.

Analyze an ARIA snapshot of a job application page and determine:
1. Whether this is a multi-step account creation flow (create account, register, sign up before applying) — if so, flag it.
2. Whether there is a CAPTCHA or login wall — if so, flag it.
3. Your confidence (0-100) that the remaining unresolved fields can be filled correctly from the candidate profile.
4. Proposed answers for unresolved fields, based on the candidate profile and common sense.
5. The ARIA ref of the Submit/Apply button if identifiable.

Candidate profile:
${profileToText(profile)}

Q&A memory (screening defaults):
${qaMemoryText}

Resolved form fields (already answered):
${resolvedFields}

Unresolved fields (need answers):
${unresolvedFields}

ARIA snapshot elements:
${snapshotToText(snapshot)}

Return JSON with: isMultiStepAccountCreation, isCaptcha, isLoginWall, confidence (0-100), reason, fieldAnswers (array of {fieldRef, answer}), submitButtonRef (optional).`;

    const response = await llm.call({
      schema: GenericFormAnalysisSchema,
      responseFormat: 'json_object',
      systemPrompt,
      userPrompt: 'Analyze this application form and return your assessment as JSON.',
    });

    return response.data as GenericFormAnalysis;
  }
}

export const genericAdapter = new GenericAdapter();

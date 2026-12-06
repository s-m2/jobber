
import { createCamofoxClient, type CamofoxBrowserClient } from '../camofox-client.js';
import { buildProfileAnswers, runFormEngine } from '../form-engine.js';
import { scanSnapshotForBlockers } from '../safety.js';
import type { AtsAdapter } from './types.js';
import type { ApplyContext, ApplyResult } from '../types.js';
import { existsSync, mkdirSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';


export abstract class BaseAtsAdapter implements AtsAdapter {
  abstract readonly atsType: string;
  abstract canHandle(url: string): boolean;

  protected readonly client: CamofoxBrowserClient;

  constructor(client?: CamofoxBrowserClient) {
    this.client = client ?? createCamofoxClient();
  }

  async apply(ctx: ApplyContext): Promise<ApplyResult> {
    try {

      const applyUrl = ctx.applyUrl;
      const resumePdfPath = ctx.resumePdfPath ?? resolve(ctx.artifactsDir, 'resume.pdf');
      const coverLetterPath = ctx.coverLetterPath;

      if (!existsSync(resumePdfPath)) {
        return { outcome: 'failed', error: `No resume PDF for application ${ctx.applicationId}` };
      }

      let screenshotPath: string | undefined;
      const submittedAnswers: Record<string, string> = {};


      return await this.client.withTab(
        {
          userId: `agent-${ctx.workspaceId}`,
          sessionKey: `apply-${ctx.applicationId}`,
          url: applyUrl,
        },
        async (tabId) => {
          const userId = `agent-${ctx.workspaceId}`;

          await this.client.wait({ tabId, userId, timeout: 10000 });

          const snapshot = await this.client.snapshot({ tabId, userId });


          const blockers = scanSnapshotForBlockers(snapshot.elements);
          if (blockers.isCaptcha || blockers.isLoginWall) {
            screenshotPath = await this.captureAndSave(tabId, userId, ctx.artifactsDir, ctx.applicationId);
            return {
              outcome: 'needs_review',
              reason: blockers.reason ?? 'Blocker detected',
              screenshotPath,
            };
          }


          const profileAnswers = buildProfileAnswers({
            fullName: ctx.profile.contact.fullName,
            email: ctx.profile.contact.email,
            phone: ctx.profile.contact.phone,
            location: ctx.profile.contact.location,
          });

          const formResult = runFormEngine(snapshot, profileAnswers, ctx.qaMemory);


          if (formResult.pendingQuestions.length > 0) {
            screenshotPath = await this.captureAndSave(tabId, userId, ctx.artifactsDir, ctx.applicationId);
            return {
              outcome: 'needs_review',
              reason: 'Unknown required fields require human review',
              screenshotPath,
              pendingQuestions: formResult.pendingQuestions,
            };
          }


          for (const mapping of formResult.mappings) {
            if (mapping.resolved && mapping.answer) {
              await this.client.type({ tabId, userId, ref: mapping.fieldRef, text: mapping.answer });
              submittedAnswers[mapping.fieldLabel] = mapping.answer;
            }
          }


          const fileInput = snapshot.elements.find((e) => e.type === 'file');
          if (fileInput) {
            await this.client.upload({ tabId, userId, ref: fileInput.ref, filePath: resumePdfPath });
            submittedAnswers[fileInput.name] = resumePdfPath;
          }


          const coverLetterField = snapshot.elements.find((e) => {
            const label = e.name.toLowerCase();
            return label.includes('cover letter') && (e.role === 'textbox' || e.role === 'textarea');
          });
          if (coverLetterField && coverLetterPath) {
            try {
              const coverLetterContent = await readFile(coverLetterPath, 'utf-8');
              await this.client.type({ tabId, userId, ref: coverLetterField.ref, text: coverLetterContent });
              submittedAnswers[coverLetterField.name] = coverLetterContent;
            } catch (_err) {
              void _err;
            }
          }


          if (!ctx.dryRun) {
            const submitButton = snapshot.elements.find(
              (e) => e.role === 'button' && /submit|apply|send application/i.test(e.name ?? '')
            );
            if (!submitButton) {
              screenshotPath = await this.captureAndSave(tabId, userId, ctx.artifactsDir, ctx.applicationId);
              return {
                outcome: 'needs_review',
                reason: 'Submit button not found',
                screenshotPath,
              };
            }
            await this.client.click({ tabId, userId, ref: submitButton.ref });
            await this.client.wait({ tabId, userId, timeout: 3000 });
          }


          screenshotPath = await this.captureAndSave(tabId, userId, ctx.artifactsDir, ctx.applicationId);


          if (ctx.dryRun) {
            return {
              outcome: 'dry_run_ok',
              receiptScreenshotPath: screenshotPath!,
              submittedAnswers,
            };
          }

          return {
            outcome: 'applied',
            receiptScreenshotPath: screenshotPath!,
            submittedAnswers,
          };
        }
      );
    } catch (error) {
      return {
        outcome: 'failed',
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  
  protected async captureAndSave(
    tabId: string,
    userId: string,
    artifactsDir: string,
    applicationId: string
  ): Promise<string> {
    const buffer = await this.client.screenshot({ tabId, userId, fullPage: true });
    const dir = resolve(artifactsDir, applicationId);
    mkdirSync(dir, { recursive: true });
    const filePath = resolve(dir, 'receipt.png');
    await writeFile(filePath, Buffer.from(buffer));
    return filePath;
  }
}

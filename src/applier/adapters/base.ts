// ============================================================================
// Applier Adapters — Base ATS Adapter
// ============================================================================
//
// Shared logic used by Greenhouse, Lever, and Ashby adapters:
//   1. Look up job (applyUrl) and application (resumePdfPath, coverLetterPath) from DB.
//   2. Open a camofox tab at the apply URL.
//   3. Get ARIA snapshot and scan for CAPTCHA / login-wall blockers.
//   4. Run the form engine to resolve contact + screening fields.
//   5. Escalate to needs_review when required fields are unresolved.
//   6. Fill resolved fields, upload resume PDF, fill cover letter.
//   7. Capture a full-page screenshot and return dry_run_ok (or applied).
// ============================================================================

import { createCamofoxClient, type CamofoxBrowserClient } from '../camofox-client.js';
import { buildProfileAnswers, runFormEngine } from '../form-engine.js';
import { scanSnapshotForBlockers } from '../safety.js';
import { jobsRepo, applicationsRepo } from '../../core/db/repositories.js';
import type { AtsAdapter } from './types.js';
import type { ApplyContext, ApplyResult } from '../types.js';
import { mkdirSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/**
 * Abstract base class for all ATS adapters.
 *
 * Subclasses only need to declare `atsType` and `canHandle(url)`. The shared
 * `apply` implementation handles camofox interaction, form filling, resume
 * upload, cover letter, screenshots, and dry-run behavior.
 */
export abstract class BaseAtsAdapter implements AtsAdapter {
  abstract readonly atsType: string;
  abstract canHandle(url: string): boolean;

  protected readonly client: CamofoxBrowserClient;

  constructor(client?: CamofoxBrowserClient) {
    this.client = client ?? createCamofoxClient();
  }

  async apply(ctx: ApplyContext): Promise<ApplyResult> {
    try {
      // --- 1. Look up job and application from DB --------------------------

      const job = await jobsRepo.findById(ctx.jobId);
      if (!job) {
        return { outcome: 'failed', error: `Job ${ctx.jobId} not found` };
      }

      const application = await applicationsRepo.findById(ctx.applicationId);
      if (!application) {
        return { outcome: 'failed', error: `Application ${ctx.applicationId} not found` };
      }

      const applyUrl = job.applyUrl;
      const resumePdfPath = application.resumePdfPath;
      const coverLetterPath = application.coverLetterPath;

      if (!resumePdfPath) {
        return { outcome: 'failed', error: `No resume PDF for application ${ctx.applicationId}` };
      }

      let screenshotPath: string | undefined;
      const submittedAnswers: Record<string, string> = {};

      // --- 2. Open camofox tab and interact --------------------------------

      return await this.client.withTab(
        {
          userId: `agent-${ctx.workspaceId}`,
          sessionKey: `apply-${ctx.applicationId}`,
          url: applyUrl,
        },
        async (tabId) => {
          const userId = `agent-${ctx.workspaceId}`;

          // Wait for the page to load.
          await this.client.wait({ tabId, userId, timeout: 10000 });

          // Get the ARIA snapshot (element refs for click/type/upload).
          const snapshot = await this.client.snapshot({ tabId, userId });

          // --- 3. Scan for CAPTCHA / login-wall blockers -------------------

          const blockers = scanSnapshotForBlockers(snapshot.elements);
          if (blockers.isCaptcha || blockers.isLoginWall) {
            screenshotPath = await this.captureAndSave(tabId, userId, ctx.workspaceId, ctx.applicationId);
            return {
              outcome: 'needs_review',
              reason: blockers.reason ?? 'Blocker detected',
              screenshotPath,
            };
          }

          // --- 4. Run the form engine --------------------------------------

          const profileAnswers = buildProfileAnswers({
            fullName: ctx.profile.contact.fullName,
            email: ctx.profile.contact.email,
            phone: ctx.profile.contact.phone,
            location: ctx.profile.contact.location,
          });

          const formResult = runFormEngine(snapshot, profileAnswers, ctx.qaMemory);

          // --- 5. Escalate on unresolved required fields -------------------

          if (formResult.pendingQuestions.length > 0) {
            screenshotPath = await this.captureAndSave(tabId, userId, ctx.workspaceId, ctx.applicationId);
            return {
              outcome: 'needs_review',
              reason: 'Unknown required fields require human review',
              screenshotPath,
              pendingQuestions: formResult.pendingQuestions,
            };
          }

          // --- 6. Fill resolved fields -------------------------------------

          for (const mapping of formResult.mappings) {
            if (mapping.resolved && mapping.answer) {
              await this.client.type({ tabId, userId, ref: mapping.fieldRef, text: mapping.answer });
              submittedAnswers[mapping.fieldLabel] = mapping.answer;
            }
          }

          // --- 7. Upload tailored resume PDF -------------------------------

          const fileInput = snapshot.elements.find((e) => e.type === 'file');
          if (fileInput) {
            await this.client.upload({ tabId, userId, ref: fileInput.ref, filePath: resumePdfPath });
            submittedAnswers[fileInput.name] = resumePdfPath;
          }

          // --- 8. Fill cover letter ----------------------------------------

          const coverLetterField = snapshot.elements.find((e) => {
            const label = e.name.toLowerCase();
            return label.includes('cover letter') && (e.role === 'textbox' || e.role === 'textarea');
          });
          if (coverLetterField && coverLetterPath) {
            try {
              const coverLetterContent = await readFile(coverLetterPath, 'utf-8');
              await this.client.type({ tabId, userId, ref: coverLetterField.ref, text: coverLetterContent });
              submittedAnswers[coverLetterField.name] = coverLetterContent;
            } catch {
              // Cover letter file not readable — skip gracefully.
            }
          }

          // --- 9. Capture full-page receipt screenshot ---------------------

          screenshotPath = await this.captureAndSave(tabId, userId, ctx.workspaceId, ctx.applicationId);

          // --- 10. Return result ------------------------------------------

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

  /**
   * Capture a full-page screenshot and persist it to the workspace artifacts
   * directory under `<cwd>/data/<workspaceId>/artifacts/<applicationId>/receipt.png`.
   */
  protected async captureAndSave(
    tabId: string,
    userId: string,
    workspaceId: string,
    applicationId: string
  ): Promise<string> {
    const buffer = await this.client.screenshot({ tabId, userId, fullPage: true });
    const artifactsDir = resolve(process.cwd(), 'data', workspaceId, 'artifacts', applicationId);
    mkdirSync(artifactsDir, { recursive: true });
    const filePath = resolve(artifactsDir, 'receipt.png');
    await writeFile(filePath, Buffer.from(buffer));
    return filePath;
  }
}


import type {
  ApplyContext,
  ApplyResult,
  AriaSnapshot,
} from '../types.js';
import type { CamofoxBrowserClient } from '../camofox-client.js';
import { createCamofoxClient } from '../camofox-client.js';
import { runFormEngine } from '../form-engine.js';
import { scanSnapshotForBlockers } from '../safety.js';
import { resolveWorkspacePaths } from '../../core/workspace.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';


const DICE_DOMAIN = 'dice.com';

export class DiceAdapter {
  readonly atsType = 'dice' as const;

  private readonly client: CamofoxBrowserClient;
  private readonly userId = 'agent-jobber-apply';
  private readonly sessionKey = 'dice-apply';

  constructor(client?: CamofoxBrowserClient) {
    this.client = client ?? createCamofoxClient();
  }

  
  canHandle(url: string): boolean {
    const lower = url.toLowerCase();
    if (!lower.includes(DICE_DOMAIN)) return false;
    if (lower.includes('dice.com/jobs?')) return false;
    return true;
  }

  
  async apply(ctx: ApplyContext): Promise<ApplyResult> {
    return this.client.withTab(
      { userId: this.userId, sessionKey: this.sessionKey, url: ctx.applyUrl },
      async (tabId) => {
        await this.client.navigate({ tabId, userId: this.userId, url: ctx.applyUrl });
        await this.client.wait({ tabId, userId: this.userId, timeout: 30000 });

        const snapshot = await this.client.snapshot({ tabId, userId: this.userId });

        const blocker = scanSnapshotForBlockers(snapshot.elements);
        if (blocker.isCaptcha || blocker.isLoginWall) {
          const screenshotPath = await this.captureScreenshot(tabId, ctx, 'blocker');
          return {
            outcome: 'needs_review',
            reason: blocker.reason ?? 'Application blocker detected',
            screenshotPath,
          };
        }

        const formResult = runFormEngine(snapshot, ctx.profile.contact, ctx.qaMemory, []);

        for (const mapping of formResult.mappings) {
          if (mapping.resolved && mapping.answer) {
            await this.client.type({
              tabId,
              userId: this.userId,
              ref: mapping.fieldRef,
              text: mapping.answer,
            });
          }
        }

        const screenshotPath = await this.captureScreenshot(tabId, ctx, 'receipt');

        if (ctx.dryRun) {
          const submittedAnswers = Object.fromEntries(
            formResult.mappings
              .filter((m) => m.resolved)
              .map((m) => [m.fieldLabel, m.answer])
          );
          return {
            outcome: 'dry_run_ok',
            receiptScreenshotPath: screenshotPath,
            submittedAnswers,
          };
        }

        if (!formResult.fullyResolved) {
          return {
            outcome: 'needs_review',
            reason: 'Unresolved required fields — manual review needed',
            screenshotPath,
            pendingQuestions: formResult.pendingQuestions,
          };
        }

        const submitRef = this.findSubmitButton(snapshot);
        if (submitRef) {
          await this.client.click({ tabId, userId: this.userId, ref: submitRef });
          await this.client.wait({ tabId, userId: this.userId, timeout: 5000 });
          const postScreenshotPath = await this.captureScreenshot(tabId, ctx, 'submitted');
          return {
            outcome: 'applied',
            receiptScreenshotPath: postScreenshotPath,
            submittedAnswers: Object.fromEntries(
              formResult.mappings
                .filter((m) => m.resolved)
                .map((m) => [m.fieldLabel, m.answer])
            ),
          };
        }

        return {
          outcome: 'failed',
          error: 'No submit button found on the application page',
        };
      }
    );
  }

  
  private findSubmitButton(snapshot: AriaSnapshot): string | undefined {
    for (const el of snapshot.elements) {
      if (el.role !== 'button') continue;
      const text = `${el.name ?? ''}`.toLowerCase();
      if (
        text.includes('submit') ||
        text.includes('apply') ||
        text.includes('send application') ||
        text.includes('apply now')
      ) {
        return el.ref;
      }
    }
    return undefined;
  }

  
  private async captureScreenshot(
    tabId: string,
    ctx: ApplyContext,
    suffix: string
  ): Promise<string> {
    const artifactsDir = resolveWorkspacePaths(ctx.workspaceId).artifactsDir;
    mkdirSync(artifactsDir, { recursive: true });
    const buffer = await this.client.screenshot({
      tabId,
      userId: this.userId,
      fullPage: true,
    });
    const path = resolve(artifactsDir, `${ctx.applicationId}-${suffix}.png`);
    writeFileSync(path, Buffer.from(buffer));
    return path;
  }
}

export const diceAdapter = new DiceAdapter();

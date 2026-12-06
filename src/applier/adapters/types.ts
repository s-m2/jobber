
import type { ApplyContext, ApplyResult } from '../types.js';


export interface AtsAdapter {
  readonly atsType: string;
  canHandle(url: string): boolean;
  apply(ctx: ApplyContext): Promise<ApplyResult>;
}

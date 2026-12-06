
import { BaseAtsAdapter } from './base.js';


export class LeverAdapter extends BaseAtsAdapter {
  readonly atsType = 'lever';

  canHandle(url: string): boolean {
    const lower = url.toLowerCase();
    return lower.includes('lever.co') || lower.includes('jobs.lever.co');
  }
}

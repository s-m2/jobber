// ============================================================================
// ReviewQueueItem — Single needs_review application with editable Q&A form
// ============================================================================

import {
  Save,
  AlertCircle,
  Play,
  Check,
  X,
} from 'lucide-react';
import { useState, useCallback } from 'react';
import { StatusPill } from './ScorePill';
import type { ReviewQueueItem } from '../types';
import { reviewQueueApi } from '../lib/api';

interface ReviewQueueItemProps {
  item: ReviewQueueItem;
  workspaceId: string;
  onResolved: () => void;
}

export function ReviewQueueItem({
  item,
  workspaceId,
  onResolved,
}: ReviewQueueItemProps) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(true);

  // Initialize answers to empty for each pending question
  const handleLoad = useCallback(() => {
    const initial: Record<string, string> = {};
    for (const q of item.pendingQuestions) {
      initial[q.fieldRef] = '';
    }
    setAnswers(initial);
  }, [item.pendingQuestions]);

  const handleAnswerChange = useCallback(
    (fieldRef: string, value: string) => {
      setAnswers((prev) => ({ ...prev, [fieldRef]: value }));
    },
    []
  );

  const handleSubmitAnswers = useCallback(async () => {
    setSaving(true);
    setSaveError(null);
    try {
      await reviewQueueApi.submitReviewAnswers(
        workspaceId,
        item.applicationId,
        answers
      );
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : 'Failed to save answers'
      );
    } finally {
      setSaving(false);
    }
  }, [workspaceId, item.applicationId, answers]);

  const handleResolve = useCallback(
    async (status: 'applying' | 'applied' | 'skipped') => {
      setResolving(true);
      setResolveError(null);
      try {
        await reviewQueueApi.resolveReview(workspaceId, item.applicationId, status);
        onResolved();
      } catch (error) {
        setResolveError(
          error instanceof Error ? error.message : 'Failed to resolve application'
        );
      } finally {
        setResolving(false);
      }
    },
    [workspaceId, item.applicationId, onResolved]
  );

  const allRequiredAnswered = item.pendingQuestions.every(
    (q) => (answers[q.fieldRef] ?? '').trim().length > 0
  );

  const trackLabel =
    item.track === 'us_remote' ? 'US Remote' : 'EU B2B';
  const trackColor =
    item.track === 'us_remote'
      ? 'bg-blue-500/10 text-blue-400 border-blue-500/30'
      : 'bg-purple-500/10 text-purple-400 border-purple-500/30';

  return (
    <div
      className="rounded-xl border border-border bg-secondary/30 p-5 mb-4 shadow-sm"
      key={item.id}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span
              className={[
                'inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium border',
                trackColor,
              ].join(' ')}
            >
              {trackLabel}
            </span>
            <span
              className={[
                'inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium border',
                item.reason
                  ? 'bg-orange-500/10 text-orange-400 border-orange-500/30'
                  : 'bg-slate-700/50 text-slate-400 border-slate-700',
              ].join(' ')}
            >
              {item.reason ? 'Review needed' : 'No reason'}
            </span>
          </div>
          <h3 className="font-semibold text-sm text-foreground">{item.title}</h3>
          <p className="text-xs text-muted-foreground">{item.company}</p>
        </div>
        <div className="flex items-center gap-1">
          <StatusPill status={item.status} className="text-[10px]" />
        </div>
      </div>

      {/* Reason */}
      {item.reason && (
        <div className="mb-3 rounded-lg border border-orange-500/30 bg-orange-500/10 p-3">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
            <p className="text-xs text-orange-300 leading-relaxed">
              {item.reason}
            </p>
          </div>
        </div>
      )}

      {/* Receipt screenshot */}
      {item.screenshotPath && (
        <div className="mb-3 rounded-lg border border-border bg-slate-900/50 overflow-hidden">
          <div className="px-3 py-2 border-b border-border bg-slate-900/30 flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Receipt Screenshot</span>
            <a
              href={reviewQueueApi.getReviewReceiptUrl(workspaceId, item.applicationId)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-primary underline underline-offset-2 hover:text-primary"
            >
              Open in new tab
            </a>
          </div>
          <img
            src={reviewQueueApi.getReviewReceiptUrl(workspaceId, item.applicationId)}
            alt="Receipt screenshot"
            className="w-full h-auto max-h-[300px] object-cover"
          />
        </div>
      )}

      {/* Pending questions form */}
      {item.pendingQuestions.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between mb-2">
            <h4 className="font-semibold text-sm">Pending Questions</h4>
            <button
              onClick={() => setExpanded(!expanded)}
              className="text-xs text-primary hover:text-primary/80"
            >
              {expanded ? 'Collapse' : 'Expand'}
            </button>
          </div>
          {expanded && (
            <div className="space-y-2">
              {item.pendingQuestions.map((q) => (
                <div
                  key={q.fieldRef}
                  className="rounded-lg border border-border bg-slate-900/40 p-3"
                >
                  <div className="flex items-start justify-between gap-2 mb-1.5">
                    <label className="text-xs font-medium text-slate-300">
                      {q.fieldLabel}
                    </label>
                    {q.required && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-400 border border-red-500/40">
                        Required
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground mb-2">
                    {q.question}
                  </div>
                  {q.options && q.options.length > 0 ? (
                    <select
                      value={answers[q.fieldRef] ?? ''}
                      onChange={(e) => handleAnswerChange(q.fieldRef, e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-slate-950 border border-border rounded-lg focus:outline-none focus:ring-1 focus:ring-primary text-sm"
                    >
                      <option value="">Select an option…</option>
                      {q.options.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type={
                        q.fieldType === 'email' ? 'email' : q.fieldType === 'number' ? 'number' : 'text'
                      }
                      value={answers[q.fieldRef] ?? ''}
                      onChange={(e) => handleAnswerChange(q.fieldRef, e.target.value)}
                      placeholder="Enter your answer…"
                      className="w-full px-3 py-2 text-sm bg-slate-950 border border-border rounded-lg focus:outline-none focus:ring-1 focus:ring-primary text-sm"
                    />
                  )}
                </div>
              ))}
              <div className="flex items-center justify-between pt-2 border-t border-border/50">
                <button
                  onClick={handleSubmitAnswers}
                  disabled={saving}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  <Save className="w-4 h-4" />
                  {saving ? 'Saving…' : 'Save Answers'}
                </button>
                {saveError && (
                  <span className="text-xs text-red-400">{saveError}</span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {item.pendingQuestions.length === 0 && (
        <p className="text-xs text-muted-foreground italic mb-3">
          No pending questions to answer.
        </p>
      )}

      {/* Resolve actions */}
      <div className="mt-4 pt-4 border-t border-border/50 flex flex-wrap gap-2">
        <button
          onClick={() => handleResolve('applying')}
          disabled={resolving || !allRequiredAnswered}
          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/30 hover:bg-amber-500/20 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium transition-colors"
        >
          <Play className="w-4 h-4" />
          Resume Apply → applying
        </button>
        <button
          onClick={() => handleResolve('applied')}
          disabled={resolving || !allRequiredAnswered}
          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-green-500/10 text-green-400 border border-green-500/30 hover:bg-green-500/20 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium transition-colors"
        >
          <Check className="w-4 h-4" />
          Mark Applied → applied
        </button>
        <button
          onClick={() => handleResolve('skipped')}
          disabled={resolving}
          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-700/50 text-slate-400 border border-transparent hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium transition-colors"
        >
          <X className="w-4 h-4" />
          Skip → skipped
        </button>
        {resolveError && (
          <span className="text-xs text-red-400 mt-1 block">{resolveError}</span>
        )}
      </div>
    </div>
  );
}

export type { ReviewQueueItemProps };

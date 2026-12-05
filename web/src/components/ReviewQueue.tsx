// ============================================================================
// ReviewQueue — Lists needs_review applications for human review
// ============================================================================

import { useState, useEffect, useCallback } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { ReviewQueueItem } from './ReviewQueueItem';
import type { ReviewQueueItem as ReviewQueueItemType } from '../types';
import { reviewQueueApi } from '../lib/api';

interface ReviewQueueProps {
  workspaceId: string;
  onItemResolved: () => void;
}

export function ReviewQueue({ workspaceId, onItemResolved }: ReviewQueueProps) {
  const [items, setItems] = useState<ReviewQueueItemType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReviewQueue = useCallback(async () => {
    if (!workspaceId) {
      setItems([]);
      setLoading(false);
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const data = await reviewQueueApi.listReviewQueue(workspaceId);
      setItems(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load review queue');
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    loadReviewQueue();
  }, [loadReviewQueue]);

  const handleRefresh = useCallback(async () => {
    setLoading(true);
    try {
      await loadReviewQueue();
    } finally {
      setLoading(false);
    }
  }, [loadReviewQueue]);

  const handleItemResolved = useCallback(() => {
    loadReviewQueue();
    onItemResolved();
  }, [loadReviewQueue, onItemResolved]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[300px] text-muted-foreground">
        <RefreshCw className="animate-spin h-6 w-6 mb-2" />
        <p className="text-xs">Loading review queue…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 mb-4">
        <div className="flex items-center gap-2 mb-2">
          <AlertCircle className="w-4 h-4 text-red-400" />
          <span className="text-sm text-red-400 font-medium">Error loading review queue</span>
        </div>
        <p className="text-xs text-red-300">{error}</p>
        <button
          onClick={handleRefresh}
          className="mt-2 text-xs text-primary underline hover:text-primary/80"
        >
          Retry
        </button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-secondary/30 p-8 text-center">
        <p className="text-sm text-muted-foreground mb-2">
          No applications awaiting review.
        </p>
        <p className="text-xs text-slate-500">
          Applications escalated to <code className="text-slate-400">needs_review</code> will appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-semibold text-sm">Review Queue</h2>
        <button
          onClick={handleRefresh}
          className="w-8 h-8 rounded-lg bg-secondary hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white transition-colors"
          title="Refresh"
        >
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>
      <div className="space-y-2">
        {items.map((item) => (
          <ReviewQueueItem
            key={item.id}
            item={item}
            workspaceId={workspaceId}
            onResolved={handleItemResolved}
          />
        ))}
      </div>
    </div>
  );
}

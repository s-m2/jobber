type ScoreVariant = 'pass' | 'borderline' | 'reject' | 'neutral';

export interface ScorePillProps {
  score: number | null;
  verdict?: 'pass' | 'borderline' | 'reject' | null;
  variant?: ScoreVariant;
  className?: string;
}

const verdictColors: Record<ScoreVariant, string> = {
  pass: 'bg-green-500/10 text-green-400 border-green-500/30',
  borderline: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
  reject: 'bg-red-500/10 text-red-400 border-red-500/30',
  neutral: 'bg-slate-700/50 text-slate-400 border-slate-700',
};

export function ScorePill({
  score,
  verdict,
  variant = 'neutral',
  className,
}: ScorePillProps) {
  const effectiveVariant = verdict ?? variant;
  const color = verdictColors[effectiveVariant];
  const label = score !== null ? `${score}` : '—';

  return (
    <span
      className={[
        'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border',
        color,
        className,
      ].filter(Boolean).join(' ')}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-current opacity-60" />
      {label}
    </span>
  );
}

export interface StatusPillProps {
  status: string;
  className?: string;
}

const statusColors: Record<string, string> = {
  discovered: 'bg-blue-500/10 text-blue-400 border-blue-500/30',
  shortlisted: 'bg-purple-500/10 text-purple-400 border-purple-500/30',
  tailored: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/30',
  applying: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
  applied: 'bg-green-500/10 text-green-400 border-green-500/30',
  interviewing: 'bg-blue-500/10 text-blue-400 border-blue-500/30',
  offer: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
  rejected: 'bg-red-500/10 text-red-400 border-red-500/30',
  no_response: 'bg-slate-500/10 text-slate-400 border-slate-500/30',
  withdrawn: 'bg-slate-500/10 text-slate-400 border-slate-500/30',
  needs_review: 'bg-orange-500/10 text-orange-400 border-orange-500/30',
  skipped: 'bg-slate-500/10 text-slate-400 border-slate-500/30',
  rejected_by_filter: 'bg-slate-500/10 text-slate-400 border-slate-500/30',
};

export function StatusPill({ status, className }: StatusPillProps) {
  const color = statusColors[status] ?? statusColors.discovered;
  const label = status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <span
      className={[
        'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border',
        color,
        className,
      ].filter(Boolean).join(' ')}
    >
      {label}
    </span>
  );
}

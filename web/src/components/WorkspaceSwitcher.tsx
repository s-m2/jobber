import { ChevronRight, LayoutDashboard, Users, BarChart3 } from 'lucide-react';
import type { Workspace } from '../types';

export function WorkspaceSwitcher({
  workspaces,
  activeWorkspaceId,
  onWorkspaceChange,
}: {
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  onWorkspaceChange: (workspaceId: string | null) => void;
}) {
  // Partition workspaces by region
  const usWorkspaces = workspaces.filter((w) => w.region === 'us' && !w.isExample);
  const euWorkspaces = workspaces.filter((w) => w.region === 'eu' && !w.isExample);

  return (
    <div className="flex items-center gap-2 border-b border-border pb-4 mb-6">
      <div className="flex flex-shrink-0 gap-1 overflow-x-auto scrollbar-hidden pb-1">
        {/* All Workspaces */}
        <button
          onClick={() => onWorkspaceChange(null)}
          className={[
            'inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-all',
            activeWorkspaceId === null
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'bg-secondary text-secondary-foreground hover:bg-secondary-hover',
          ].join(' ')}
        >
          <LayoutDashboard className="w-4 h-4" />
          <span>All Workspaces</span>
        </button>

        {/* US Remote */}
        <button
          onClick={() => onWorkspaceChange('us-filter')}
          className={[
            'inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-all',
            activeWorkspaceId === 'us-filter'
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'bg-secondary text-secondary-foreground hover:bg-secondary-hover',
          ].join(' ')}
        >
          <Users className="w-4 h-4" />
          <span>US Remote</span>
          {usWorkspaces.length > 0 && (
            <span className="ml-auto bg-border/50 px-1.5 py-0.5 rounded text-xs text-muted-foreground">
              {usWorkspaces.length}
            </span>
          )}
        </button>

        {/* EU / English B2B */}
        <button
          onClick={() => onWorkspaceChange('eu-filter')}
          className={[
            'inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-all',
            activeWorkspaceId === 'eu-filter'
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'bg-secondary text-secondary-foreground hover:bg-secondary-hover',
          ].join(' ')}
        >
          <BarChart3 className="w-4 h-4" />
          <span>EU / English B2B</span>
          {euWorkspaces.length > 0 && (
            <span className="ml-auto bg-border/50 px-1.5 py-0.5 rounded text-xs text-muted-foreground">
              {euWorkspaces.length}
            </span>
          )}
        </button>
      </div>

      {/* Individual workspace chips (scrollable) */}
      {workspaces.length > 0 && (
        <div className="flex-1 overflow-x-auto scrollbar-hidden pb-1">
          <div className="flex gap-1 min-w-0">
            {workspaces.map((ws) => {
              const isActive = activeWorkspaceId === ws.id;
              return (
                <button
                  key={ws.id}
                  onClick={() => onWorkspaceChange(ws.id)}
                  className={[
                    'inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-all border',
                    isActive
                      ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                      : 'border-transparent bg-secondary text-secondary-foreground hover:bg-secondary-hover',
                  ].join(' ')}
                >
                  <span className="w-5 h-5 rounded-full bg-primary/20 flex items-center justify-center text-[10px]">
                    {ws.name.charAt(0).toUpperCase()}
                  </span>
                  <span className="truncate">{ws.name}</span>
                  {ws.isExample && (
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// Re-export Workspace type for consumers

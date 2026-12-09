import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CalendarRange,
  CheckSquare,
  ClipboardCheck,
  ExternalLink,
  FileText,
  FolderOpen,
  GitBranch,
  LayoutDashboard,
  MessageSquareWarning,
  Plus,
  RefreshCw,
  Search,
  Stamp,
  UserCheck,
  X,
} from 'lucide-react';
import type { NavSection } from '../context/AuthContext';
import { api } from '../lib/api';
import type { UnifiedSearchResult } from '@shared/types';
import { GoogleEmbedModal } from './GoogleEmbedModal';
import { cn, SectionEyebrow } from './ui';
import { toast } from 'sonner';

export type OpsDeskTab = 'weekly_plans' | 'checklists' | 'incidents' | 'cases';

export function OpsSpotlightModal({
  open,
  onClose,
  onNavigate,
  onNavigateOpsDesk,
  onQuickNewTask,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (section: NavSection) => void;
  onNavigateOpsDesk: (tab: OpsDeskTab) => void;
  onQuickNewTask: () => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UnifiedSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncingDrive, setSyncingDrive] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{ title: string; url: string } | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setResults([]);
      return;
    }
    const q = query.trim();
    if (!q) {
      setResults([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const timer = window.setTimeout(() => {
      void api
        .unifiedSearch(q)
        .then((res) => setResults(res.results))
        .catch(() => setResults([]))
        .finally(() => setLoading(false));
    }, 120);
    return () => window.clearTimeout(timer);
  }, [open, query]);

  if (!open) {
    return (
      <GoogleEmbedModal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.title ?? ''}
        url={previewDoc?.url ?? null}
      />
    );
  }

  const quickActions = [
    {
      id: 'qa_task',
      label: 'New Priority Task',
      hint: 'Eisenhower Matrix',
      icon: Plus,
      run: () => {
        onClose();
        onQuickNewTask();
      },
    },
    {
      id: 'qa_weekly_plan',
      label: 'Weekly Plan Board',
      hint: 'Ops Desk · Department goals',
      icon: CalendarRange,
      run: () => {
        onClose();
        onNavigateOpsDesk('weekly_plans');
      },
    },
    {
      id: 'qa_checklist',
      label: 'Daily Zone Checklists',
      hint: 'Ops Desk · Shift verification',
      icon: ClipboardCheck,
      run: () => {
        onClose();
        onNavigateOpsDesk('checklists');
      },
    },
    {
      id: 'qa_incident',
      label: 'Log Facility Incident',
      hint: 'Ops Desk · Incident Log',
      icon: AlertTriangle,
      run: () => {
        onClose();
        onNavigateOpsDesk('incidents');
      },
    },
    {
      id: 'qa_case',
      label: 'Open Member Case',
      hint: 'Complaints · Concerns · Refunds',
      icon: MessageSquareWarning,
      run: () => {
        onClose();
        onNavigateOpsDesk('cases');
      },
    },
    {
      id: 'qa_loyalty',
      label: 'Inzan Loyalty Program',
      hint: 'Regular · Resilient · Resident',
      icon: Award,
      run: () => {
        onClose();
        onNavigate('loyalty');
      },
    },
    {
      id: 'qa_drive',
      label: 'Open Drive Vault',
      hint: '8 Department Workspaces',
      icon: FolderOpen,
      run: () => {
        onClose();
        onNavigate('docs');
      },
    },
    {
      id: 'qa_sync',
      label: syncingDrive ? 'Syncing Google Drive...' : 'Sync Google Drive Now',
      hint: 'Refresh Drive catalog & plan status',
      icon: RefreshCw,
      run: async () => {
        setSyncingDrive(true);
        try {
          const res = await api.triggerDriveSync();
          if (res.configured) {
            toast.success(`Synced ${res.syncedCount} files from Google Drive`);
          } else {
            toast.info(`Catalog active (${res.syncedCount} indexed files · ${res.mode})`);
          }
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Drive sync failed');
        } finally {
          setSyncingDrive(false);
        }
      },
    },
  ];

  const handleSelectResult = (item: UnifiedSearchResult) => {
    if (item.kind === 'drive_doc' && (item.embedUrl || item.url)) {
      onClose();
      setPreviewDoc({ title: item.title, url: item.embedUrl || item.url! });
      return;
    }
    onClose();
    if (item.kind === 'task') onNavigate('tasks');
    else if (item.kind === 'approval') onNavigate('approvals');
    else if (item.kind === 'request') onNavigate('coordination');
    else if (item.kind === 'weekly_plan') onNavigateOpsDesk('weekly_plans');
    else if (item.kind === 'incident') onNavigateOpsDesk('incidents');
    else if (item.kind === 'case') onNavigateOpsDesk('cases');
    else if (item.kind === 'checklist') onNavigateOpsDesk('checklists');
    else if (item.kind === 'staff') onNavigate('settings');
    else onNavigate('docs');
  };

  const renderKindIcon = (kind: UnifiedSearchResult['kind']) => {
    switch (kind) {
      case 'drive_doc':
        return <FileText className="w-4 h-4 text-[var(--inzan-gold)] shrink-0" />;
      case 'task':
        return <CheckSquare className="w-4 h-4 text-blue-400 shrink-0" />;
      case 'approval':
        return <Stamp className="w-4 h-4 text-amber-400 shrink-0" />;
      case 'request':
        return <GitBranch className="w-4 h-4 text-violet-400 shrink-0" />;
      case 'weekly_plan':
        return <CalendarRange className="w-4 h-4 text-emerald-400 shrink-0" />;
      case 'incident':
        return <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />;
      case 'case':
        return <MessageSquareWarning className="w-4 h-4 text-orange-400 shrink-0" />;
      case 'checklist':
        return <ClipboardCheck className="w-4 h-4 text-teal-400 shrink-0" />;
      case 'staff':
        return <UserCheck className="w-4 h-4 text-zinc-400 shrink-0" />;
      default:
        return <LayoutDashboard className="w-4 h-4 shrink-0" />;
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-start justify-center p-3 sm:p-6 pt-12 sm:pt-20"
        role="dialog"
        aria-modal="true"
        aria-label="Global Operations Search and Actions"
      >
        <div className="w-full max-w-2xl rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-2xl overflow-hidden">
          <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--border)]">
            <Search className="w-4 h-4 text-[var(--inzan-gold)] shrink-0" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') onClose();
              }}
              placeholder="Search Drive docs, SOPs, plans, incidents, cases, tasks, staff..."
              className="flex-1 bg-transparent text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)] cursor-pointer"
              aria-label="Close spotlight"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {loading && (
            <div className="h-0.5 w-full bg-[var(--secondary)] overflow-hidden">
              <div className="h-full w-1/2 bg-[var(--inzan-gold)] animate-pulse" />
            </div>
          )}

          <div className="max-h-[68vh] overflow-y-auto p-3 sm:p-4 space-y-4">
            {query.trim() ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <SectionEyebrow accent="gold">Search Results</SectionEyebrow>
                  <span className="text-[11px] text-[var(--muted-foreground)]">
                    {loading ? 'Searching workspace...' : `${results.length} matches`}
                  </span>
                </div>
                {!loading && results.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border)] p-6 text-center text-xs text-[var(--muted-foreground)]">
                    No matching records or Drive files found for “{query}”.
                  </div>
                ) : (
                  <div className="space-y-1">
                    {results.map((item) => (
                      <button
                        key={`${item.kind}-${item.id}`}
                        type="button"
                        onClick={() => handleSelectResult(item)}
                        className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border border-transparent hover:border-[var(--border)] hover:bg-[var(--secondary)]/70 text-left transition cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {renderKindIcon(item.kind)}
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-medium truncate">{item.title}</p>
                            <p className="text-[11px] text-[var(--muted-foreground)] truncate">
                              {item.subtitle}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {item.department && (
                            <span className="hidden sm:inline-block text-[10px] px-2 py-0.5 rounded-md border border-[var(--border)] text-[var(--muted-foreground)]">
                              {item.department}
                            </span>
                          )}
                          {item.badge && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-[var(--secondary)] text-[var(--foreground)]">
                              {item.badge}
                            </span>
                          )}
                          {item.url && <ExternalLink className="w-3.5 h-3.5 text-[var(--muted-foreground)]" />}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <SectionEyebrow accent="gold">Expandable Quick Actions</SectionEyebrow>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {quickActions.map((qa) => {
                    const Icon = qa.icon;
                    return (
                      <button
                        key={qa.id}
                        type="button"
                        onClick={() => void qa.run()}
                        className="flex items-center gap-3 p-3 rounded-xl border border-[var(--border)] hover:border-[var(--inzan-gold)]/50 hover:bg-[var(--secondary)]/60 text-left transition cursor-pointer"
                      >
                        <span className="w-8 h-8 rounded-lg bg-[var(--secondary)] border border-[var(--border)] flex items-center justify-center shrink-0">
                          <Icon
                            className={cn(
                              'w-4 h-4 text-[var(--inzan-gold)]',
                              qa.id === 'qa_sync' && syncingDrive && 'animate-spin'
                            )}
                          />
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold truncate">{qa.label}</p>
                          <p className="text-[11px] text-[var(--muted-foreground)] truncate">
                            {qa.hint}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="px-4 py-2 border-t border-[var(--border)] bg-[var(--secondary)]/40 flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
            <span>Tip: Search Drive SOPs, member cases, incidents, plans, or staff</span>
            <span className="font-mono">ESC to close</span>
          </div>
        </div>
      </div>

      <GoogleEmbedModal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.title ?? ''}
        url={previewDoc?.url ?? null}
      />
    </>
  );
}

import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HardDrive,
  Lock,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { getSourceTypeLabel, parseGoogleResourceUrl } from '@shared/googleUrls';
import { INZAN_DEPARTMENTS, findSupervisorStaff, type InzanDepartment } from '@shared/inzanOrg';
import type {
  DocumentCategory,
  DocumentRecord,
  DriveSyncStatus,
  DriveVaultItem,
} from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { isDrivePickerConfigured, openGoogleDrivePicker } from '../lib/googleDrivePicker';
import { GoogleEmbedModal } from '../components/GoogleEmbedModal';
import {
  ApprovalBadge,
  Button,
  Card,
  DepartmentBadge,
  ExpandablePanel,
  Input,
  InzanSignatureDashes,
  Modal,
  SectionEyebrow,
  Select,
  Textarea,
  cn,
} from '../components/ui';

const CATEGORY_TABS: Array<{ id: DocumentCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All Docs' },
  { id: 'systems_processes', label: 'Systems & Processes' },
  { id: 'commons', label: 'Commons' },
  { id: 'manuals', label: 'Manuals' },
  { id: 'plans', label: 'Plans' },
  { id: 'reviews', label: 'Reviews' },
  { id: 'reports', label: 'Reports' },
];

export function DocumentationView() {
  const { user, staff, settings, refreshSession } = useAuth();
  const [viewMode, setViewMode] = useState<'vault' | 'registry'>('vault');

  // Drive Vault state
  const [vaultDept, setVaultDept] = useState<string>('all');
  const [vaultPillar, setVaultPillar] = useState<string>('all');
  const [vaultSearch, setVaultSearch] = useState('');
  const [vaultItems, setVaultItems] = useState<DriveVaultItem[]>([]);
  const [pinnedItems, setPinnedItems] = useState<DriveVaultItem[]>([]);
  const [departmentCounts, setDepartmentCounts] = useState<Record<string, number>>({});
  const [pillarCounts, setPillarCounts] = useState<Record<string, number>>({});
  const [planCompliance, setPlanCompliance] = useState<
    Array<{
      department: InzanDepartment;
      planFileName: string | null;
      webViewLink: string | null;
      modifiedTime: string | null;
      updatedThisMonth: boolean;
    }>
  >([]);
  const [driveStatus, setDriveStatus] = useState<DriveSyncStatus | null>(null);
  const [vaultLoading, setVaultLoading] = useState(true);
  const [syncingDrive, setSyncingDrive] = useState(false);

  // Approval Registry state
  const [category, setCategory] = useState<DocumentCategory | 'all'>('all');
  const [department, setDepartment] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [formCategory, setFormCategory] = useState<DocumentCategory>('systems_processes');
  const [formDepartment, setFormDepartment] = useState<InzanDepartment>(user?.department || 'Operations');
  const [externalUrl, setExternalUrl] = useState('');
  const [description, setDescription] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [submitNow, setSubmitNow] = useState(true);
  const [approverId, setApproverId] = useState('');
  const [submissionNote, setSubmissionNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [showDriveSetupHint, setShowDriveSetupHint] = useState(false);

  const [previewDoc, setPreviewDoc] = useState<{ title: string; url: string } | null>(null);
  const [submitTargetDoc, setSubmitTargetDoc] = useState<DocumentRecord | null>(null);
  const [resubmitApproverId, setResubmitApproverId] = useState('');
  const [resubmitNote, setResubmitNote] = useState('');

  const loadVault = useCallback(async () => {
    setVaultLoading(true);
    try {
      const res = await api.getDriveVault({
        department: vaultDept,
        pillar: vaultPillar,
        q: vaultSearch.trim() || undefined,
      });
      setVaultItems(res.items);
      setPinnedItems(res.pinnedItems);
      setDepartmentCounts(res.departmentCounts);
      setPillarCounts(res.pillarCounts);
      setPlanCompliance(res.planCompliance);
      setDriveStatus(res.status);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed loading Drive Vault');
    } finally {
      setVaultLoading(false);
    }
  }, [vaultDept, vaultPillar, vaultSearch]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getDocuments({
        category,
        department,
        q: search.trim() || undefined,
      });
      setDocs(res.documents);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed loading documents');
    } finally {
      setLoading(false);
    }
  }, [category, department, search]);

  useEffect(() => {
    void loadVault();
  }, [loadVault]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSyncDrive = async () => {
    setSyncingDrive(true);
    try {
      const res = await api.triggerDriveSync();
      if (res.configured) {
        toast.success(`Live Google Drive sync completed (${res.syncedCount} files)`);
      } else {
        toast.info(`Catalog refreshed (${res.syncedCount} indexed files · ${res.mode})`);
      }
      await loadVault();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Drive sync failed');
    } finally {
      setSyncingDrive(false);
    }
  };

  useEffect(() => {
    if (user && !approverId) {
      const sup = findSupervisorStaff(user, staff);
      if (sup) setApproverId(sup.id);
    }
  }, [user, staff, approverId]);

  const parsedPreview = externalUrl.trim() ? parseGoogleResourceUrl(externalUrl) : null;

  const handlePickFromDrive = async () => {
    if (!isDrivePickerConfigured(settings?.googleClientId, settings?.googleApiKey)) {
      setShowDriveSetupHint(true);
      toast.info('Configure Google OAuth Client ID & API Key in Org & Settings to enable one-click Drive Picker — or paste any Drive/Docs/Forms link directly below.');
      return;
    }
    try {
      const picked = await openGoogleDrivePicker({
        clientId: settings?.googleClientId,
        apiKey: settings?.googleApiKey,
      });
      if (picked) {
        setExternalUrl(picked.url);
        if (!title.trim()) setTitle(picked.name);
        toast.success(`Selected "${picked.name}" from Google Drive`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Google Drive Picker failed');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.createDocument({
        title,
        category: formCategory,
        department: formDepartment,
        description,
        externalUrl,
        submitForApproval: submitNow,
        approverId: submitNow ? approverId || null : null,
        submissionNote,
        tags: tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      toast.success(submitNow ? 'Document saved & submitted for approval' : 'Document saved as draft');
      setCreateOpen(false);
      setTitle('');
      setExternalUrl('');
      setDescription('');
      setTagsText('');
      setSubmissionNote('');
      await Promise.all([load(), refreshSession()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save document');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitExisting = async () => {
    if (!submitTargetDoc) return;
    try {
      await api.submitDocumentApproval(submitTargetDoc.id, {
        approverId: resubmitApproverId || undefined,
        submissionNote: resubmitNote || undefined,
      });
      toast.success('Submitted for approval');
      setSubmitTargetDoc(null);
      setResubmitNote('');
      await Promise.all([load(), refreshSession()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed submitting for approval');
    }
  };

  const handleDelete = async (doc: DocumentRecord) => {
    if (!window.confirm(`Delete "${doc.title}" from the registry? (Your Google Drive file remains untouched.)`)) {
      return;
    }
    try {
      await api.deleteDocument(doc.id);
      toast.success('Removed document link from hub');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed deleting document');
    }
  };

  const sourceIcon = (doc: DocumentRecord) => {
    switch (doc.sourceType) {
      case 'google_sheet':
        return <FileSpreadsheet className="w-4 h-4 text-emerald-500" />;
      case 'google_drive_folder':
        return <FolderOpen className="w-4 h-4 text-amber-500" />;
      case 'google_form':
        return <BookOpen className="w-4 h-4 text-purple-500" />;
      default:
        return <FileText className="w-4 h-4 text-blue-500" />;
    }
  };

  const vaultMimeIcon = (mime: string) => {
    if (mime.includes('folder')) return <FolderOpen className="w-4 h-4 text-[var(--inzan-gold)]" />;
    if (mime.includes('spreadsheet') || mime.includes('excel') || mime.includes('csv')) {
      return <FileSpreadsheet className="w-4 h-4 text-emerald-500" />;
    }
    if (mime.includes('presentation') || mime.includes('pdf')) {
      return <BookOpen className="w-4 h-4 text-purple-400" />;
    }
    return <FileText className="w-4 h-4 text-blue-400" />;
  };

  const totalVaultCount = Object.values(departmentCounts).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-2 border-b border-[var(--border)]">
        <div>
          <div className="flex items-center gap-2.5">
            <SectionEyebrow accent="gold">INZAN Drive Vault & SOP Registry</SectionEyebrow>
            <InzanSignatureDashes />
          </div>
          <h2 className="text-lg sm:text-xl font-bold tracking-tight mt-1">
            I | A G8 Google Drive Workspace & Approved SOPs
          </h2>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
            Role-protected 8-department Drive index with inline preview, monthly plan compliance & approval workflow
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--card)] p-1">
            <button
              type="button"
              onClick={() => setViewMode('vault')}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer',
                viewMode === 'vault'
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              )}
            >
              Drive Workspace Vault
            </button>
            <button
              type="button"
              onClick={() => setViewMode('registry')}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer',
                viewMode === 'registry'
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              )}
            >
              Approval Registry ({docs.length})
            </button>
          </div>

          {viewMode === 'vault' ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void handleSyncDrive()}
              disabled={syncingDrive}
            >
              <RefreshCw className={cn('w-3.5 h-3.5', syncingDrive && 'animate-spin')} />
              {syncingDrive ? 'Syncing...' : 'Sync Drive'}
            </Button>
          ) : (
            <Button size="sm" onClick={() => setCreateOpen(true)} className="shrink-0">
              <Plus className="w-4 h-4" /> Attach Google Doc / Drive / Form
            </Button>
          )}
        </div>
      </div>

      {viewMode === 'vault' && (
        <div className="space-y-4">
          {/* Drive Sync Status Bar */}
          {driveStatus && (
            <Card className="p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <HardDrive className="w-4 h-4 text-[var(--inzan-gold)]" />
                  {totalVaultCount} accessible Drive items
                </span>
                <span className="text-[var(--muted-foreground)]">·</span>
                <span className="px-2 py-0.5 rounded bg-[var(--secondary)] text-[11px] font-medium">
                  Mode: {driveStatus.serviceAccountConfigured ? 'Live Service Account' : driveStatus.mode}
                </span>
                {driveStatus.lastSyncedAt && (
                  <span className="text-[11px] text-[var(--muted-foreground)]">
                    Last sync: {new Date(driveStatus.lastSyncedAt).toLocaleString()}
                  </span>
                )}
              </div>
              <a
                href={`https://drive.google.com/drive/folders/${driveStatus.rootFolderId}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--inzan-gold)] hover:underline"
              >
                Open Root Drive Folder <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </Card>
          )}

          {/* Pinned Executive Core Strip */}
          {pinnedItems.length > 0 && (
            <div className="space-y-2">
              <SectionEyebrow accent="gold">Pinned Executive Core</SectionEyebrow>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {pinnedItems.slice(0, 6).map((item) => (
                  <Card
                    key={item.googleFileId}
                    className="p-3.5 flex items-center justify-between gap-2.5 border-[var(--inzan-gold)]/25"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <Pin className="w-3.5 h-3.5 text-[var(--inzan-gold)] mt-1 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">{item.name}</p>
                        <div className="flex items-center gap-1.5 mt-1">
                          <DepartmentBadge department={item.department} />
                          <span className="text-[10px] text-[var(--muted-foreground)] truncate">
                            {item.pillar}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() =>
                          setPreviewDoc({
                            title: item.name,
                            url: item.embedUrl || item.webViewLink,
                          })
                        }
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </Button>
                      <a
                        href={item.webViewLink}
                        target="_blank"
                        rel="noreferrer"
                        className="p-1.5 rounded-lg hover:bg-[var(--secondary)] text-[var(--muted-foreground)]"
                        aria-label={`Open ${item.name} in Google Drive`}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {/* Monthly Plan Drive Compliance */}
          {planCompliance.length > 0 && (
            <ExpandablePanel
              title="Monthly Plan Drive Compliance"
              summary={`${planCompliance.filter((p) => p.updatedThisMonth).length}/${planCompliance.length} departments updated this month`}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {planCompliance.map((pc) => (
                  <div
                    key={pc.department}
                    className="p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/25 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <DepartmentBadge department={pc.department} />
                      {pc.updatedThisMonth ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-500">
                          <CheckCircle2 className="w-3 h-3" /> Updated
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-500">
                          <Clock className="w-3 h-3" /> Pending
                        </span>
                      )}
                    </div>
                    <p className="font-medium truncate">
                      {pc.planFileName || 'No monthly plan file indexed'}
                    </p>
                    {pc.webViewLink && (
                      <a
                        href={pc.webViewLink}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--inzan-gold)] hover:underline"
                      >
                        Open Plan <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </ExpandablePanel>
          )}

          {/* 8-Department Chips */}
          <div className="flex flex-wrap items-center gap-1.5 pb-1">
            <button
              type="button"
              onClick={() => setVaultDept('all')}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer',
                vaultDept === 'all'
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'bg-[var(--card)] border border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              )}
            >
              All ({totalVaultCount})
            </button>
            {INZAN_DEPARTMENTS.map((dept) => {
              const cnt = departmentCounts[dept] ?? 0;
              return (
                <button
                  key={dept}
                  type="button"
                  onClick={() => setVaultDept(dept)}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer',
                    vaultDept === dept
                      ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                      : 'bg-[var(--card)] border border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  )}
                >
                  {dept} ({cnt})
                </button>
              );
            })}
          </div>

          {/* Search & Pillar Filter */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="relative flex-1 w-full sm:max-w-sm">
              <Search className="w-4 h-4 absolute left-3 top-3.5 sm:top-2.5 text-[var(--muted-foreground)]" />
              <Input
                className="pl-9"
                placeholder="Search Drive files, folders, SOPs, templates..."
                value={vaultSearch}
                onChange={(e) => setVaultSearch(e.target.value)}
              />
            </div>
            <div className="w-full sm:w-52">
              <Select value={vaultPillar} onChange={(e) => setVaultPillar(e.target.value)}>
                <option value="all">All Knowledge Pillars</option>
                {Object.entries(pillarCounts).map(([p, c]) => (
                  <option key={p} value={p}>
                    {p} ({c})
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {vaultLoading ? (
            <div className="h-1.5 w-full rounded-full bg-[var(--secondary)] overflow-hidden">
              <div className="h-full w-1/2 bg-[var(--inzan-gold)] animate-pulse" />
            </div>
          ) : vaultItems.length === 0 ? (
            <Card className="p-10 text-center space-y-2">
              <FolderOpen className="w-8 h-8 mx-auto text-[var(--muted-foreground)] opacity-60" />
              <p className="text-sm font-semibold">No Drive files match these filters</p>
              <p className="text-xs text-[var(--muted-foreground)]">
                Sensitive folders (Finance, Legal, Confidential Plans) are automatically scoped to authorized roles.
              </p>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {vaultItems.map((item) => (
                <Card key={item.googleFileId} className="p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {vaultMimeIcon(item.mimeType)}
                        <p className="text-sm font-semibold truncate">{item.name}</p>
                      </div>
                      {item.sensitivity !== 'public_staff' && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500 shrink-0">
                          {item.sensitivity === 'executive_only' ? (
                            <>
                              <ShieldAlert className="w-3 h-3" /> Exec Only
                            </>
                          ) : (
                            <>
                              <Lock className="w-3 h-3" /> Dept RBAC
                            </>
                          )}
                        </span>
                      )}
                    </div>

                    <p className="text-[11px] text-[var(--muted-foreground)] truncate">
                      {item.subfolderPath || item.department}
                    </p>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <DepartmentBadge department={item.department} />
                      <span className="text-[10px] px-2 py-0.5 rounded bg-[var(--secondary)] text-[var(--muted-foreground)]">
                        {item.pillar}
                      </span>
                      <span className="text-[10px] text-[var(--muted-foreground)]">
                        Modified {new Date(item.modifiedTime).toLocaleDateString()}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-[var(--border)]">
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() =>
                        setPreviewDoc({
                          title: item.name,
                          url: item.embedUrl || item.webViewLink,
                        })
                      }
                    >
                      <Eye className="w-3.5 h-3.5" /> Preview
                    </Button>
                    <a
                      href={item.webViewLink}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-[var(--border)] hover:bg-[var(--secondary)] text-xs font-medium"
                    >
                      Open <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {viewMode === 'registry' && (
        <>
          {/* Category Tabs */}
          <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-[var(--border)] pb-3 -mx-1 px-1">
            {CATEGORY_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer whitespace-nowrap shrink-0',
                  category === tab.id
                    ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                    : 'bg-[var(--card)] border border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Filters */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3">
            <div className="relative flex-1 w-full sm:max-w-sm">
              <Search className="w-4 h-4 absolute left-3 top-3.5 sm:top-2.5 text-[var(--muted-foreground)]" />
              <Input
                className="pl-9"
                placeholder="Search titles, descriptions, tags..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="w-full sm:w-48">
              <Select value={department} onChange={(e) => setDepartment(e.target.value)}>
                <option value="all">All 8 Departments</option>
                {INZAN_DEPARTMENTS.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
              </Select>
            </div>
          </div>

      {loading ? (
        <Card className="p-8 text-center text-xs text-[var(--muted-foreground)]">Loading documents...</Card>
      ) : docs.length === 0 ? (
        <Card className="p-10 text-center space-y-2">
          <FileText className="w-8 h-8 mx-auto text-[var(--muted-foreground)] opacity-60" />
          <p className="text-sm font-semibold">No documents match these filters</p>
          <p className="text-xs text-[var(--muted-foreground)]">
            Attach a Google Doc, Sheet, Slides deck, Form, or Drive folder to organize department knowledge.
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {docs.map((doc) => (
            <Card key={doc.id} className="p-4 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {sourceIcon(doc)}
                    <span className="text-[11px] font-medium text-[var(--muted-foreground)]">
                      {getSourceTypeLabel(doc.sourceType)} · v{doc.version}
                    </span>
                  </div>
                  <ApprovalBadge status={doc.approvalStatus} />
                </div>

                <h3 className="text-sm font-semibold leading-snug">{doc.title}</h3>
                {doc.description && (
                  <p className="text-xs text-[var(--muted-foreground)] line-clamp-2">{doc.description}</p>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                  <DepartmentBadge department={doc.department} />
                  {doc.tags.map((t) => (
                    <span
                      key={t}
                      className="px-2 py-0.5 text-[10px] rounded-full bg-[var(--secondary)] text-[var(--muted-foreground)]"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              </div>

              <div className="pt-3 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--muted-foreground)] truncate">
                  Owner: {doc.ownerName}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => setPreviewDoc({ title: doc.title, url: doc.externalUrl })}
                  >
                    <Eye className="w-3.5 h-3.5" /> Preview
                  </Button>
                  <a
                    href={doc.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center h-7 w-7 rounded-md border border-[var(--border)] hover:bg-[var(--secondary)]"
                    title="Open in Google"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  {doc.approvalStatus !== 'pending' && doc.approvalStatus !== 'approved' && (
                    <Button
                      size="xs"
                      onClick={() => {
                        setSubmitTargetDoc(doc);
                        setResubmitApproverId(doc.approverId || approverId);
                      }}
                    >
                      <Send className="w-3 h-3" /> Submit
                    </Button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDelete(doc)}
                    className="p-1.5 rounded-md text-[var(--muted-foreground)] hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                    title="Delete link"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Attach Google Resource Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Attach Google Doc, Form, Sheet, or Drive File"
        subtitle="Auto-detects Google Drive/Docs/Forms embed previews and optionally triggers supervisor approval"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[var(--secondary)]/60 border border-[var(--border)]">
            <div className="text-xs">
              <p className="font-semibold">Google Drive Picker</p>
              <p className="text-[var(--muted-foreground)]">
                Browse INZAN Google Drive directly or paste any Google Docs / Forms / Drive share link below
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => void handlePickFromDrive()}>
              <HardDrive className="w-3.5 h-3.5" /> Pick from Google Drive
            </Button>
          </div>

          {showDriveSetupHint && (
            <div className="p-3 rounded-xl border border-amber-500/35 bg-amber-500/10 text-xs space-y-1">
              <p className="font-semibold text-amber-500">Free Google Drive Picker Setup (Optional):</p>
              <p className="text-[var(--muted-foreground)]">
                1. Enable Google Picker API in Google Cloud Console ($0 free tier). 2. Create an OAuth Web Client ID & API Key. 3. Paste them in <strong>Org & Settings → Integrations</strong>. Meanwhile, pasting any Google URL works immediately!
              </p>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium mb-1">Google Drive / Docs / Sheets / Forms URL *</label>
            <Input
              placeholder="https://docs.google.com/document/d/... or /forms/d/..."
              value={externalUrl}
              onChange={(e) => setExternalUrl(e.target.value)}
              required
            />
            {parsedPreview && (
              <p
                className={cn(
                  'text-[11px] mt-1',
                  parsedPreview.valid ? 'text-emerald-500' : 'text-red-500'
                )}
              >
                {parsedPreview.valid
                  ? `Detected: ${parsedPreview.label}${parsedPreview.embedUrl ? ' (Inline preview supported)' : ''}`
                  : parsedPreview.error}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Document Title *</label>
              <Input
                placeholder="e.g. Q4 Trainer Onboarding Manual"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Category *</label>
              <Select
                value={formCategory}
                onChange={(e) => setFormCategory(e.target.value as DocumentCategory)}
              >
                {CATEGORY_TABS.filter((c) => c.id !== 'all').map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Department</label>
              <Select
                value={formDepartment}
                onChange={(e) => setFormDepartment(e.target.value as InzanDepartment)}
              >
                {INZAN_DEPARTMENTS.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Tags (comma separated)</label>
              <Input
                placeholder="SOP, Front Desk, Onboarding"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Summary / Scope</label>
            <Textarea
              rows={2}
              placeholder="What this SOP, manual, form, plan, or report governs..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="p-3.5 rounded-xl border border-[var(--border)] space-y-3">
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={submitNow}
                onChange={(e) => setSubmitNow(e.target.checked)}
                className="rounded"
              />
              Submit immediately for corporate approval
            </label>

            {submitNow && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium mb-1">Assigned Approver</label>
                  <Select value={approverId} onChange={(e) => setApproverId(e.target.value)}>
                    <option value="">Auto-select supervisor</option>
                    {staff
                      .filter((s) => s.active)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.fullName} ({s.jobTitle})
                        </option>
                      ))}
                  </Select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium mb-1">Submission Note</label>
                  <Input
                    placeholder="Ready for review & sign-off"
                    value={submissionNote}
                    onChange={(e) => setSubmissionNote(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : submitNow ? 'Save & Request Approval' : 'Save Draft'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Submit Existing Doc Modal */}
      <Modal
        open={Boolean(submitTargetDoc)}
        onClose={() => setSubmitTargetDoc(null)}
        title={`Submit "${submitTargetDoc?.title || ''}" for Approval`}
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1">Approver</label>
            <Select
              value={resubmitApproverId}
              onChange={(e) => setResubmitApproverId(e.target.value)}
            >
              {staff
                .filter((s) => s.active)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName} ({s.jobTitle})
                  </option>
                ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Submission Note</label>
            <Textarea
              rows={2}
              placeholder="Summary of changes or sections to verify..."
              value={resubmitNote}
              onChange={(e) => setResubmitNote(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setSubmitTargetDoc(null)}>
              Cancel
            </Button>
            <Button onClick={() => void handleSubmitExisting()}>Submit for Approval</Button>
          </div>
        </div>
      </Modal>
        </>
      )}

      <GoogleEmbedModal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.title || ''}
        url={previewDoc?.url || null}
      />
    </div>
  );
}

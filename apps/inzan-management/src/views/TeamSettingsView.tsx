import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  Building2,
  Database,
  FileText,
  HardDrive,
  Mail,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Target,
  UserPlus,
} from 'lucide-react';
import {
  DEPARTMENT_META,
  INZAN_DEPARTMENTS,
  INZAN_JOB_TITLES,
  INZAN_SUPERVISOR_TITLES,
  type InzanJobTitle,
} from '@shared/inzanOrg';
import type { DriveSyncStatus, MonthlyTargets, StaffMember } from '@shared/types';
import { ExecutiveBriefModal } from '../components/ExecutiveBriefModal';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import {
  Button,
  Card,
  DepartmentBadge,
  Input,
  Modal,
  Select,
} from '../components/ui';

const ALL_TITLES: InzanJobTitle[] = INZAN_DEPARTMENTS.flatMap((d) => INZAN_JOB_TITLES[d]);

export function TeamSettingsView() {
  const { user, staff, settings, refreshStaffAndSettings, refreshSession } = useAuth();

  const [companyName, setCompanyName] = useState(settings?.companyName || 'INZAN Athletics');
  const [googleClientId, setGoogleClientId] = useState(settings?.googleClientId || '');
  const [googleApiKey, setGoogleApiKey] = useState(settings?.googleApiKey || '');
  const [driveRootFolderUrl, setDriveRootFolderUrl] = useState(settings?.driveRootFolderUrl || '');
  const [q1Hours, setQ1Hours] = useState(settings?.escalationQ1Hours ?? 2);
  const [q2Hours, setQ2Hours] = useState(settings?.escalationQ2Hours ?? 24);
  const [approvalHours, setApprovalHours] = useState(settings?.approvalSlaHours ?? 24);
  const [savingSettings, setSavingSettings] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newTitle, setNewTitle] = useState<InzanJobTitle>('Front Desk');
  const [addingStaff, setAddingStaff] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const [driveStatus, setDriveStatus] = useState<DriveSyncStatus | null>(null);
  const [syncingDrive, setSyncingDrive] = useState(false);
  const [targets, setTargets] = useState<MonthlyTargets | null>(null);
  const [savingTargets, setSavingTargets] = useState(false);
  const [briefOpen, setBriefOpen] = useState(false);

  useEffect(() => {
    void api
      .getDriveVault()
      .then((res) => setDriveStatus(res.status))
      .catch(() => {});
    void api
      .getMasterDashboard()
      .then((res) => setTargets(res.targets))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (settings) {
      setCompanyName(settings.companyName);
      setGoogleClientId(settings.googleClientId);
      setGoogleApiKey(settings.googleApiKey);
      setDriveRootFolderUrl(settings.driveRootFolderUrl);
      setQ1Hours(settings.escalationQ1Hours);
      setQ2Hours(settings.escalationQ2Hours);
      setApprovalHours(settings.approvalSlaHours);
    }
  }, [settings]);

  const isManagerOrExec = user?.roleLevel === 'executive' || user?.roleLevel === 'manager';
  const canEditTargets = user
    ? user.roleLevel === 'executive' || user.roleLevel === 'manager'
    : false;

  const handleSyncDriveNow = async () => {
    setSyncingDrive(true);
    try {
      const res = await api.triggerDriveSync();
      toast.success(`Drive status synced (${res.syncedCount} items · ${res.mode})`);
      const vault = await api.getDriveVault();
      setDriveStatus(vault.status);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Drive sync failed');
    } finally {
      setSyncingDrive(false);
    }
  };

  const handleSaveTargets = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targets) return;
    setSavingTargets(true);
    try {
      const res = await api.updateMonthlyTargets(targets);
      setTargets(res.targets);
      toast.success('Master Dashboard monthly KPI targets saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update targets');
    } finally {
      setSavingTargets(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await api.updateSettings({
        companyName,
        googleClientId,
        googleApiKey,
        driveRootFolderUrl,
        escalationQ1Hours: Number(q1Hours),
        escalationQ2Hours: Number(q2Hours),
        approvalSlaHours: Number(approvalHours),
      });
      toast.success('Workspace settings saved to Cloudflare D1');
      await refreshStaffAndSettings();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed saving settings');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingStaff(true);
    try {
      await api.createStaff({ email: newEmail, fullName: newName, jobTitle: newTitle });
      toast.success('Staff member added to org directory');
      setAddOpen(false);
      setNewEmail('');
      setNewName('');
      await refreshStaffAndSettings();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed adding staff member');
    } finally {
      setAddingStaff(false);
    }
  };

  const handleChangeRole = async (member: StaffMember, nextTitle: InzanJobTitle) => {
    try {
      await api.updateStaff(member.id, { jobTitle: nextTitle });
      toast.success(`Updated ${member.fullName} to ${nextTitle}`);
      await refreshStaffAndSettings();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update role');
    }
  };

  const handleToggleActive = async (member: StaffMember) => {
    try {
      await api.updateStaff(member.id, { active: !member.active });
      toast.success(`${member.fullName} ${member.active ? 'deactivated' : 'reactivated'}`);
      await refreshStaffAndSettings();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed updating staff status');
    }
  };

  const handleRunEscalations = async () => {
    setScanning(true);
    try {
      const res = await api.runEscalationsNow();
      toast.success(
        `Scan finished: ${res.taskEscalations} task(s) & ${res.approvalEscalations} approval(s) escalated`
      );
      await refreshSession();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Escalation scan failed');
    } finally {
      setScanning(false);
    }
  };

  const handleSeedTemplates = async () => {
    setSeeding(true);
    try {
      const res = await api.seedStarterTemplates();
      toast.success(`Loaded ${res.inserted} new department starter templates into Documentation Hub`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Template load failed');
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold tracking-tight">7-Department Org Chart, Staff & $0/mo Cloudflare Config</h2>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
            Escalation hierarchy · Google Drive Picker OAuth · Automated Cron SLAs · Free-tier Email Dispatch
          </p>
        </div>
        {isManagerOrExec && (
          <div className="grid grid-cols-1 sm:flex flex-wrap items-center gap-2 w-full lg:w-auto">
            <Button variant="outline" size="sm" onClick={() => void handleRunEscalations()} disabled={scanning} className="w-full sm:w-auto">
              <ShieldAlert className="w-4 h-4" />
              {scanning ? 'Running...' : 'Run Escalation Scan Now'}
            </Button>
            {user?.roleLevel === 'executive' && (
              <Button variant="secondary" size="sm" onClick={() => void handleSeedTemplates()} disabled={seeding} className="w-full sm:w-auto">
                <Sparkles className="w-4 h-4" />
                {seeding ? 'Loading...' : 'Load Starter Templates'}
              </Button>
            )}
            <Button size="sm" onClick={() => setAddOpen(true)} className="w-full sm:w-auto">
              <UserPlus className="w-4 h-4" /> Add Staff Member
            </Button>
          </div>
        )}
      </div>

      {/* 7-Department Hierarchy Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {INZAN_DEPARTMENTS.map((dept) => {
          const meta = DEPARTMENT_META[dept];
          const deptStaff = staff.filter((s) => s.department === dept && s.active);
          return (
            <Card key={dept} className="p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <DepartmentBadge department={dept} />
                <span className="text-xs font-semibold text-[var(--muted-foreground)]">
                  {deptStaff.length} active
                </span>
              </div>
              <p className="text-[11px] text-[var(--muted-foreground)] leading-relaxed">{meta.summary}</p>
              <div className="pt-2 border-t border-[var(--border)] space-y-1">
                {INZAN_JOB_TITLES[dept].map((title) => (
                  <div key={title} className="flex items-center justify-between text-[11px]">
                    <span className="font-medium">{title}</span>
                    <span className="text-[var(--muted-foreground)]">
                      → {INZAN_SUPERVISOR_TITLES[title] || 'Top Level'}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          );
        })}
      </div>

      {/* Staff Directory */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Building2 className="w-4 h-4" /> Staff Directory & Escalation Chain ({staff.length})
            </h3>
            <p className="text-xs text-[var(--muted-foreground)]">
              Pre-assign roles before staff log in with their INZAN Firebase Auth email
            </p>
          </div>
        </div>
        <div className="overflow-x-auto -mx-2 px-2">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-xs text-[var(--muted-foreground)]">
                <th className="pb-2 font-medium">Name</th>
                <th className="pb-2 font-medium">Email</th>
                <th className="pb-2 font-medium">Department</th>
                <th className="pb-2 font-medium">Job Title</th>
                <th className="pb-2 font-medium">Reports To</th>
                <th className="pb-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {staff.map((m) => (
                <tr key={m.id}>
                  <td className="py-2.5 pr-3 font-medium">{m.fullName}</td>
                  <td className="py-2.5 pr-3 text-xs text-[var(--muted-foreground)]">{m.email}</td>
                  <td className="py-2.5 pr-3">
                    <DepartmentBadge department={m.department} />
                  </td>
                  <td className="py-2.5 pr-3">
                    {isManagerOrExec ? (
                      <Select
                        value={m.jobTitle}
                        onChange={(e) => void handleChangeRole(m, e.target.value as InzanJobTitle)}
                        className="h-7 text-xs w-52"
                      >
                        {ALL_TITLES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <span className="text-xs">{m.jobTitle}</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-xs text-[var(--muted-foreground)]">
                    {m.supervisorTitle || 'Board / Owner'}
                  </td>
                  <td className="py-2.5">
                    {isManagerOrExec ? (
                      <Button
                        variant={m.active ? 'outline' : 'secondary'}
                        size="xs"
                        onClick={() => void handleToggleActive(m)}
                      >
                        {m.active ? 'Active' : 'Inactive'}
                      </Button>
                    ) : (
                      <span className="text-xs">{m.active ? 'Active' : 'Inactive'}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Integrations & $0/month Infrastructure */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-7 p-5 space-y-4">
          <h3 className="text-sm font-semibold">Google Drive Picker & SLA Escalation Settings</h3>
          <form onSubmit={handleSaveSettings} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Workspace Name</label>
                <Input value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Shared Google Drive Root URL</label>
                <Input
                  placeholder="https://drive.google.com/drive/folders/..."
                  value={driveRootFolderUrl}
                  onChange={(e) => setDriveRootFolderUrl(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Google OAuth Client ID (Free Tier)</label>
                <Input
                  placeholder="xxxx.apps.googleusercontent.com"
                  value={googleClientId}
                  onChange={(e) => setGoogleClientId(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Google Picker API Key (Free Tier)</label>
                <Input
                  placeholder="AIza..."
                  value={googleApiKey}
                  onChange={(e) => setGoogleApiKey(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Q1 Escalation (Hours)</label>
                <Input
                  type="number"
                  min={1}
                  value={q1Hours}
                  onChange={(e) => setQ1Hours(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Q2 Escalation (Hours)</label>
                <Input
                  type="number"
                  min={1}
                  value={q2Hours}
                  onChange={(e) => setQ2Hours(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Approval SLA (Hours)</label>
                <Input
                  type="number"
                  min={1}
                  value={approvalHours}
                  onChange={(e) => setApprovalHours(Number(e.target.value))}
                />
              </div>
            </div>

            {isManagerOrExec && (
              <Button type="submit" disabled={savingSettings}>
                <RefreshCw className="w-3.5 h-3.5" />
                {savingSettings ? 'Saving...' : 'Save Workspace Settings'}
              </Button>
            )}
          </form>
        </Card>

        <Card className="lg:col-span-5 p-5 space-y-4">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Database className="w-4 h-4 text-emerald-500" /> $0/month Cloudflare Stack Health
          </h3>
          <div className="space-y-2.5 text-xs">
            <div className="p-3 rounded-xl border border-[var(--border)]">
              <p className="font-semibold">Frontend + API Hosting</p>
              <p className="text-[var(--muted-foreground)] mt-0.5">
                Cloudflare Workers Static Assets (unlimited free static bandwidth) + Workers API (100,000 req/day free).
              </p>
            </div>
            <div className="p-3 rounded-xl border border-[var(--border)]">
              <p className="font-semibold">Database Isolation</p>
              <p className="text-[var(--muted-foreground)] mt-0.5">
                Dedicated Cloudflare D1 SQLite (5M free row reads/day). Zero Firestore reads — Inzan CRM Spark quota stays 100% untouched.
              </p>
            </div>
            <div className="p-3 rounded-xl border border-[var(--border)] flex items-start gap-2.5">
              <Mail className="w-4 h-4 mt-0.5 shrink-0 text-blue-500" />
              <div>
                <p className="font-semibold">
                  Email Delivery:{' '}
                  {settings?.emailProviderConfigured
                    ? `Active (${settings.emailProviderName.toUpperCase()})`
                    : 'Not Configured (In-App Active)'}
                </p>
                <p className="text-[var(--muted-foreground)] mt-0.5">
                  Optional $0/mo Resend (3,000/mo) or Brevo (300/day) via <code className="px-1 rounded bg-[var(--secondary)]">wrangler secret put RESEND_API_KEY</code>.
                </p>
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* Google Drive Live Sync & Master Dashboard Monthly Targets */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-6 p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[var(--inzan-gold)]" />
              Google Drive Live Sync & RBAC Vault Status
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="xs"
                variant="outline"
                onClick={() => void handleSyncDriveNow()}
                disabled={syncingDrive}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingDrive ? 'animate-spin' : ''}`} />
                {syncingDrive ? 'Syncing...' : 'Sync Drive Now'}
              </Button>
              <Button size="xs" variant="outline" onClick={() => setBriefOpen(true)}>
                <FileText className="w-3.5 h-3.5 text-[var(--inzan-gold)]" />
                Morning Brief
              </Button>
            </div>
          </div>
          {driveStatus ? (
            <div className="space-y-2 text-xs">
              <div className="p-3 rounded-xl border border-[var(--border)] space-y-1">
                <p>
                  <span className="text-[var(--muted-foreground)]">Root Folder ID:</span>{' '}
                  <code className="px-1 rounded bg-[var(--secondary)]">{driveStatus.rootFolderId}</code>
                </p>
                <p>
                  <span className="text-[var(--muted-foreground)]">Indexed Items:</span>{' '}
                  <strong>{driveStatus.itemCount}</strong> · Sync Mode:{' '}
                  <strong>{driveStatus.mode}</strong>
                </p>
                <p>
                  <span className="text-[var(--muted-foreground)]">Service Account Cron:</span>{' '}
                  <strong className={driveStatus.serviceAccountConfigured ? 'text-emerald-500' : 'text-amber-500'}>
                    {driveStatus.serviceAccountConfigured ? 'Configured (30-min cron active)' : 'Catalog seeded (add secret for auto-cron)'}
                  </strong>
                </p>
              </div>
              <p className="text-[11px] text-[var(--muted-foreground)]">
                To enable automated 30-minute Service Account pulls, run{' '}
                <code className="px-1 rounded bg-[var(--secondary)]">
                  wrangler secret put GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON
                </code>{' '}
                and share the workspace Drive folder as Viewer.
              </p>
            </div>
          ) : (
            <p className="text-xs text-[var(--muted-foreground)]">Loading Drive sync telemetry...</p>
          )}
        </Card>

        <Card className="lg:col-span-6 p-5 space-y-3.5">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Target className="w-4 h-4 text-[var(--inzan-gold)]" />
            Master Dashboard Monthly KPI Targets {targets ? `(${targets.monthKey})` : ''}
          </h3>
          {targets ? (
            <form onSubmit={(e) => void handleSaveTargets(e)} className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--muted-foreground)]">Total Rev (EGP)</span>
                  <Input
                    type="number"
                    disabled={!canEditTargets}
                    value={targets.totalRevenueTarget}
                    onChange={(e) =>
                      setTargets((t) => (t ? { ...t, totalRevenueTarget: Number(e.target.value) } : t))
                    }
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--muted-foreground)]">Sales Rev (EGP)</span>
                  <Input
                    type="number"
                    disabled={!canEditTargets}
                    value={targets.salesRevenueTarget}
                    onChange={(e) =>
                      setTargets((t) => (t ? { ...t, salesRevenueTarget: Number(e.target.value) } : t))
                    }
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--muted-foreground)]">Fitness Rev (EGP)</span>
                  <Input
                    type="number"
                    disabled={!canEditTargets}
                    value={targets.fitnessRevenueTarget}
                    onChange={(e) =>
                      setTargets((t) => (t ? { ...t, fitnessRevenueTarget: Number(e.target.value) } : t))
                    }
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--muted-foreground)]">Active Members</span>
                  <Input
                    type="number"
                    disabled={!canEditTargets}
                    value={targets.activeMembersTarget}
                    onChange={(e) =>
                      setTargets((t) => (t ? { ...t, activeMembersTarget: Number(e.target.value) } : t))
                    }
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--muted-foreground)]">Acquisitions</span>
                  <Input
                    type="number"
                    disabled={!canEditTargets}
                    value={targets.acquisitionsTarget}
                    onChange={(e) =>
                      setTargets((t) => (t ? { ...t, acquisitionsTarget: Number(e.target.value) } : t))
                    }
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--muted-foreground)]">Renewals</span>
                  <Input
                    type="number"
                    disabled={!canEditTargets}
                    value={targets.renewalsTarget}
                    onChange={(e) =>
                      setTargets((t) => (t ? { ...t, renewalsTarget: Number(e.target.value) } : t))
                    }
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--muted-foreground)]">Monthly Check-ins</span>
                  <Input
                    type="number"
                    disabled={!canEditTargets}
                    value={targets.monthlyCheckinsTarget}
                    onChange={(e) =>
                      setTargets((t) => (t ? { ...t, monthlyCheckinsTarget: Number(e.target.value) } : t))
                    }
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--muted-foreground)]">Daily Check-ins</span>
                  <Input
                    type="number"
                    disabled={!canEditTargets}
                    value={targets.dailyCheckinsTarget}
                    onChange={(e) =>
                      setTargets((t) => (t ? { ...t, dailyCheckinsTarget: Number(e.target.value) } : t))
                    }
                  />
                </label>
              </div>
              {canEditTargets && (
                <Button type="submit" size="sm" disabled={savingTargets}>
                  {savingTargets ? 'Saving Targets...' : 'Save Monthly KPI Targets'}
                </Button>
              )}
            </form>
          ) : (
            <p className="text-xs text-[var(--muted-foreground)]">Loading monthly targets...</p>
          )}
        </Card>
      </div>

      {/* Add Staff Modal */}
      <ExecutiveBriefModal open={briefOpen} onClose={() => setBriefOpen(false)} />
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add INZAN Staff Member"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleAddStaff} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium mb-1">Full Name *</label>
            <Input value={newName} onChange={(e) => setNewName(e.target.value)} required />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">INZAN Staff Email *</label>
            <Input
              type="email"
              placeholder="staff@inzanathletics.com"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Official INZAN Job Title *</label>
            <Select
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value as InzanJobTitle)}
            >
              {ALL_TITLES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={addingStaff}>
              <Plus className="w-4 h-4" /> {addingStaff ? 'Adding...' : 'Add Staff'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

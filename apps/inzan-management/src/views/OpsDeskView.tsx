import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CalendarRange,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileText,
  Flame,
  MessageSquareWarning,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { INZAN_DEPARTMENTS, type InzanDepartment } from '@shared/inzanOrg';
import type {
  ChecklistRun,
  ChecklistTemplate,
  CrmMemberMatch,
  DriveVaultItem,
  IncidentLog,
  IncidentSeverity,
  IncidentStatus,
  OpenCase,
  OpenCaseStatus,
  OpenCaseType,
  PhotoProof,
  WeeklyPlan,
  WeeklyPlanGoal,
} from '@shared/types';
import { useAuth } from '../context/AuthContext';
import type { OpsDeskTab } from '../components/OpsSpotlightModal';
import { GoogleEmbedModal } from '../components/GoogleEmbedModal';
import { api } from '../lib/api';
import { compressImageToDataUrl } from '../lib/imageCompress';
import {
  Button,
  Card,
  DepartmentBadge,
  GoalGradientBar,
  Input,
  InzanSignatureDashes,
  Modal,
  SectionEyebrow,
  Select,
  Textarea,
  TierBadge,
  cn,
} from '../components/ui';

function getCurrentMondayIso(): string {
  const dt = new Date();
  const day = dt.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function OpsDeskView({
  activeTab,
  onTabChange,
}: {
  activeTab: OpsDeskTab;
  onTabChange: (tab: OpsDeskTab) => void;
}) {
  const { user, staff } = useAuth();

  // Contextual Drive SOPs + Lightbox / Embed
  const [contextualSops, setContextualSops] = useState<DriveVaultItem[]>([]);
  const [previewSop, setPreviewSop] = useState<{ title: string; url: string } | null>(null);
  const [lightboxProof, setLightboxProof] = useState<PhotoProof | null>(null);

  // Weekly Plans state
  const [weekStart, setWeekStart] = useState(getCurrentMondayIso);
  const [wpDeptFilter, setWpDeptFilter] = useState('all');
  const [plans, setPlans] = useState<WeeklyPlan[]>([]);
  const [wpLoading, setWpLoading] = useState(false);
  const [wpModalOpen, setWpModalOpen] = useState(false);
  const [wpTitle, setWpTitle] = useState('');
  const [wpDept, setWpDept] = useState<InzanDepartment>(user?.department || 'Executive');
  const [wpSummary, setWpSummary] = useState('');
  const [wpGoalsText, setWpGoalsText] = useState('');
  const [wpDocUrl, setWpDocUrl] = useState('');

  // Checklists state
  const [runDate, setRunDate] = useState(getTodayIso);
  const [shift, setShift] = useState<'Morning' | 'Evening'>('Morning');
  const [templates, setTemplates] = useState<ChecklistTemplate[]>([]);
  const [runs, setRuns] = useState<ChecklistRun[]>([]);
  const [clLoading, setClLoading] = useState(false);
  const [clModalOpen, setClModalOpen] = useState(false);
  const [tplTitle, setTplTitle] = useState('');
  const [tplDept, setTplDept] = useState<InzanDepartment>(user?.department || 'Operations');
  const [tplZone, setTplZone] = useState('Main Gym Floor');
  const [tplItemsText, setTplItemsText] = useState('');

  // Incidents state
  const [incidents, setIncidents] = useState<IncidentLog[]>([]);
  const [incStatusFilter, setIncStatusFilter] = useState('all');
  const [incSeverityFilter, setIncSeverityFilter] = useState('all');
  const [incLoading, setIncLoading] = useState(false);
  const [incModalOpen, setIncModalOpen] = useState(false);
  const [incTitle, setIncTitle] = useState('');
  const [incCategory, setIncCategory] = useState<IncidentLog['category']>('facility');
  const [incSeverity, setIncSeverity] = useState<IncidentSeverity>('medium');
  const [incZone, setIncZone] = useState('Main Gym Floor');
  const [incDesc, setIncDesc] = useState('');
  const [incCreateQ1Task, setIncCreateQ1Task] = useState(true);

  // Open Cases state + CRM Autocomplete
  const [cases, setCases] = useState<OpenCase[]>([]);
  const [caseTypeFilter, setCaseTypeFilter] = useState('all');
  const [caseStatusFilter, setCaseStatusFilter] = useState('all');
  const [caseLoading, setCaseLoading] = useState(false);
  const [caseModalOpen, setCaseModalOpen] = useState(false);
  const [caseType, setCaseType] = useState<OpenCaseType>('complaint');
  const [casePriority, setCasePriority] = useState<OpenCase['priority']>('medium');
  const [caseDept, setCaseDept] = useState<InzanDepartment>('Experience');
  const [caseMemberQuery, setCaseMemberQuery] = useState('');
  const [caseMemberMatches, setCaseMemberMatches] = useState<CrmMemberMatch[]>([]);
  const [selectedCrmMember, setSelectedCrmMember] = useState<CrmMemberMatch | null>(null);
  const [caseMemberName, setCaseMemberName] = useState('');
  const [caseMemberId, setCaseMemberId] = useState('');
  const [caseMemberPhone, setCaseMemberPhone] = useState('');
  const [caseAmountEgp, setCaseAmountEgp] = useState('0');
  const [caseSubject, setCaseSubject] = useState('');
  const [caseDetails, setCaseDetails] = useState('');
  const [caseAutoRouteApproval, setCaseAutoRouteApproval] = useState(true);

  useEffect(() => {
    const ctx =
      activeTab === 'cases'
        ? 'cases'
        : activeTab === 'incidents'
          ? 'incidents'
          : activeTab === 'checklists'
            ? 'checklists'
            : 'sales';
    void api
      .getContextualDriveSops(ctx)
      .then((res) => setContextualSops(res.items))
      .catch(() => setContextualSops([]));
  }, [activeTab]);

  useEffect(() => {
    if (!caseModalOpen) return;
    const q = caseMemberQuery.trim();
    if (q.length < 2) {
      setCaseMemberMatches([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void api
        .searchCrmMembers(q)
        .then((res) => setCaseMemberMatches(res.members))
        .catch(() => setCaseMemberMatches([]));
    }, 150);
    return () => window.clearTimeout(timer);
  }, [caseModalOpen, caseMemberQuery]);

  const loadWeeklyPlans = useCallback(async () => {
    setWpLoading(true);
    try {
      const res = await api.getWeeklyPlans({
        weekStart,
        department: wpDeptFilter === 'all' ? undefined : wpDeptFilter,
      });
      setPlans(res.plans);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed loading weekly plans');
    } finally {
      setWpLoading(false);
    }
  }, [weekStart, wpDeptFilter]);

  const loadChecklists = useCallback(async () => {
    setClLoading(true);
    try {
      const res = await api.getChecklists(runDate);
      setTemplates(res.templates);
      setRuns(res.runs);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed loading checklists');
    } finally {
      setClLoading(false);
    }
  }, [runDate]);

  const loadIncidents = useCallback(async () => {
    setIncLoading(true);
    try {
      const res = await api.getIncidents({
        status: incStatusFilter === 'all' ? undefined : incStatusFilter,
        severity: incSeverityFilter === 'all' ? undefined : incSeverityFilter,
      });
      setIncidents(res.incidents);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed loading incidents');
    } finally {
      setIncLoading(false);
    }
  }, [incStatusFilter, incSeverityFilter]);

  const loadCases = useCallback(async () => {
    setCaseLoading(true);
    try {
      const res = await api.getCases({
        caseType: caseTypeFilter === 'all' ? undefined : caseTypeFilter,
        status: caseStatusFilter === 'all' ? undefined : caseStatusFilter,
      });
      setCases(res.cases);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed loading cases');
    } finally {
      setCaseLoading(false);
    }
  }, [caseTypeFilter, caseStatusFilter]);

  useEffect(() => {
    if (activeTab === 'weekly_plans') void loadWeeklyPlans();
    else if (activeTab === 'checklists') void loadChecklists();
    else if (activeTab === 'incidents') void loadIncidents();
    else if (activeTab === 'cases') void loadCases();
  }, [activeTab, loadWeeklyPlans, loadChecklists, loadIncidents, loadCases]);

  const handleToggleGoal = async (plan: WeeklyPlan, goalId: string) => {
    const nextGoals: WeeklyPlanGoal[] = plan.goals.map((g) =>
      g.id === goalId ? { ...g, done: !g.done } : g
    );
    try {
      const res = await api.updateWeeklyPlan(plan.id, { goals: nextGoals });
      setPlans((prev) => prev.map((p) => (p.id === plan.id ? res.plan : p)));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed updating weekly goal');
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const goals = wpGoalsText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((text, idx) => ({ id: `g-${idx + 1}`, text, done: false }));
    try {
      const res = await api.createWeeklyPlan({
        weekStart,
        department: wpDept,
        title: wpTitle.trim(),
        focusSummary: wpSummary.trim(),
        goals,
        linkedDocUrl: wpDocUrl.trim() || null,
      });
      setPlans((prev) => [res.plan, ...prev]);
      toast.success('Weekly plan created');
      setWpModalOpen(false);
      setWpTitle('');
      setWpSummary('');
      setWpGoalsText('');
      setWpDocUrl('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create weekly plan');
    }
  };

  const handleDeletePlan = async (id: string) => {
    if (!window.confirm('Delete this weekly plan?')) return;
    try {
      await api.deleteWeeklyPlan(id);
      setPlans((prev) => prev.filter((p) => p.id !== id));
      toast.success('Weekly plan deleted');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleToggleChecklistItem = async (template: ChecklistTemplate, itemId: string) => {
    const currentRun = runs.find((r) => r.templateId === template.id && r.shift === shift);
    const existingSet = new Set(currentRun?.completedItemIds ?? []);
    if (existingSet.has(itemId)) existingSet.delete(itemId);
    else existingSet.add(itemId);

    try {
      const res = await api.saveChecklistRun({
        templateId: template.id,
        runDate,
        shift,
        completedItemIds: Array.from(existingSet),
      });
      setRuns((prev) => {
        const rest = prev.filter((r) => !(r.templateId === template.id && r.shift === shift));
        return [...rest, res.run];
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save checklist');
    }
  };

  const handleUploadChecklistPhoto = async (
    template: ChecklistTemplate,
    file: File
  ) => {
    try {
      let currentRun = runs.find((r) => r.templateId === template.id && r.shift === shift);
      if (!currentRun) {
        const saved = await api.saveChecklistRun({
          templateId: template.id,
          runDate,
          shift,
          completedItemIds: [],
        });
        currentRun = saved.run;
      }
      const { dataUrl, mimeType } = await compressImageToDataUrl(file);
      const res = await api.uploadPhotoProof({
        entityType: 'checklist_run',
        entityId: currentRun.id,
        caption: `${template.zone} · ${shift} Shift`,
        mimeType,
        dataUrl,
      });
      toast.success('Photo proof attached to zone checklist');
      setRuns((prev) => {
        const nextProofs = [res.proof, ...(currentRun?.proofs ?? [])];
        const updatedRun: ChecklistRun = { ...currentRun!, proofs: nextProofs };
        const rest = prev.filter((r) => r.id !== currentRun!.id);
        return [...rest, updatedRun];
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Photo upload failed');
    }
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    const items = tplItemsText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((label, idx) => ({ id: `item-${idx + 1}`, label, critical: idx === 0 }));
    if (items.length === 0) {
      toast.error('Add at least one checklist item line');
      return;
    }
    try {
      const res = await api.createChecklistTemplate({
        title: tplTitle.trim(),
        department: tplDept,
        zone: tplZone.trim(),
        frequency: 'daily',
        items,
      });
      setTemplates((prev) => [...prev, res.template]);
      toast.success('Checklist template added');
      setClModalOpen(false);
      setTplTitle('');
      setTplItemsText('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed creating checklist');
    }
  };

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.createIncident({
        title: incTitle.trim(),
        category: incCategory,
        severity: incSeverity,
        zone: incZone.trim(),
        description: incDesc.trim(),
        createQ1Task: incCreateQ1Task,
      });
      setIncidents((prev) => [res.incident, ...prev]);
      toast.success(
        res.spawnedTaskId
          ? 'Incident logged + Q1 Task spawned automatically'
          : 'Incident logged'
      );
      setIncModalOpen(false);
      setIncTitle('');
      setIncDesc('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed logging incident');
    }
  };

  const handleEscalateIncident = async (inc: IncidentLog) => {
    try {
      await api.escalateIncidentToTask(inc.id);
      toast.success(`Spawned Q1 Do-First Task for "${inc.title}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Escalation failed');
    }
  };

  const handleUploadIncidentPhoto = async (inc: IncidentLog, file: File) => {
    try {
      const { dataUrl, mimeType } = await compressImageToDataUrl(file);
      const res = await api.uploadPhotoProof({
        entityType: 'incident',
        entityId: inc.id,
        caption: `[${inc.zone}] ${inc.title}`,
        mimeType,
        dataUrl,
      });
      setIncidents((prev) =>
        prev.map((x) =>
          x.id === inc.id ? { ...x, proofs: [res.proof, ...(x.proofs ?? [])] } : x
        )
      );
      toast.success('Photo proof attached to incident');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Photo upload failed');
    }
  };

  const handleUploadCasePhoto = async (c: OpenCase, file: File) => {
    try {
      const { dataUrl, mimeType } = await compressImageToDataUrl(file);
      const res = await api.uploadPhotoProof({
        entityType: 'open_case',
        entityId: c.id,
        caption: `[${c.caseType.toUpperCase()}] ${c.subject}`,
        mimeType,
        dataUrl,
      });
      setCases((prev) =>
        prev.map((x) =>
          x.id === c.id ? { ...x, proofs: [res.proof, ...(x.proofs ?? [])] } : x
        )
      );
      toast.success('Photo proof attached to case');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Photo upload failed');
    }
  };

  const handleDeleteProof = async (proof: PhotoProof) => {
    if (!window.confirm('Remove this photo proof?')) return;
    try {
      await api.deletePhotoProof(proof.id);
      setLightboxProof(null);
      if (proof.entityType === 'incident') {
        setIncidents((prev) =>
          prev.map((x) =>
            x.id === proof.entityId
              ? { ...x, proofs: (x.proofs ?? []).filter((p) => p.id !== proof.id) }
              : x
          )
        );
      } else if (proof.entityType === 'open_case') {
        setCases((prev) =>
          prev.map((x) =>
            x.id === proof.entityId
              ? { ...x, proofs: (x.proofs ?? []).filter((p) => p.id !== proof.id) }
              : x
          )
        );
      } else if (proof.entityType === 'checklist_run') {
        setRuns((prev) =>
          prev.map((r) =>
            r.id === proof.entityId
              ? { ...r, proofs: (r.proofs ?? []).filter((p) => p.id !== proof.id) }
              : r
          )
        );
      }
      toast.success('Photo proof deleted');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleUpdateIncidentStatus = async (inc: IncidentLog, status: IncidentStatus) => {
    let resolutionNote = inc.resolutionNote;
    if (status === 'resolved' || status === 'closed') {
      const input = window.prompt('Resolution note (optional):', inc.resolutionNote || 'Resolved');
      if (input === null) return;
      resolutionNote = input;
    }
    try {
      const res = await api.updateIncident(inc.id, { status, resolutionNote });
      setIncidents((prev) => prev.map((x) => (x.id === inc.id ? { ...res.incident, proofs: x.proofs } : x)));
      toast.success(`Incident marked ${status}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleCreateCase = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.createCase({
        caseType,
        priority: casePriority,
        department: caseDept,
        memberName: caseMemberName.trim(),
        memberId: caseMemberId.trim(),
        memberPhone: caseMemberPhone.trim(),
        amountEgp: Number(caseAmountEgp) || 0,
        subject: caseSubject.trim(),
        details: caseDetails.trim(),
        autoRouteApproval: caseType === 'refund' ? caseAutoRouteApproval : false,
      });
      setCases((prev) => [res.caseItem, ...prev]);
      toast.success(
        res.approvalId
          ? 'Refund case opened & auto-routed to Finance Approval Queue'
          : 'Member case opened'
      );
      setCaseModalOpen(false);
      setSelectedCrmMember(null);
      setCaseMemberQuery('');
      setCaseMemberName('');
      setCaseMemberId('');
      setCaseMemberPhone('');
      setCaseAmountEgp('0');
      setCaseSubject('');
      setCaseDetails('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed opening case');
    }
  };

  const handleUpdateCaseStatus = async (c: OpenCase, status: OpenCaseStatus) => {
    let resolutionNote = c.resolutionNote;
    if (status === 'resolved' || status === 'closed') {
      const input = window.prompt('Resolution / member outcome:', c.resolutionNote || 'Resolved');
      if (input === null) return;
      resolutionNote = input;
    }
    try {
      const res = await api.updateCase(c.id, { status, resolutionNote });
      setCases((prev) =>
        prev.map((x) => (x.id === c.id ? { ...res.caseItem, proofs: x.proofs } : x))
      );
      toast.success(`Case updated to ${status.replace('_', ' ')}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const tabs: Array<{ id: OpsDeskTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'weekly_plans', label: 'Weekly Plan', icon: CalendarRange },
    { id: 'checklists', label: 'Checklists', icon: ClipboardCheck },
    { id: 'incidents', label: 'Incident Log', icon: AlertTriangle },
    { id: 'cases', label: 'Open Cases', icon: MessageSquareWarning },
  ];

  const avgChecklistPct =
    templates.length > 0
      ? Math.round(
          templates.reduce((acc, tpl) => {
            const r = runs.find((run) => run.templateId === tpl.id && run.shift === shift);
            return acc + (r?.completionPct ?? 0);
          }, 0) / templates.length
        )
      : 0;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-[var(--border)]">
        <div>
          <div className="flex items-center gap-2.5">
            <SectionEyebrow accent="gold">INZAN Operations Desk</SectionEyebrow>
            <InzanSignatureDashes />
          </div>
          <h2 className="text-xl font-bold tracking-tight mt-1">
            Weekly Plan · Zone Checklists · Incident Log · Open Cases
          </h2>
        </div>

        <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--card)] p-1 overflow-x-auto no-scrollbar">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition cursor-pointer',
                  active
                    ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                )}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Contextual Drive SOPs Strip */}
      {contextualSops.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--inzan-gold)] shrink-0">
            Native Department SOPs:
          </span>
          {contextualSops.map((doc) => (
            <button
              key={doc.googleFileId}
              type="button"
              onClick={() =>
                setPreviewSop({ title: doc.name, url: doc.embedUrl || doc.webViewLink })
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--card)] hover:border-[var(--inzan-gold)]/50 text-xs shrink-0 cursor-pointer"
            >
              <FileText className="w-3 h-3 text-[var(--inzan-gold)]" />
              <span className="truncate max-w-48">{doc.name}</span>
            </button>
          ))}
        </div>
      )}

      {/* TAB 1: WEEKLY PLAN */}
      {activeTab === 'weekly_plans' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="date"
                value={weekStart}
                onChange={(e) => setWeekStart(e.target.value)}
                className="w-40"
              />
              <Select
                value={wpDeptFilter}
                onChange={(e) => setWpDeptFilter(e.target.value)}
                className="w-44"
              >
                <option value="all">All 8 Departments</option>
                {INZAN_DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </Select>
            </div>
            <Button size="sm" onClick={() => setWpModalOpen(true)}>
              <Plus className="w-4 h-4" /> New Weekly Plan
            </Button>
          </div>

          {wpLoading ? (
            <div className="h-1.5 w-full rounded-full bg-[var(--secondary)] overflow-hidden">
              <div className="h-full w-1/2 bg-[var(--inzan-gold)] animate-pulse" />
            </div>
          ) : plans.length === 0 ? (
            <Card className="p-10 text-center space-y-2">
              <CalendarRange className="w-8 h-8 mx-auto text-[var(--muted-foreground)] opacity-60" />
              <p className="text-sm font-semibold">No weekly plans logged for week of {weekStart}</p>
              <p className="text-xs text-[var(--muted-foreground)]">
                Create a department sprint plan with concrete weekly execution deliverables.
              </p>
            </Card>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {plans.map((plan) => (
                <Card key={plan.id} className="p-5 space-y-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <DepartmentBadge department={plan.department} />
                        <span className="text-[11px] text-[var(--muted-foreground)]">
                          Week {plan.weekStart} · Owner: {plan.ownerName || 'Staff'}
                        </span>
                      </div>
                      <h3 className="text-sm sm:text-base font-bold mt-1.5">{plan.title}</h3>
                      {plan.focusSummary && (
                        <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
                          {plan.focusSummary}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeletePlan(plan.id)}
                      className="p-1.5 rounded-lg text-[var(--muted-foreground)] hover:text-rose-500 hover:bg-[var(--secondary)] cursor-pointer"
                      aria-label="Delete weekly plan"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <GoalGradientBar
                    label="Sprint Completion"
                    current={plan.progress}
                    target={100}
                    unit="%"
                    accent="gold"
                    compact
                  />

                  <div className="space-y-1.5 pt-1">
                    {plan.goals.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => void handleToggleGoal(plan, g.id)}
                        className="w-full flex items-center gap-2.5 p-2 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/25 hover:bg-[var(--secondary)]/60 text-left text-xs transition cursor-pointer"
                      >
                        <span
                          className={cn(
                            'w-4 h-4 rounded border flex items-center justify-center shrink-0',
                            g.done
                              ? 'bg-emerald-500 border-emerald-500 text-white'
                              : 'border-[var(--input)]'
                          )}
                        >
                          {g.done && <Check className="w-3 h-3" />}
                        </span>
                        <span className={cn(g.done && 'line-through text-[var(--muted-foreground)]')}>
                          {g.text}
                        </span>
                      </button>
                    ))}
                  </div>

                  {plan.linkedDocUrl && (
                    <a
                      href={plan.linkedDocUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs text-[var(--inzan-gold)] hover:underline"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Open Linked Drive Plan
                    </a>
                  )}
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CHECKLISTS */}
      {activeTab === 'checklists' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="date"
                value={runDate}
                onChange={(e) => setRunDate(e.target.value)}
                className="w-40"
              />
              <Select
                value={shift}
                onChange={(e) => setShift(e.target.value as 'Morning' | 'Evening')}
                className="w-36"
              >
                <option value="Morning">Morning Shift</option>
                <option value="Evening">Evening Shift</option>
              </Select>
            </div>
            <Button size="sm" variant="outline" onClick={() => setClModalOpen(true)}>
              <Plus className="w-4 h-4" /> New Checklist Template
            </Button>
          </div>

          <Card className="p-4">
            <GoalGradientBar
              label={`Overall ${shift} Shift Zone Readiness (${runDate})`}
              current={avgChecklistPct}
              target={100}
              unit="%"
              accent="emerald"
            />
          </Card>

          {clLoading ? (
            <div className="h-1.5 w-full rounded-full bg-[var(--secondary)] overflow-hidden">
              <div className="h-full w-1/2 bg-emerald-500 animate-pulse" />
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {templates.map((tpl) => {
                const run = runs.find((r) => r.templateId === tpl.id && r.shift === shift);
                const doneSet = new Set(run?.completedItemIds ?? []);
                const pct = run?.completionPct ?? 0;
                const proofs = run?.proofs ?? [];
                return (
                  <Card key={tpl.id} className="p-5 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <DepartmentBadge department={tpl.department} />
                          <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--secondary)] text-[var(--muted-foreground)]">
                            {tpl.zone}
                          </span>
                        </div>
                        <h3 className="text-sm sm:text-base font-bold mt-1.5">{tpl.title}</h3>
                      </div>
                      <span
                        className={cn(
                          'text-xs font-bold px-2 py-1 rounded-lg',
                          pct === 100
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : 'bg-[var(--secondary)] text-[var(--foreground)]'
                        )}
                      >
                        {pct}%
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      {tpl.items.map((item) => {
                        const checked = doneSet.has(item.id);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => void handleToggleChecklistItem(tpl, item.id)}
                            className="w-full flex items-center justify-between gap-2 p-2 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/25 hover:bg-[var(--secondary)]/60 text-left text-xs transition cursor-pointer"
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <span
                                className={cn(
                                  'w-4 h-4 rounded border flex items-center justify-center shrink-0',
                                  checked
                                    ? 'bg-emerald-500 border-emerald-500 text-white'
                                    : 'border-[var(--input)]'
                                )}
                              >
                                {checked && <Check className="w-3 h-3" />}
                              </span>
                              <span className={cn(checked && 'line-through text-[var(--muted-foreground)]')}>
                                {item.label}
                              </span>
                            </span>
                            {item.critical && (
                              <span className="text-[10px] font-semibold uppercase text-amber-500 shrink-0">
                                Critical
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)]">
                      {run?.completedByName ? (
                        <p className="text-[11px] text-[var(--muted-foreground)] flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                          Updated by {run.completedByName}
                        </p>
                      ) : (
                        <span className="text-[11px] text-[var(--muted-foreground)]">No checks yet today</span>
                      )}

                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--border)] hover:bg-[var(--secondary)] text-xs font-medium cursor-pointer">
                        <Camera className="w-3.5 h-3.5 text-[var(--inzan-gold)]" />
                        Add Photo Proof
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="sr-only"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void handleUploadChecklistPhoto(tpl, file);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>

                    {proofs.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {proofs.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setLightboxProof(p)}
                            className="relative group w-14 h-14 rounded-lg overflow-hidden border border-[var(--border)] cursor-pointer"
                          >
                            <img src={p.dataUrl} alt={p.caption || 'Proof'} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: INCIDENT LOG */}
      {activeTab === 'incidents' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={incStatusFilter}
                onChange={(e) => setIncStatusFilter(e.target.value)}
                className="w-36"
              >
                <option value="all">All Statuses</option>
                <option value="open">Open</option>
                <option value="investigating">Investigating</option>
                <option value="resolved">Resolved</option>
                <option value="closed">Closed</option>
              </Select>
              <Select
                value={incSeverityFilter}
                onChange={(e) => setIncSeverityFilter(e.target.value)}
                className="w-36"
              >
                <option value="all">All Severities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </Select>
            </div>
            <Button size="sm" onClick={() => setIncModalOpen(true)}>
              <Plus className="w-4 h-4" /> Log Incident
            </Button>
          </div>

          {incLoading ? (
            <div className="h-1.5 w-full rounded-full bg-[var(--secondary)] overflow-hidden">
              <div className="h-full w-1/2 bg-rose-500 animate-pulse" />
            </div>
          ) : incidents.length === 0 ? (
            <Card className="p-10 text-center space-y-2">
              <AlertTriangle className="w-8 h-8 mx-auto text-[var(--muted-foreground)] opacity-60" />
              <p className="text-sm font-semibold">No incidents matching these filters</p>
            </Card>
          ) : (
            <div className="space-y-2.5">
              {incidents.map((inc) => (
                <Card key={inc.id} className="p-4 space-y-3">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            'text-[10px] font-bold uppercase px-2 py-0.5 rounded-md',
                            inc.severity === 'critical' || inc.severity === 'high'
                              ? 'bg-rose-500/15 text-rose-500'
                              : 'bg-amber-500/15 text-amber-500'
                          )}
                        >
                          {inc.severity}
                        </span>
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-[var(--secondary)]">
                          {inc.zone} · {inc.category}
                        </span>
                        <span className="text-[11px] text-[var(--muted-foreground)]">
                          Status: <strong className="text-[var(--foreground)]">{inc.status}</strong>
                        </span>
                      </div>
                      <p className="text-sm font-bold">{inc.title}</p>
                      {inc.description && (
                        <p className="text-xs text-[var(--muted-foreground)]">{inc.description}</p>
                      )}
                      {inc.resolutionNote && (
                        <p className="text-xs text-emerald-500">
                          Resolution: {inc.resolutionNote}
                        </p>
                      )}
                      <p className="text-[11px] text-[var(--muted-foreground)]">
                        Reported by {inc.reportedByName} · {new Date(inc.occurredAt).toLocaleString()}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <label className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-[var(--border)] hover:bg-[var(--secondary)] text-xs font-medium cursor-pointer">
                        <Camera className="w-3.5 h-3.5 text-[var(--inzan-gold)]" />
                        Photo
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="sr-only"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void handleUploadIncidentPhoto(inc, file);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {(inc.status === 'open' || inc.status === 'investigating') && (
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => void handleEscalateIncident(inc)}
                        >
                          <Flame className="w-3.5 h-3.5 text-rose-500" />
                          Spawn Q1 Task
                        </Button>
                      )}
                      {inc.status === 'open' && (
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => void handleUpdateIncidentStatus(inc, 'investigating')}
                        >
                          Investigate
                        </Button>
                      )}
                      {(inc.status === 'open' || inc.status === 'investigating') && (
                        <Button
                          size="xs"
                          onClick={() => void handleUpdateIncidentStatus(inc, 'resolved')}
                        >
                          Resolve
                        </Button>
                      )}
                      {inc.status === 'resolved' && (
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => void handleUpdateIncidentStatus(inc, 'closed')}
                        >
                          Close
                        </Button>
                      )}
                    </div>
                  </div>

                  {Boolean(inc.proofs?.length) && (
                    <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border)]">
                      {inc.proofs!.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setLightboxProof(p)}
                          className="w-16 h-16 rounded-lg overflow-hidden border border-[var(--border)] cursor-pointer"
                        >
                          <img src={p.dataUrl} alt={p.caption || 'Incident proof'} className="w-full h-full object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: OPEN CASES */}
      {activeTab === 'cases' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={caseTypeFilter}
                onChange={(e) => setCaseTypeFilter(e.target.value)}
                className="w-40"
              >
                <option value="all">All Case Types</option>
                <option value="complaint">Complaints</option>
                <option value="concern">Concerns</option>
                <option value="refund">Refunds</option>
              </Select>
              <Select
                value={caseStatusFilter}
                onChange={(e) => setCaseStatusFilter(e.target.value)}
                className="w-40"
              >
                <option value="all">All Statuses</option>
                <option value="open">Open</option>
                <option value="in_progress">In Progress</option>
                <option value="awaiting_approval">Awaiting Approval</option>
                <option value="resolved">Resolved</option>
              </Select>
            </div>
            <Button size="sm" onClick={() => setCaseModalOpen(true)}>
              <Plus className="w-4 h-4" /> New Member Case
            </Button>
          </div>

          {caseLoading ? (
            <div className="h-1.5 w-full rounded-full bg-[var(--secondary)] overflow-hidden">
              <div className="h-full w-1/2 bg-orange-400 animate-pulse" />
            </div>
          ) : cases.length === 0 ? (
            <Card className="p-10 text-center space-y-2">
              <MessageSquareWarning className="w-8 h-8 mx-auto text-[var(--muted-foreground)] opacity-60" />
              <p className="text-sm font-semibold">No cases matching filters</p>
            </Card>
          ) : (
            <div className="space-y-2.5">
              {cases.map((c) => (
                <Card key={c.id} className="p-4 space-y-3">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            'text-[10px] font-bold uppercase px-2 py-0.5 rounded-md',
                            c.caseType === 'refund'
                              ? 'bg-rose-500/15 text-rose-500'
                              : c.caseType === 'complaint'
                                ? 'bg-orange-500/15 text-orange-400'
                                : 'bg-blue-500/15 text-blue-400'
                          )}
                        >
                          {c.caseType}
                        </span>
                        <DepartmentBadge department={c.department} />
                        <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--secondary)]">
                          {c.status.replace('_', ' ')}
                        </span>
                        {c.amountEgp > 0 && (
                          <span className="text-[11px] font-bold text-rose-500">
                            {c.amountEgp.toLocaleString()} EGP
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-bold">{c.subject}</p>
                      {c.details && <p className="text-xs text-[var(--muted-foreground)]">{c.details}</p>}
                      <p className="text-[11px] text-[var(--muted-foreground)]">
                        Member: {c.memberName || 'N/A'} {c.memberPhone ? `· ${c.memberPhone}` : ''} ·
                        Owner: {c.ownerName || `${staff.length} team`}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <label className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-[var(--border)] hover:bg-[var(--secondary)] text-xs font-medium cursor-pointer">
                        <Camera className="w-3.5 h-3.5 text-[var(--inzan-gold)]" />
                        Photo
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="sr-only"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void handleUploadCasePhoto(c, file);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {c.status === 'open' && (
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => void handleUpdateCaseStatus(c, 'in_progress')}
                        >
                          Start
                        </Button>
                      )}
                      {c.status !== 'resolved' && c.status !== 'closed' && (
                        <Button size="xs" onClick={() => void handleUpdateCaseStatus(c, 'resolved')}>
                          Resolve
                        </Button>
                      )}
                    </div>
                  </div>

                  {Boolean(c.proofs?.length) && (
                    <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border)]">
                      {c.proofs!.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setLightboxProof(p)}
                          className="w-16 h-16 rounded-lg overflow-hidden border border-[var(--border)] cursor-pointer"
                        >
                          <img
                            src={p.dataUrl}
                            alt={p.caption || 'Case proof'}
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ))}
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Weekly Plan Modal */}
      <Modal
        open={wpModalOpen}
        onClose={() => setWpModalOpen(false)}
        title="Create Weekly Department Plan"
      >
        <form onSubmit={(e) => void handleCreatePlan(e)} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium">Department</span>
              <Select
                value={wpDept}
                onChange={(e) => setWpDept(e.target.value as InzanDepartment)}
              >
                {INZAN_DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Week Starting (Monday)</span>
              <Input
                type="date"
                value={weekStart}
                onChange={(e) => setWeekStart(e.target.value)}
                required
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-xs font-medium">Plan Title *</span>
            <Input
              placeholder="e.g., Q4 Renewal Follow-Up Blitz"
              value={wpTitle}
              onChange={(e) => setWpTitle(e.target.value)}
              required
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium">Focus Summary</span>
            <Input
              placeholder="Primary KPI focus this week"
              value={wpSummary}
              onChange={(e) => setWpSummary(e.target.value)}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium">Deliverables (one per line)</span>
            <Textarea
              rows={4}
              placeholder="Call all expiring 7-day members&#10;Close pending locker hardware tickets"
              value={wpGoalsText}
              onChange={(e) => setWpGoalsText(e.target.value)}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium">Linked Google Drive Plan URL (optional)</span>
            <Input
              placeholder="https://docs.google.com/..."
              value={wpDocUrl}
              onChange={(e) => setWpDocUrl(e.target.value)}
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setWpModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Create Plan</Button>
          </div>
        </form>
      </Modal>

      {/* Checklist Template Modal */}
      <Modal
        open={clModalOpen}
        onClose={() => setClModalOpen(false)}
        title="Add Operational Checklist Template"
      >
        <form onSubmit={(e) => void handleCreateTemplate(e)} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium">Department</span>
              <Select
                value={tplDept}
                onChange={(e) => setTplDept(e.target.value as InzanDepartment)}
              >
                {INZAN_DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Facility Zone</span>
              <Input value={tplZone} onChange={(e) => setTplZone(e.target.value)} required />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-xs font-medium">Checklist Title *</span>
            <Input
              placeholder="e.g., Cold Plunge Chlorine & Temp Check"
              value={tplTitle}
              onChange={(e) => setTplTitle(e.target.value)}
              required
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium">Verification Items (one per line) *</span>
            <Textarea
              rows={5}
              placeholder="Verify chiller temp at 6°C&#10;Sanitize deck perimeter&#10;Stock clean towels"
              value={tplItemsText}
              onChange={(e) => setTplItemsText(e.target.value)}
              required
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setClModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Create Checklist</Button>
          </div>
        </form>
      </Modal>

      {/* Log Incident Modal */}
      <Modal open={incModalOpen} onClose={() => setIncModalOpen(false)} title="Log Facility Incident">
        <form onSubmit={(e) => void handleCreateIncident(e)} className="space-y-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium">Incident Title *</span>
            <Input value={incTitle} onChange={(e) => setIncTitle(e.target.value)} required />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium">Category</span>
              <Select
                value={incCategory}
                onChange={(e) => setIncCategory(e.target.value as IncidentLog['category'])}
              >
                <option value="facility">Facility</option>
                <option value="equipment">Equipment</option>
                <option value="safety">Safety</option>
                <option value="member">Member</option>
                <option value="staff">Staff</option>
                <option value="hygiene">Hygiene</option>
                <option value="security">Security</option>
                <option value="other">Other</option>
              </Select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Severity</span>
              <Select
                value={incSeverity}
                onChange={(e) => setIncSeverity(e.target.value as IncidentSeverity)}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </Select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Zone</span>
              <Input value={incZone} onChange={(e) => setIncZone(e.target.value)} required />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-xs font-medium">Details & Immediate Action</span>
            <Textarea rows={3} value={incDesc} onChange={(e) => setIncDesc(e.target.value)} />
          </label>
          <label className="flex items-center gap-2 text-xs pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={incCreateQ1Task}
              onChange={(e) => setIncCreateQ1Task(e.target.checked)}
            />
            <span>Also spawn a Q1 Do-First Task assigned to Operations (2h SLA if urgent)</span>
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setIncModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Log Incident</Button>
          </div>
        </form>
      </Modal>

      {/* Open Case Modal with Live CRM Member Autocomplete + Refund Auto-Approval */}
      <Modal
        open={caseModalOpen}
        onClose={() => setCaseModalOpen(false)}
        title="Open Member Case (Complaint / Concern / Refund)"
      >
        <form onSubmit={(e) => void handleCreateCase(e)} className="space-y-3">
          <div className="space-y-1.5">
            <span className="text-xs font-medium block">Search CRM Member (Auto-fills Package & Loyalty Tier)</span>
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-3 text-[var(--muted-foreground)]" />
              <Input
                className="pl-9"
                placeholder="Type member name, phone, or ID..."
                value={caseMemberQuery}
                onChange={(e) => setCaseMemberQuery(e.target.value)}
              />
            </div>
            {caseMemberMatches.length > 0 && (
              <div className="max-h-32 overflow-y-auto rounded-lg border border-[var(--border)] divide-y divide-[var(--border)]">
                {caseMemberMatches.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSelectedCrmMember(m);
                      setCaseMemberName(m.name);
                      setCaseMemberId(m.memberId);
                      setCaseMemberPhone(m.phone);
                      setCaseMemberQuery(`${m.name} (${m.phone})`);
                      setCaseMemberMatches([]);
                    }}
                    className="w-full px-3 py-2 text-left text-xs hover:bg-[var(--secondary)] flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="truncate">
                      <strong>{m.name}</strong> · {m.phone} · {m.packageName}
                    </span>
                    <TierBadge tier={m.loyaltyTier} />
                  </button>
                ))}
              </div>
            )}
            {selectedCrmMember && (
              <div className="p-2.5 rounded-lg border border-[var(--inzan-gold)]/40 bg-[var(--inzan-gold)]/10 text-xs flex items-center justify-between gap-2">
                <span>
                  {selectedCrmMember.packageName} · Exp: {selectedCrmMember.expiryDate || '—'} ·{' '}
                  {selectedCrmMember.points} pts
                </span>
                <TierBadge tier={selectedCrmMember.loyaltyTier} />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium">Case Type</span>
              <Select
                value={caseType}
                onChange={(e) => setCaseType(e.target.value as OpenCaseType)}
              >
                <option value="complaint">Complaint</option>
                <option value="concern">Concern</option>
                <option value="refund">Refund Request</option>
              </Select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Priority</span>
              <Select
                value={casePriority}
                onChange={(e) => setCasePriority(e.target.value as OpenCase['priority'])}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </Select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Department</span>
              <Select
                value={caseDept}
                onChange={(e) => setCaseDept(e.target.value as InzanDepartment)}
              >
                {INZAN_DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium">Member Name</span>
              <Input
                value={caseMemberName}
                onChange={(e) => setCaseMemberName(e.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Member Phone</span>
              <Input
                value={caseMemberPhone}
                onChange={(e) => setCaseMemberPhone(e.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Refund / Value (EGP)</span>
              <Input
                type="number"
                value={caseAmountEgp}
                onChange={(e) => setCaseAmountEgp(e.target.value)}
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-xs font-medium">Case Subject *</span>
            <Input value={caseSubject} onChange={(e) => setCaseSubject(e.target.value)} required />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium">Details</span>
            <Textarea rows={3} value={caseDetails} onChange={(e) => setCaseDetails(e.target.value)} />
          </label>
          {caseType === 'refund' && (
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={caseAutoRouteApproval}
                onChange={(e) => setCaseAutoRouteApproval(e.target.checked)}
              />
              <span>Auto-route Refund Request to Finance Approval Queue</span>
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setCaseModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Open Case</Button>
          </div>
        </form>
      </Modal>

      <GoogleEmbedModal
        open={Boolean(previewSop)}
        onClose={() => setPreviewSop(null)}
        title={previewSop?.title ?? ''}
        url={previewSop?.url ?? null}
      />

      {/* Lightbox Modal for Photo Proofs */}
      <Modal
        open={Boolean(lightboxProof)}
        onClose={() => setLightboxProof(null)}
        title={lightboxProof?.caption || 'Photo Proof'}
        subtitle={
          lightboxProof
            ? `Uploaded by ${lightboxProof.uploadedByName || 'Staff'} · ${new Date(lightboxProof.createdAt).toLocaleString()}`
            : ''
        }
        maxWidth="max-w-3xl"
      >
        {lightboxProof && (
          <div className="space-y-3">
            <img
              src={lightboxProof.dataUrl}
              alt={lightboxProof.caption || 'Proof'}
              className="w-full max-h-[65vh] object-contain rounded-xl border border-[var(--border)] bg-black/40"
            />
            <div className="flex justify-end">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleDeleteProof(lightboxProof)}
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-500" /> Remove Photo Proof
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

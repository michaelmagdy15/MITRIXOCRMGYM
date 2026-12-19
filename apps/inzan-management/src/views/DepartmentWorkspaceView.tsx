import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  BookOpen,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Lock,
  Plus,
  Printer,
  Search,
  Table2,
  Trash2,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  evaluateFormCalculation,
  type WorkspaceFormField,
  type WorkspaceFormSchema,
} from '@shared/g8WorkspaceCatalog';
import { INZAN_DEPARTMENTS, type InzanDepartment } from '@shared/inzanOrg';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import {
  Button,
  Card,
  DepartmentBadge,
  Input,
  InzanSignatureDashes,
  Modal,
  SectionEyebrow,
  Select,
  Textarea,
  cn,
} from '../components/ui';

type WorkspaceSubTab = 'tables' | 'forms' | 'docs';

interface DeptSummary {
  department: InzanDepartment;
  restricted: boolean;
  datasetsCount: number;
  docsCount: number;
  formsCount: number;
  submissionsCount: number;
}

export function DepartmentWorkspaceView({
  initialDepartment,
}: {
  initialDepartment?: InzanDepartment;
} = {}) {
  const { user } = useAuth();
  const [overview, setOverview] = useState<DeptSummary[]>([]);
  const [selectedDept, setSelectedDept] = useState<InzanDepartment>(
    initialDepartment || user?.department || 'Experience'
  );
  const [subTab, setSubTab] = useState<WorkspaceSubTab>('tables');
  const [loadingDept, setLoadingDept] = useState(true);

  const [deptDatasets, setDeptDatasets] = useState<
    Array<{
      datasetKey: string;
      department: string;
      title: string;
      sourceFile: string;
      category: string;
      columns: string[];
      summary: Record<string, unknown>;
    }>
  >([]);
  const [deptDocs, setDeptDocs] = useState<
    Array<{
      docKey: string;
      department: string;
      pillar: string;
      title: string;
      sourceFile: string;
      summary: string;
    }>
  >([]);
  const [deptForms, setDeptForms] = useState<WorkspaceFormSchema[]>([]);
  const [submissions, setSubmissions] = useState<any[]>([]);

  // Active dataset table viewer
  const [activeDatasetKey, setActiveDatasetKey] = useState<string>('');
  const [activeDataset, setActiveDataset] = useState<{
    datasetKey: string;
    title: string;
    sourceFile: string;
    columns: string[];
    rows: Array<Record<string, string>>;
  } | null>(null);
  const [tableSearch, setTableSearch] = useState('');
  const [addRowOpen, setAddRowOpen] = useState(false);
  const [newRowDraft, setNewRowDraft] = useState<Record<string, string>>({});
  const [savingRow, setSavingRow] = useState(false);

  // Active native doc reader modal
  const [docPillarFilter, setDocPillarFilter] = useState<string>('all');
  const [docSearch, setDocSearch] = useState('');
  const [openDoc, setOpenDoc] = useState<{
    docKey: string;
    department: InzanDepartment;
    pillar: string;
    title: string;
    sourceFile: string;
    summary: string;
    sections: Array<{
      title: string;
      summary?: string;
      bullets?: string[];
      table?: { headers: string[]; rows: string[][] };
    }>;
  } | null>(null);
  const [docModalSearch, setDocModalSearch] = useState('');

  // Active native form modal
  const [activeForm, setActiveForm] = useState<WorkspaceFormSchema | null>(null);
  const [formPayload, setFormPayload] = useState<Record<string, unknown>>({});
  const [submittingForm, setSubmittingForm] = useState(false);

  // Global cross-department search
  const [globalQuery, setGlobalQuery] = useState('');
  const [globalHits, setGlobalHits] = useState<{
    docs: Array<{ docKey: string; department: string; pillar: string; title: string; sourceFile: string; summary: string }>;
    datasets: Array<{ datasetKey: string; department: string; title: string; sourceFile: string; category: string }>;
  } | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const res = await api.getWorkspaceOverview();
      setOverview(res.departments);
    } catch {
      // silent
    }
  }, []);

  const loadDepartment = useCallback(
    async (dept: InzanDepartment) => {
      setLoadingDept(true);
      try {
        const res = await api.getWorkspaceDepartment(dept);
        setDeptDatasets(res.datasets);
        setDeptDocs(res.docs);
        setDeptForms(res.forms);
        setSubmissions(res.submissions);
        if (res.datasets[0]) {
          setActiveDatasetKey(res.datasets[0].datasetKey);
        } else {
          setActiveDatasetKey('');
          setActiveDataset(null);
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `Cannot load ${dept} workspace`);
      } finally {
        setLoadingDept(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    void loadDepartment(selectedDept);
  }, [selectedDept, loadDepartment]);

  useEffect(() => {
    if (!activeDatasetKey) return;
    let cancelled = false;
    api
      .getWorkspaceDataset(activeDatasetKey)
      .then((res) => {
        if (!cancelled) {
          setActiveDataset(res.dataset);
          setTableSearch('');
        }
      })
      .catch(() => {
        if (!cancelled) setActiveDataset(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeDatasetKey]);

  useEffect(() => {
    const q = globalQuery.trim();
    if (q.length < 2) {
      setGlobalHits(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void api
        .searchWorkspace(q)
        .then((res) => setGlobalHits(res))
        .catch(() => setGlobalHits(null));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [globalQuery]);

  const handleOpenDoc = async (docKey: string) => {
    try {
      const res = await api.getWorkspaceDoc(docKey);
      setOpenDoc(res.doc);
      setDocModalSearch('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed loading document');
    }
  };

  const handleOpenFormModal = (schema: WorkspaceFormSchema) => {
    const init: Record<string, unknown> = {};
    const today = new Date().toISOString().slice(0, 10);
    for (const f of schema.fields) {
      if (f.defaultValue !== undefined) init[f.key] = f.defaultValue;
      else if (f.type === 'date') init[f.key] = today;
      else if (f.type === 'number') init[f.key] = 0;
      else if (f.type === 'checkbox') init[f.key] = false;
      else if (f.type === 'select' && f.options?.[0]) init[f.key] = f.options[0];
      else init[f.key] = '';
    }
    setFormPayload(init);
    setActiveForm(schema);
  };

  const liveCalc = useMemo(() => {
    if (!activeForm) return null;
    return evaluateFormCalculation(activeForm.formKey, formPayload);
  }, [activeForm, formPayload]);

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeForm) return;
    setSubmittingForm(true);
    try {
      const res = await api.submitWorkspaceForm({
        formKey: activeForm.formKey,
        department: selectedDept,
        payload: formPayload,
      });
      setSubmissions((prev) => [res.submission, ...prev]);
      toast.success(`${activeForm.title} saved!`);
      setActiveForm(null);
      void loadOverview();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Form submission failed');
    } finally {
      setSubmittingForm(false);
    }
  };

  const handleAddRowSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDataset) return;
    setSavingRow(true);
    try {
      await api.updateWorkspaceDataset(activeDataset.datasetKey, { addRow: newRowDraft });
      setActiveDataset((prev) =>
        prev ? { ...prev, rows: [newRowDraft, ...prev.rows] } : prev
      );
      setAddRowOpen(false);
      setNewRowDraft({});
      toast.success('Row added to native D1 table!');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add row');
    } finally {
      setSavingRow(false);
    }
  };

  const handleExportCsv = () => {
    if (!activeDataset) return;
    const cols = activeDataset.columns;
    const escape = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      cols.map(escape).join(','),
      ...activeDataset.rows.map((r) => cols.map((c) => escape(r[c] || '')).join(',')),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeDataset.datasetKey}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredTableRows = useMemo(() => {
    if (!activeDataset) return [];
    const q = tableSearch.trim().toLowerCase();
    const list = !q
      ? activeDataset.rows
      : activeDataset.rows.filter((r) =>
          Object.values(r).some((v) => String(v || '').toLowerCase().includes(q))
        );
    return list.slice(0, 100);
  }, [activeDataset, tableSearch]);

  const filteredDocs = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    return deptDocs.filter((d) => {
      if (docPillarFilter !== 'all' && d.pillar !== docPillarFilter) return false;
      if (q) {
        return `${d.title} ${d.sourceFile} ${d.summary}`.toLowerCase().includes(q);
      }
      return true;
    });
  }, [deptDocs, docPillarFilter, docSearch]);

  const chartData = useMemo(() => {
    if (!activeDataset || activeDataset.columns.length < 2) return [];
    const labelCol = activeDataset.columns[0]!;
    const numericCols = activeDataset.columns.slice(1).filter((col) =>
      activeDataset.rows.slice(0, 8).some((r) => {
        const cleaned = String(r[col] || '').replace(/[,\sEGP+]/gi, '');
        return cleaned !== '' && !isNaN(Number(cleaned)) && Number(cleaned) > 0;
      })
    );
    if (numericCols.length === 0) return [];
    const valCol = numericCols[0]!;
    return activeDataset.rows.slice(0, 12).map((r) => ({
      name: String(r[labelCol] || '').slice(0, 16),
      value: Number(String(r[valCol] || '').replace(/[,\sEGP+]/gi, '')) || 0,
      metricLabel: valCol,
    }));
  }, [activeDataset]);

  const docPillars = useMemo(() => {
    const set = new Set(deptDocs.map((d) => d.pillar));
    return ['all', ...Array.from(set)];
  }, [deptDocs]);

  const activeOverview = overview.find((o) => o.department === selectedDept);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <SectionEyebrow accent="gold">G8 Native Workspace</SectionEyebrow>
          <div className="flex items-center gap-2.5 mt-1">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
              8-Department Native Modules
            </h1>
            <InzanSignatureDashes />
          </div>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
            Every PDF, Excel workbook, Word manual, form, scorecard, and meeting minutes from all 8 INZAN departments — recreated natively inside D1 with zero embeds.
          </p>
        </div>

        <div className="relative w-full lg:w-80">
          <Search className="w-4 h-4 text-[var(--muted-foreground)] absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            value={globalQuery}
            onChange={(e) => setGlobalQuery(e.target.value)}
            placeholder="Search any manual, form, sheet across 8 depts..."
            className="pl-9"
          />
        </div>
      </div>

      {/* Global Search Hits */}
      {globalHits && (
        <Card className="p-4 border-[var(--inzan-gold)]/40 bg-[var(--secondary)]/40 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider">
              Cross-Department Results ({globalHits.docs.length} docs · {globalHits.datasets.length} sheets)
            </span>
            <Button size="xs" variant="ghost" onClick={() => setGlobalQuery('')}>
              Clear Search
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {globalHits.datasets.slice(0, 6).map((ds) => (
              <button
                key={ds.datasetKey}
                type="button"
                onClick={() => {
                  setSelectedDept(ds.department as InzanDepartment);
                  setSubTab('tables');
                  setActiveDatasetKey(ds.datasetKey);
                  setGlobalQuery('');
                }}
                className="p-2.5 rounded-lg border border-[var(--border)] bg-[var(--card)] hover:border-[var(--inzan-gold)] text-left flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate">{ds.title}</p>
                  <p className="text-[11px] text-[var(--muted-foreground)] truncate">{ds.sourceFile}</p>
                </div>
                <DepartmentBadge department={ds.department as InzanDepartment} />
              </button>
            ))}
            {globalHits.docs.slice(0, 6).map((dc) => (
              <button
                key={dc.docKey}
                type="button"
                onClick={() => {
                  void handleOpenDoc(dc.docKey);
                  setGlobalQuery('');
                }}
                className="p-2.5 rounded-lg border border-[var(--border)] bg-[var(--card)] hover:border-[var(--inzan-gold)] text-left flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate">{dc.title}</p>
                  <p className="text-[11px] text-[var(--muted-foreground)] truncate">{dc.summary}</p>
                </div>
                <DepartmentBadge department={dc.department as InzanDepartment} />
              </button>
            ))}
          </div>
        </Card>
      )}

      {/* 8 Department Selector Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        {INZAN_DEPARTMENTS.map((dept) => {
          const stats = overview.find((o) => o.department === dept);
          const active = selectedDept === dept;
          const restricted = stats?.restricted;
          return (
            <button
              key={dept}
              type="button"
              disabled={restricted}
              onClick={() => setSelectedDept(dept)}
              className={cn(
                'p-3 rounded-xl border text-left transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed',
                active
                  ? 'border-[var(--inzan-gold)] bg-[var(--inzan-gold)]/10 shadow-sm'
                  : 'border-[var(--border)] bg-[var(--card)] hover:bg-[var(--secondary)]'
              )}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-bold truncate">{dept}</span>
                {restricted ? (
                  <Lock className="w-3.5 h-3.5 text-[var(--muted-foreground)] shrink-0" />
                ) : (
                  <Building2 className="w-3.5 h-3.5 text-[var(--inzan-gold)] shrink-0" />
                )}
              </div>
              <p className="text-[10px] text-[var(--muted-foreground)] mt-1 tabular-nums">
                {stats
                  ? `${stats.datasetsCount} sheets · ${stats.docsCount} docs`
                  : 'Loading...'}
              </p>
            </button>
          );
        })}
      </div>

      {/* Sub-navigation inside selected department */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
        <div className="flex items-center gap-1.5 bg-[var(--secondary)] p-1 rounded-xl">
          {(
            [
              { id: 'tables', label: `Dashboards & Live Tables (${deptDatasets.length})`, icon: Table2 },
              { id: 'forms', label: `Interactive Forms (${deptForms.length}) · ${submissions.length} logged`, icon: ClipboardCheck },
              { id: 'docs', label: `Manuals & Minutes (${deptDocs.length})`, icon: BookOpen },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={cn(
                  'px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer',
                  subTab === t.id
                    ? 'bg-[var(--card)] text-[var(--foreground)] shadow-xs'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                )}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {activeOverview && (
          <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
            <DepartmentBadge department={selectedDept} />
            <span>{activeOverview.submissionsCount} native form entries stored</span>
          </div>
        )}
      </div>

      {loadingDept ? (
        <Card className="p-8 text-center text-xs text-[var(--muted-foreground)]">
          Loading native {selectedDept} modules...
        </Card>
      ) : (
        <>
          {/* TAB 1: DASHBOARDS & LIVE EXCEL TABLES */}
          {subTab === 'tables' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <Card className="lg:col-span-4 p-3 space-y-2 max-h-[680px] overflow-y-auto">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted-foreground)] px-1">
                  {selectedDept} Workbooks &amp; Tables ({deptDatasets.length})
                </p>
                {deptDatasets.length === 0 ? (
                  <p className="text-xs text-[var(--muted-foreground)] py-8 text-center">
                    No spreadsheets in {selectedDept} — check Interactive Forms or Manuals &amp; Minutes tabs!
                  </p>
                ) : (
                  deptDatasets.map((ds) => (
                    <button
                      key={ds.datasetKey}
                      type="button"
                      onClick={() => setActiveDatasetKey(ds.datasetKey)}
                      className={cn(
                        'w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer',
                        activeDatasetKey === ds.datasetKey
                          ? 'border-[var(--inzan-gold)] bg-[var(--inzan-gold)]/10'
                          : 'border-[var(--border)] hover:bg-[var(--secondary)]'
                      )}
                    >
                      <div className="flex items-start gap-2">
                        <FileSpreadsheet className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold leading-snug">{ds.title}</p>
                          <p className="text-[10px] text-[var(--muted-foreground)] truncate mt-0.5">
                            {ds.columns.length} cols · {(ds.summary?.rowCount as number) || ''} rows · {ds.sourceFile}
                          </p>
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </Card>

              <div className="lg:col-span-8 space-y-4">
                {activeDataset ? (
                  <>
                    {chartData.length > 1 && (
                      <Card className="p-4">
                        <p className="text-xs font-bold mb-2">
                          Visual Breakdown: {activeDataset.title} ({chartData[0]?.metricLabel})
                        </p>
                        <div className="h-48 w-full">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={chartData}>
                              <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                              <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                              <YAxis tick={{ fontSize: 10 }} />
                              <Tooltip />
                              <Bar dataKey="value" fill="#d4a95b" radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </Card>
                    )}

                    <Card className="p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-sm font-bold truncate">{activeDataset.title}</h3>
                          <p className="text-[11px] text-[var(--muted-foreground)] truncate">
                            Source: {activeDataset.sourceFile} · Showing {filteredTableRows.length} of {activeDataset.rows.length} rows
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => {
                              setNewRowDraft({});
                              setAddRowOpen(true);
                            }}
                          >
                            <Plus className="w-3.5 h-3.5" /> Add Row
                          </Button>
                          <Button size="xs" variant="secondary" onClick={handleExportCsv}>
                            <Download className="w-3.5 h-3.5" /> CSV
                          </Button>
                        </div>
                      </div>

                      <Input
                        value={tableSearch}
                        onChange={(e) => setTableSearch(e.target.value)}
                        placeholder="Filter rows inside this table..."
                      />

                      <div className="overflow-x-auto max-h-[460px] border border-[var(--border)] rounded-lg">
                        <table className="w-full text-xs border-collapse">
                          <thead className="bg-[var(--secondary)] sticky top-0 z-10">
                            <tr>
                              {activeDataset.columns.map((col) => (
                                <th
                                  key={col}
                                  className="text-left font-semibold px-3 py-2 border-b border-[var(--border)] whitespace-nowrap"
                                >
                                  {col}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border)]">
                            {filteredTableRows.map((row, idx) => (
                              <tr key={idx} className="hover:bg-[var(--secondary)]/50">
                                {activeDataset.columns.map((col) => (
                                  <td key={col} className="px-3 py-2 align-top max-w-[260px] break-words">
                                    {row[col] || '-'}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </Card>
                  </>
                ) : (
                  <Card className="p-8 text-center text-xs text-[var(--muted-foreground)]">
                    Select any workbook table on the left to view &amp; edit its native live data.
                  </Card>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: INTERACTIVE NATIVE FORMS & SUBMISSIONS */}
          {subTab === 'forms' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {deptForms.map((schema) => {
                  const countForForm = submissions.filter((s) => s.formKey === schema.formKey).length;
                  return (
                    <Card key={schema.formKey} className="p-4 flex flex-col justify-between gap-3">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[var(--inzan-gold)]/15 text-[var(--inzan-gold)]">
                            {schema.category}
                          </span>
                          <span className="text-[11px] text-[var(--muted-foreground)] tabular-nums">
                            {countForForm} entries
                          </span>
                        </div>
                        <h3 className="text-sm font-bold leading-snug">{schema.title}</h3>
                        <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
                          {schema.description}
                        </p>
                      </div>
                      <Button size="sm" onClick={() => handleOpenFormModal(schema)} className="w-full">
                        <Plus className="w-3.5 h-3.5" /> Open Interactive Form
                      </Button>
                    </Card>
                  );
                })}
              </div>

              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-bold">
                  Submitted {selectedDept} Form Records ({submissions.length})
                </h3>
                {submissions.length === 0 ? (
                  <p className="text-xs text-[var(--muted-foreground)] py-6 text-center">
                    No form submissions yet in {selectedDept}. Click any interactive form above to log one natively in D1.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border)]">
                    {submissions.map((sub) => (
                      <div key={sub.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold">{sub.formTitle}</span>
                            <span className="text-xs font-semibold text-[var(--inzan-gold)]">
                              · {sub.subjectName}
                            </span>
                            {sub.score !== null && sub.score !== undefined && (
                              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                                Score: {sub.score}/100
                              </span>
                            )}
                            {Number(sub.amountEgp) > 0 && (
                              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-500">
                                {Number(sub.amountEgp).toLocaleString()} EGP
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[var(--muted-foreground)]">
                            {sub.recordDate} · {sub.status} · Submitted by {sub.submittedByName}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => window.print()}
                            title="Print formal copy"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={async () => {
                              try {
                                await api.deleteWorkspaceFormSubmission(sub.id);
                                setSubmissions((prev) => prev.filter((x) => x.id !== sub.id));
                                toast.success('Submission removed');
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : 'Delete failed');
                              }
                            }}
                          >
                            <Trash2 className="w-3.5 h-3.5 text-red-500" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* TAB 3: NATIVE MANUALS, SOPS, REPORTS & MEETING MINUTES */}
          {subTab === 'docs' && (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {docPillars.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setDocPillarFilter(p)}
                      className={cn(
                        'px-2.5 py-1 rounded-lg text-xs font-semibold border cursor-pointer',
                        docPillarFilter === p
                          ? 'bg-[var(--primary)] text-[var(--primary-foreground)] border-transparent'
                          : 'bg-[var(--card)] text-[var(--muted-foreground)] border-[var(--border)]'
                      )}
                    >
                      {p === 'all' ? `All (${deptDocs.length})` : p}
                    </button>
                  ))}
                </div>
                <Input
                  value={docSearch}
                  onChange={(e) => setDocSearch(e.target.value)}
                  placeholder={`Search ${selectedDept} manuals & minutes...`}
                  className="sm:w-72"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredDocs.map((dc) => (
                  <Card key={dc.docKey} className="p-4 flex flex-col justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--inzan-gold)]">
                          {dc.pillar}
                        </span>
                        <FileText className="w-3.5 h-3.5 text-[var(--muted-foreground)]" />
                      </div>
                      <h3 className="text-sm font-bold leading-snug">{dc.title}</h3>
                      <p className="text-xs text-[var(--muted-foreground)] line-clamp-3">
                        {dc.summary}
                      </p>
                      <p className="text-[10px] text-[var(--muted-foreground)] truncate">
                        {dc.sourceFile}
                      </p>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => handleOpenDoc(dc.docKey)}>
                      <BookOpen className="w-3.5 h-3.5" /> Read Natively
                    </Button>
                  </Card>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* NATIVE FORM MODAL */}
      <Modal
        open={Boolean(activeForm)}
        onClose={() => setActiveForm(null)}
        title={activeForm?.title || ''}
        subtitle={activeForm?.sourceFile}
        maxWidth="max-w-3xl"
      >
        {activeForm && (
          <form onSubmit={handleSubmitForm} className="space-y-4">
            {liveCalc && (
              <div className="p-3 rounded-xl border border-[var(--inzan-gold)]/40 bg-[var(--inzan-gold)]/10 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold">
                  <CheckCircle2 className="w-4 h-4 text-[var(--inzan-gold)]" />
                  <span>Live Auto-Calculation: {liveCalc.gradeLabel}</span>
                </div>
                {liveCalc.score !== null && (
                  <span className="text-sm font-black text-[var(--inzan-gold)]">
                    {liveCalc.score} / 100
                  </span>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {activeForm.fields.map((field: WorkspaceFormField) => {
                const val = formPayload[field.key];
                const setVal = (v: unknown) =>
                  setFormPayload((prev) => ({ ...prev, [field.key]: v }));

                if (field.type === 'checkbox') {
                  return (
                    <label
                      key={field.key}
                      className="sm:col-span-2 flex items-center gap-2.5 p-2.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/40 cursor-pointer text-xs font-semibold"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(val)}
                        onChange={(e) => setVal(e.target.checked)}
                        className="h-4 w-4 accent-[var(--inzan-gold)]"
                      />
                      <span>{field.label}</span>
                    </label>
                  );
                }

                if (field.type === 'textarea') {
                  return (
                    <div key={field.key} className="sm:col-span-2 space-y-1">
                      <label className="text-xs font-semibold">{field.label}</label>
                      <Textarea
                        rows={3}
                        required={field.required}
                        placeholder={field.placeholder}
                        value={String(val ?? '')}
                        onChange={(e) => setVal(e.target.value)}
                      />
                    </div>
                  );
                }

                if (field.type === 'select') {
                  return (
                    <div key={field.key} className="space-y-1">
                      <label className="text-xs font-semibold">{field.label}</label>
                      <Select
                        value={String(val ?? '')}
                        onChange={(e) => setVal(e.target.value)}
                        required={field.required}
                      >
                        {(field.options || []).map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </Select>
                    </div>
                  );
                }

                if (field.type === 'rating_5' || field.type === 'rating_10') {
                  const max = field.type === 'rating_5' ? 5 : 10;
                  return (
                    <div key={field.key} className="space-y-1">
                      <label className="text-xs font-semibold">{field.label}</label>
                      <Input
                        type="number"
                        min={0}
                        max={max}
                        value={Number(val ?? 0)}
                        onChange={(e) =>
                          setVal(Math.min(max, Math.max(0, Number(e.target.value) || 0)))
                        }
                      />
                    </div>
                  );
                }

                return (
                  <div key={field.key} className="space-y-1">
                    <label className="text-xs font-semibold">{field.label}</label>
                    <Input
                      type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
                      required={field.required}
                      placeholder={field.placeholder}
                      value={String(val ?? '')}
                      onChange={(e) =>
                        setVal(field.type === 'number' ? Number(e.target.value) : e.target.value)
                      }
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[var(--border)]">
              {activeForm.printable && (
                <Button type="button" variant="outline" onClick={() => window.print()}>
                  <Printer className="w-3.5 h-3.5" /> Print Formal Copy
                </Button>
              )}
              <Button type="button" variant="ghost" onClick={() => setActiveForm(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submittingForm}>
                {submittingForm ? 'Saving...' : 'Save Submission to D1'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* ADD ROW TO DATASET MODAL */}
      <Modal
        open={addRowOpen}
        onClose={() => setAddRowOpen(false)}
        title={`Add Row · ${activeDataset?.title || ''}`}
        maxWidth="max-w-xl"
      >
        {activeDataset && (
          <form onSubmit={handleAddRowSave} className="space-y-3">
            {activeDataset.columns.map((col) => (
              <div key={col} className="space-y-1">
                <label className="text-xs font-semibold">{col}</label>
                <Input
                  value={newRowDraft[col] || ''}
                  onChange={(e) =>
                    setNewRowDraft((prev) => ({ ...prev, [col]: e.target.value }))
                  }
                />
              </div>
            ))}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" onClick={() => setAddRowOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingRow}>
                {savingRow ? 'Saving...' : 'Add Row'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* NATIVE DOCUMENT READER MODAL (ZERO EMBEDS) */}
      <Modal
        open={Boolean(openDoc)}
        onClose={() => setOpenDoc(null)}
        title={openDoc?.title || ''}
        subtitle={openDoc?.sourceFile}
        maxWidth="max-w-4xl"
      >
        {openDoc && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Input
                value={docModalSearch}
                onChange={(e) => setDocModalSearch(e.target.value)}
                placeholder="Search inside this manual / report / minutes..."
                className="sm:w-72"
              />
              <div className="flex items-center gap-1.5">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={async () => {
                    const text = openDoc.sections
                      .map((s) => `${s.title}\n${(s.bullets || []).join('\n')}`)
                      .join('\n\n');
                    await navigator.clipboard.writeText(text).catch(() => {});
                    toast.success('Copied full text natively');
                  }}
                >
                  <Copy className="w-3.5 h-3.5" /> Copy Text
                </Button>
                <Button size="xs" variant="outline" onClick={() => window.print()}>
                  <Printer className="w-3.5 h-3.5" /> Print
                </Button>
              </div>
            </div>

            <div className="space-y-3 max-h-[65dvh] overflow-y-auto pr-1">
              {openDoc.sections
                .filter((sec) => {
                  const q = docModalSearch.trim().toLowerCase();
                  if (!q) return true;
                  const hay = `${sec.title} ${sec.summary || ''} ${(sec.bullets || []).join(' ')}`.toLowerCase();
                  return hay.includes(q);
                })
                .map((sec, idx) => (
                  <Card key={idx} className="p-4 space-y-2">
                    <h4 className="text-sm font-bold text-[var(--inzan-gold)]">{sec.title}</h4>
                    {sec.summary && (
                      <p className="text-xs text-[var(--muted-foreground)]">{sec.summary}</p>
                    )}
                    {sec.bullets && sec.bullets.length > 0 && (
                      <ul className="space-y-1 text-xs leading-relaxed list-disc pl-5">
                        {sec.bullets.map((b, bi) => (
                          <li key={bi}>{b}</li>
                        ))}
                      </ul>
                    )}
                    {sec.table && (
                      <div className="overflow-x-auto border border-[var(--border)] rounded-lg mt-2">
                        <table className="w-full text-xs border-collapse">
                          <thead className="bg-[var(--secondary)]">
                            <tr>
                              {sec.table.headers.map((h, hi) => (
                                <th key={hi} className="text-left px-2.5 py-1.5 border-b border-[var(--border)]">
                                  {h}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border)]">
                            {sec.table.rows.map((r, ri) => (
                              <tr key={ri}>
                                {r.map((cell, ci) => (
                                  <td key={ci} className="px-2.5 py-1.5">
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Card>
                ))}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

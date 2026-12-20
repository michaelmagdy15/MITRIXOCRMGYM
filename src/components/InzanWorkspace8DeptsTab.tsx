import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  BookOpen,
  Building2,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  FileText,
  Lock,
  Plus,
  Search,
  Table2,
  Trash2,
} from 'lucide-react';
import { INZAN_DEPARTMENTS, type InzanDepartment } from '../../apps/inzan-management/shared/inzanOrg';
import {
  evaluateFormCalculation,
  type WorkspaceFormSchema,
} from '../../apps/inzan-management/shared/g8WorkspaceCatalog';

type WorkspaceSubTab = 'tables' | 'forms' | 'docs';

interface DeptSummary {
  department: InzanDepartment;
  restricted: boolean;
  datasetsCount: number;
  docsCount: number;
  formsCount: number;
  submissionsCount: number;
}

interface WorkspaceDatasetMeta {
  datasetKey: string;
  department: string;
  title: string;
  sourceFile: string;
  category: string;
  columns: string[];
  summary: Record<string, unknown>;
}

interface WorkspaceDocMeta {
  docKey: string;
  department: string;
  pillar: string;
  title: string;
  sourceFile: string;
  summary: string;
}

interface NativeDocDetail extends WorkspaceDocMeta {
  sections: Array<{
    title: string;
    summary?: string;
    bullets?: string[];
    table?: { headers: string[]; rows: string[][] };
  }>;
}

export default function InzanWorkspace8DeptsTab({
  opsFetch,
  showToast,
  defaultDepartment,
}: {
  opsFetch: <T>(path: string, init?: RequestInit) => Promise<T>;
  showToast: (msg: string) => void;
  defaultDepartment?: string;
}) {
  const initialDept: InzanDepartment = INZAN_DEPARTMENTS.includes(defaultDepartment as InzanDepartment)
    ? (defaultDepartment as InzanDepartment)
    : 'Experience';

  const [overview, setOverview] = useState<DeptSummary[]>([]);
  const [selectedDept, setSelectedDept] = useState<InzanDepartment>(initialDept);
  const [subTab, setSubTab] = useState<WorkspaceSubTab>('tables');
  const [loadingDept, setLoadingDept] = useState(true);

  const [deptDatasets, setDeptDatasets] = useState<WorkspaceDatasetMeta[]>([]);
  const [deptDocs, setDeptDocs] = useState<WorkspaceDocMeta[]>([]);
  const [deptForms, setDeptForms] = useState<WorkspaceFormSchema[]>([]);
  const [submissions, setSubmissions] = useState<any[]>([]);

  const [activeDatasetKey, setActiveDatasetKey] = useState('');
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

  const [docPillarFilter, setDocPillarFilter] = useState('all');
  const [docSearch, setDocSearch] = useState('');
  const [openDoc, setOpenDoc] = useState<NativeDocDetail | null>(null);
  const [docModalSearch, setDocModalSearch] = useState('');

  const [activeForm, setActiveForm] = useState<WorkspaceFormSchema | null>(null);
  const [formPayload, setFormPayload] = useState<Record<string, unknown>>({});
  const [submittingForm, setSubmittingForm] = useState(false);

  const [globalQuery, setGlobalQuery] = useState('');
  const [globalHits, setGlobalHits] = useState<{
    docs: WorkspaceDocMeta[];
    datasets: WorkspaceDatasetMeta[];
  } | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const res = await opsFetch<{ departments: DeptSummary[] }>('/api/workspace/overview');
      setOverview(res.departments || []);
    } catch {
      // silent
    }
  }, [opsFetch]);

  const loadDepartment = useCallback(
    async (dept: InzanDepartment) => {
      setLoadingDept(true);
      try {
        const res = await opsFetch<{
          department: InzanDepartment;
          datasets: WorkspaceDatasetMeta[];
          docs: WorkspaceDocMeta[];
          forms: WorkspaceFormSchema[];
          submissions: any[];
        }>(`/api/workspace/department/${encodeURIComponent(dept)}`);
        setDeptDatasets(res.datasets || []);
        setDeptDocs(res.docs || []);
        setDeptForms(res.forms || []);
        setSubmissions(res.submissions || []);
        if (res.datasets?.[0]) {
          setActiveDatasetKey(res.datasets[0].datasetKey);
        } else {
          setActiveDatasetKey('');
          setActiveDataset(null);
        }
      } catch (err: any) {
        showToast(err?.message || `Cannot open ${dept} workspace`);
      } finally {
        setLoadingDept(false);
      }
    },
    [opsFetch, showToast]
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
    opsFetch<{
      dataset: {
        datasetKey: string;
        title: string;
        sourceFile: string;
        columns: string[];
        rows: Array<Record<string, string>>;
      };
    }>(`/api/workspace/datasets/${encodeURIComponent(activeDatasetKey)}`)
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
  }, [activeDatasetKey, opsFetch]);

  const filteredRows = useMemo(() => {
    if (!activeDataset) return [];
    const q = tableSearch.trim().toLowerCase();
    if (!q) return activeDataset.rows;
    return activeDataset.rows.filter((r) =>
      Object.values(r).some((val) => String(val ?? '').toLowerCase().includes(q))
    );
  }, [activeDataset, tableSearch]);

  const filteredDocs = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    return deptDocs.filter((d) => {
      if (docPillarFilter !== 'all' && d.pillar !== docPillarFilter) return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.summary.toLowerCase().includes(q) ||
        d.sourceFile.toLowerCase().includes(q)
      );
    });
  }, [deptDocs, docPillarFilter, docSearch]);

  const uniquePillars = useMemo(
    () => Array.from(new Set(deptDocs.map((d) => d.pillar))).sort(),
    [deptDocs]
  );

  const formLiveCalc = useMemo(() => {
    if (!activeForm) return { score: null, amountEgp: null, gradeLabel: null };
    return evaluateFormCalculation(activeForm.formKey, formPayload);
  }, [activeForm, formPayload]);

  const handleOpenDoc = async (docKey: string) => {
    try {
      const res = await opsFetch<{ doc: NativeDocDetail }>(
        `/api/workspace/docs/${encodeURIComponent(docKey)}`
      );
      setOpenDoc(res.doc);
      setDocModalSearch('');
    } catch (err: any) {
      showToast(err?.message || 'Could not load document');
    }
  };

  const handleGlobalSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (globalQuery.trim().length < 2) {
      setGlobalHits(null);
      return;
    }
    try {
      const res = await opsFetch<{ docs: WorkspaceDocMeta[]; datasets: WorkspaceDatasetMeta[] }>(
        `/api/workspace/search?q=${encodeURIComponent(globalQuery.trim())}`
      );
      setGlobalHits(res);
    } catch (err: any) {
      showToast(err?.message || 'Workspace search failed');
    }
  };

  const handleAddDatasetRow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDataset) return;
    setSavingRow(true);
    try {
      await opsFetch(`/api/workspace/datasets/${encodeURIComponent(activeDataset.datasetKey)}`, {
        method: 'PUT',
        body: JSON.stringify({ addRow: newRowDraft }),
      });
      setActiveDataset({
        ...activeDataset,
        rows: [newRowDraft, ...activeDataset.rows],
      });
      setNewRowDraft({});
      setAddRowOpen(false);
      showToast('Added row to live INZAN dataset');
    } catch (err: any) {
      showToast(err?.message || 'Could not save row');
    } finally {
      setSavingRow(false);
    }
  };

  const handleExportDatasetCsv = () => {
    if (!activeDataset) return;
    const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [
      activeDataset.columns.map(esc).join(','),
      ...filteredRows.map((r) => activeDataset.columns.map((c) => esc(r[c] ?? '')).join(',')),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeDataset.datasetKey}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleOpenForm = (form: WorkspaceFormSchema) => {
    const defaults: Record<string, unknown> = {
      recordDate: new Date().toISOString().slice(0, 10),
    };
    for (const f of form.fields) {
      if (f.type === 'number') defaults[f.key] = 0;
      else if (f.type === 'select' && f.options?.[0]) defaults[f.key] = f.options[0];
      else if (f.type === 'checkbox') defaults[f.key] = false;
      else defaults[f.key] = '';
    }
    setFormPayload(defaults);
    setActiveForm(form);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeForm) return;
    setSubmittingForm(true);
    try {
      await opsFetch('/api/workspace/forms', {
        method: 'POST',
        body: JSON.stringify({
          formKey: activeForm.formKey,
          department: selectedDept,
          recordDate: String(formPayload.recordDate || new Date().toISOString().slice(0, 10)),
          subjectName: String(
            formPayload.subjectName ||
              formPayload.employeeName ||
              formPayload.memberName ||
              formPayload.title ||
              activeForm.title
          ),
          payload: formPayload,
        }),
      });
      showToast(`Saved "${activeForm.title}" submission`);
      setActiveForm(null);
      await loadDepartment(selectedDept);
      await loadOverview();
    } catch (err: any) {
      showToast(err?.message || 'Submission failed');
    } finally {
      setSubmittingForm(false);
    }
  };

  const handleDeleteSubmission = async (id: string) => {
    try {
      await opsFetch(`/api/workspace/forms/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setSubmissions((prev) => prev.filter((s) => s.id !== id));
      showToast('Removed submission');
    } catch (err: any) {
      showToast(err?.message || 'Could not remove submission');
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <Building2 className="h-4 w-4 text-emerald-500" />
                I | A G8 Workspace — 8-Department Native System (Zero Embeds)
              </CardTitle>
              <CardDescription className="text-xs">
                All 185 files (Excel trackers, forms, SOPs, legal & fitness templates) natively running inside INZAN DB.
              </CardDescription>
            </div>
            <form onSubmit={handleGlobalSearch} className="flex items-center gap-2">
              <Input
                value={globalQuery}
                onChange={(e) => {
                  setGlobalQuery(e.target.value);
                  if (!e.target.value.trim()) setGlobalHits(null);
                }}
                placeholder="Search all 185 files..."
                className="h-9 w-56 text-xs"
              />
              <Button type="submit" size="sm" variant="secondary">
                <Search className="h-3.5 w-3.5 mr-1" /> Search
              </Button>
            </form>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {globalHits && (
            <div className="p-3 rounded-xl border bg-muted/30 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold">
                <span>
                  Matches for &ldquo;{globalQuery}&rdquo;: {globalHits.datasets.length} tables · {globalHits.docs.length} docs
                </span>
                <button
                  type="button"
                  onClick={() => setGlobalHits(null)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {globalHits.datasets.slice(0, 8).map((ds) => (
                  <Button
                    key={ds.datasetKey}
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px]"
                    onClick={() => {
                      setSelectedDept(ds.department as InzanDepartment);
                      setSubTab('tables');
                      setActiveDatasetKey(ds.datasetKey);
                      setGlobalHits(null);
                    }}
                  >
                    <FileSpreadsheet className="h-3 w-3 mr-1 text-emerald-500" />
                    {ds.department}: {ds.title}
                  </Button>
                ))}
                {globalHits.docs.slice(0, 8).map((d) => (
                  <Button
                    key={d.docKey}
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px]"
                    onClick={() => {
                      void handleOpenDoc(d.docKey);
                    }}
                  >
                    <FileText className="h-3 w-3 mr-1 text-amber-500" />
                    {d.department}: {d.title}
                  </Button>
                ))}
              </div>
            </div>
          )}

          {/* 8 Department Selector */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            {INZAN_DEPARTMENTS.map((dept) => {
              const meta = overview.find((o) => o.department === dept);
              const active = selectedDept === dept;
              const locked = Boolean(meta?.restricted);
              return (
                <button
                  key={dept}
                  type="button"
                  disabled={locked}
                  onClick={() => setSelectedDept(dept)}
                  className={`p-2.5 rounded-xl border text-left transition-all ${
                    active
                      ? 'border-emerald-500 bg-emerald-500/10 shadow-sm'
                      : 'border-border bg-card hover:bg-muted/40'
                  } ${locked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-extrabold truncate">{dept}</span>
                    {locked && <Lock className="h-3 w-3 text-muted-foreground shrink-0" />}
                  </div>
                  <div className="text-[10px] text-muted-foreground mt-1">
                    {locked
                      ? 'Restricted'
                      : `${meta?.datasetsCount ?? 0} tbl · ${meta?.formsCount ?? 0} frm · ${meta?.docsCount ?? 0} doc`}
                  </div>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Sub-tabs within active department */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1 bg-muted/60 rounded-xl p-1 border border-border/60">
          <button
            type="button"
            onClick={() => setSubTab('tables')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
              subTab === 'tables' ? 'bg-card shadow-sm text-foreground' : 'text-muted-foreground'
            }`}
          >
            <Table2 className="h-3.5 w-3.5 inline mr-1.5" />
            Data Tables ({deptDatasets.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('forms')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
              subTab === 'forms' ? 'bg-card shadow-sm text-foreground' : 'text-muted-foreground'
            }`}
          >
            <ClipboardCheck className="h-3.5 w-3.5 inline mr-1.5" />
            Interactive Forms ({deptForms.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('docs')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
              subTab === 'docs' ? 'bg-card shadow-sm text-foreground' : 'text-muted-foreground'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5 inline mr-1.5" />
            SOPs &amp; Docs ({deptDocs.length})
          </button>
        </div>

        <Badge variant="outline" className="text-xs">
          {selectedDept} Department · {submissions.length} logged form entries
        </Badge>
      </div>

      {loadingDept ? (
        <Card>
          <CardContent className="p-8 text-center text-xs text-muted-foreground">
            Loading {selectedDept} native workspace...
          </CardContent>
        </Card>
      ) : (
        <>
          {subTab === 'tables' && (
            <div className="grid gap-4 lg:grid-cols-12">
              <Card className="lg:col-span-4">
                <CardHeader className="pb-2">
                  <CardTitle className="text-xs font-extrabold uppercase tracking-wider">
                    Workbooks &amp; Trackers
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-1.5 max-h-[520px] overflow-y-auto">
                  {deptDatasets.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No Excel workbooks in {selectedDept}.</p>
                  ) : (
                    deptDatasets.map((ds) => (
                      <button
                        key={ds.datasetKey}
                        type="button"
                        onClick={() => setActiveDatasetKey(ds.datasetKey)}
                        className={`w-full text-left p-2.5 rounded-lg border text-xs transition ${
                          activeDatasetKey === ds.datasetKey
                            ? 'border-emerald-500 bg-emerald-500/10 font-bold'
                            : 'border-border hover:bg-muted/40'
                        }`}
                      >
                        <div className="truncate">{ds.title}</div>
                        <div className="text-[10px] text-muted-foreground truncate mt-0.5">{ds.sourceFile}</div>
                      </button>
                    ))
                  )}
                </CardContent>
              </Card>

              <Card className="lg:col-span-8">
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-sm font-bold">
                        {activeDataset?.title || 'Select a tracker'}
                      </CardTitle>
                      <CardDescription className="text-[11px]">
                        {activeDataset ? `${filteredRows.length} rows · ${activeDataset.columns.length} columns` : ''}
                      </CardDescription>
                    </div>
                    {activeDataset && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          value={tableSearch}
                          onChange={(e) => setTableSearch(e.target.value)}
                          placeholder="Filter rows..."
                          className="h-8 w-40 text-xs"
                        />
                        <Button size="sm" variant="outline" onClick={handleExportDatasetCsv}>
                          <Download className="h-3.5 w-3.5 mr-1" /> CSV
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => {
                            const draft: Record<string, string> = {};
                            for (const col of activeDataset.columns) draft[col] = '';
                            setNewRowDraft(draft);
                            setAddRowOpen(true);
                          }}
                        >
                          <Plus className="h-3.5 w-3.5 mr-1" /> Add Row
                        </Button>
                      </div>
                    )}
                  </div>
                </CardHeader>
                <CardContent>
                  {activeDataset ? (
                    <div className="overflow-auto max-h-[460px] rounded-lg border">
                      <table className="w-full text-xs text-left border-collapse">
                        <thead className="bg-muted sticky top-0 z-10">
                          <tr>
                            {activeDataset.columns.map((col) => (
                              <th key={col} className="px-2.5 py-2 font-bold border-b whitespace-nowrap">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {filteredRows.slice(0, 150).map((row, idx) => (
                            <tr key={idx} className="border-b hover:bg-muted/30">
                              {activeDataset.columns.map((col) => (
                                <td key={col} className="px-2.5 py-1.5 align-top max-w-[220px] break-words">
                                  {row[col] || '—'}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground py-8 text-center">
                      Pick a workbook on the left to inspect or edit rows natively.
                    </p>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {subTab === 'forms' && (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {deptForms.map((form) => (
                  <Card key={form.formKey} className="flex flex-col justify-between">
                    <CardHeader className="pb-2">
                      <Badge variant="outline" className="w-fit text-[10px]">
                        {form.category}
                      </Badge>
                      <CardTitle className="text-sm font-bold mt-1">{form.title}</CardTitle>
                      <CardDescription className="text-xs">{form.description}</CardDescription>
                    </CardHeader>
                    <CardContent className="pt-0 flex items-center justify-between">
                      <span className="text-[10px] text-muted-foreground">{form.fields.length} fields</span>
                      <Button size="sm" onClick={() => handleOpenForm(form)}>
                        Open Form
                      </Button>
                    </CardContent>
                  </Card>
                ))}
              </div>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-bold">Recent {selectedDept} Submissions</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {submissions.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No digital form submissions recorded yet.</p>
                  ) : (
                    submissions.slice(0, 20).map((sub) => (
                      <div
                        key={sub.id}
                        className="p-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <div className="font-bold">
                            {sub.subjectName} <span className="font-normal text-muted-foreground">· {sub.formTitle}</span>
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {sub.recordDate} · {sub.submittedByName} · Status: {sub.status}
                            {sub.score !== null && sub.score !== undefined ? ` · Score: ${sub.score}` : ''}
                            {sub.amountEgp ? ` · ${sub.amountEgp.toLocaleString()} EGP` : ''}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-rose-500"
                          onClick={() => void handleDeleteSubmission(sub.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {subTab === 'docs' && (
            <Card>
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-sm font-bold">
                    {selectedDept} SOPs, Playbooks, Proposals &amp; Policies
                  </CardTitle>
                  <div className="flex flex-wrap gap-2">
                    <select
                      value={docPillarFilter}
                      onChange={(e) => setDocPillarFilter(e.target.value)}
                      className="h-8 rounded-md border bg-background px-2 text-xs"
                    >
                      <option value="all">All Folders ({deptDocs.length})</option>
                      {uniquePillars.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                    <Input
                      value={docSearch}
                      onChange={(e) => setDocSearch(e.target.value)}
                      placeholder="Filter documents..."
                      className="h-8 w-44 text-xs"
                    />
                  </div>
                </div>
              </CardHeader>
              <CardContent className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {filteredDocs.map((doc) => (
                  <button
                    key={doc.docKey}
                    type="button"
                    onClick={() => void handleOpenDoc(doc.docKey)}
                    className="p-3 rounded-xl border text-left hover:border-emerald-500/50 hover:bg-muted/30 transition space-y-1.5"
                  >
                    <Badge variant="outline" className="text-[10px]">
                      {doc.pillar}
                    </Badge>
                    <div className="text-xs font-bold line-clamp-2">{doc.title}</div>
                    <p className="text-[11px] text-muted-foreground line-clamp-2">{doc.summary}</p>
                    <div className="text-[10px] text-muted-foreground truncate">{doc.sourceFile}</div>
                  </button>
                ))}
              </CardContent>
            </Card>
          )}
        </>
      )}

      {/* Add Dataset Row Modal */}
      <Dialog open={addRowOpen} onOpenChange={setAddRowOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add Row — {activeDataset?.title}</DialogTitle>
            <DialogDescription>Appends directly to the native INZAN database table.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAddDatasetRow} className="space-y-3">
            {activeDataset?.columns.map((col) => (
              <div key={col} className="space-y-1">
                <Label className="text-xs">{col}</Label>
                <Input
                  value={newRowDraft[col] || ''}
                  onChange={(e) => setNewRowDraft((prev) => ({ ...prev, [col]: e.target.value }))}
                  className="h-8 text-xs"
                />
              </div>
            ))}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" onClick={() => setAddRowOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingRow}>
                {savingRow ? 'Saving...' : 'Save Row'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Interactive Digital Form Modal */}
      <Dialog open={Boolean(activeForm)} onOpenChange={(o) => !o && setActiveForm(null)}>
        <DialogContent className="max-w-xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{activeForm?.title}</DialogTitle>
            <DialogDescription>{activeForm?.description}</DialogDescription>
          </DialogHeader>
          {activeForm && (
            <form onSubmit={handleSubmitForm} className="space-y-3">
              {activeForm.fields.map((field) => (
                <div key={field.key} className="space-y-1">
                  <Label className="text-xs">{field.label}</Label>
                  {field.type === 'select' ? (
                    <select
                      value={String(formPayload[field.key] ?? '')}
                      onChange={(e) => setFormPayload((prev) => ({ ...prev, [field.key]: e.target.value }))}
                      className="w-full h-9 rounded-md border bg-background px-2 text-xs"
                    >
                      {(field.options || []).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : field.type === 'textarea' ? (
                    <textarea
                      rows={3}
                      value={String(formPayload[field.key] ?? '')}
                      onChange={(e) => setFormPayload((prev) => ({ ...prev, [field.key]: e.target.value }))}
                      className="w-full rounded-md border bg-background p-2 text-xs"
                    />
                  ) : field.type === 'checkbox' ? (
                    <label className="flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(formPayload[field.key])}
                        onChange={(e) => setFormPayload((prev) => ({ ...prev, [field.key]: e.target.checked }))}
                      />
                      <span>Yes / Confirmed</span>
                    </label>
                  ) : (
                    <Input
                      type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
                      value={String(formPayload[field.key] ?? '')}
                      onChange={(e) =>
                        setFormPayload((prev) => ({
                          ...prev,
                          [field.key]: field.type === 'number' ? Number(e.target.value || 0) : e.target.value,
                        }))
                      }
                      className="h-9 text-xs"
                    />
                  )}
                </div>
              ))}

              {(formLiveCalc.gradeLabel || formLiveCalc.score !== null || formLiveCalc.amountEgp !== null) && (
                <div className="p-2.5 rounded-lg border bg-emerald-500/10 text-xs flex flex-wrap gap-3">
                  {formLiveCalc.gradeLabel && (
                    <span>
                      Result: <strong>{formLiveCalc.gradeLabel}</strong>
                    </span>
                  )}
                  {formLiveCalc.score !== null && (
                    <span>
                      Score: <strong>{formLiveCalc.score}</strong>
                    </span>
                  )}
                  {formLiveCalc.amountEgp !== null && (
                    <span>
                      Computed EGP: <strong>{formLiveCalc.amountEgp.toLocaleString()}</strong>
                    </span>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="ghost" onClick={() => setActiveForm(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={submittingForm}>
                  {submittingForm ? 'Submitting...' : 'Submit Entry'}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Native Document Reader Modal (Zero Embeds) */}
      <Dialog open={Boolean(openDoc)} onOpenChange={(o) => !o && setOpenDoc(null)}>
        <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{openDoc?.title}</DialogTitle>
            <DialogDescription>
              {openDoc?.department} · {openDoc?.pillar} · {openDoc?.sourceFile}
            </DialogDescription>
          </DialogHeader>
          {openDoc && (
            <div className="space-y-3">
              <Input
                value={docModalSearch}
                onChange={(e) => setDocModalSearch(e.target.value)}
                placeholder="Search inside this document..."
                className="h-8 text-xs"
              />
              {openDoc.summary && (
                <p className="text-xs text-muted-foreground whitespace-pre-line">{openDoc.summary}</p>
              )}
              {openDoc.sections
                .filter((sec) => {
                  const q = docModalSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    sec.title.toLowerCase().includes(q) ||
                    (sec.summary || '').toLowerCase().includes(q) ||
                    (sec.bullets || []).some((b) => b.toLowerCase().includes(q))
                  );
                })
                .map((sec, idx) => (
                  <div key={idx} className="p-3 rounded-xl border space-y-1.5">
                    <h4 className="text-xs font-extrabold">{sec.title}</h4>
                    {sec.summary && (
                      <p className="text-xs text-foreground/90 whitespace-pre-line">{sec.summary}</p>
                    )}
                    {sec.bullets && sec.bullets.length > 0 && (
                      <ul className="list-disc pl-5 text-xs space-y-0.5 text-foreground/90">
                        {sec.bullets.map((b, bIdx) => (
                          <li key={bIdx}>{b}</li>
                        ))}
                      </ul>
                    )}
                    {sec.table && sec.table.headers.length > 0 && (
                      <div className="overflow-x-auto rounded border mt-1">
                        <table className="w-full text-[11px] text-left">
                          <thead className="bg-muted">
                            <tr>
                              {sec.table.headers.map((h, hi) => (
                                <th key={hi} className="px-2 py-1 font-bold border-b">
                                  {h}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {sec.table.rows.slice(0, 60).map((row, ri) => (
                              <tr key={ri} className="border-b">
                                {row.map((c, ci) => (
                                  <td key={ci} className="px-2 py-1">
                                    {c}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

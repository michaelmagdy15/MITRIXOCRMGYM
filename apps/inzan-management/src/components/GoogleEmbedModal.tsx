import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Building2,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Search,
} from 'lucide-react';
import { toast } from 'sonner';
import type { InzanDepartment } from '@shared/inzanOrg';
import { api } from '../lib/api';
import { Button, DepartmentBadge, Input, Modal } from './ui';

type NativeSection = {
  title: string;
  summary?: string;
  bullets?: string[];
  table?: { headers: string[]; rows: string[][] };
};

export function GoogleEmbedModal({
  open,
  onClose,
  title,
  url,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  url: string | null;
}) {
  const openFullWorkspace = () => {
    onClose();
    window.dispatchEvent(new CustomEvent('inzan:navigate', { detail: 'workspaces' }));
  };
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [docList, setDocList] = useState<
    Array<{ docKey: string; department: string; pillar: string; title: string; sourceFile: string; summary: string }>
  >([]);
  const [datasetList, setDatasetList] = useState<
    Array<{ datasetKey: string; department: string; title: string; sourceFile: string; category: string }>
  >([]);
  const [activeDoc, setActiveDoc] = useState<{
    docKey: string;
    department: string;
    pillar: string;
    title: string;
    sourceFile: string;
    summary: string;
    sections: NativeSection[];
  } | null>(null);
  const [activeDataset, setActiveDataset] = useState<{
    datasetKey: string;
    department: string;
    title: string;
    sourceFile: string;
    columns: string[];
    rows: Array<Record<string, string>>;
  } | null>(null);
  const [tableFilter, setTableFilter] = useState('');

  const initialQuery = useMemo(() => {
    const cleaned = title
      .replace(/\.(xlsx|xls|docx|doc|pdf|pptx|ppt)$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim();
    const tokens = cleaned.split(/\s+/).filter((t) => t.length >= 2);
    return tokens.slice(0, 4).join(' ');
  }, [title]);

  useEffect(() => {
    if (!open) return;
    setSearchTerm(initialQuery);
    setActiveDoc(null);
    setActiveDataset(null);
    setTableFilter('');

    let cancelled = false;
    async function loadNativeMatch() {
      if (initialQuery.length < 2) return;
      setLoading(true);
      try {
        let res = await api.searchWorkspace(initialQuery);
        if (res.docs.length === 0 && res.datasets.length === 0 && initialQuery.includes(' ')) {
          const firstWord = initialQuery.split(' ').find((w) => w.length >= 3);
          if (firstWord) {
            res = await api.searchWorkspace(firstWord);
          }
        }
        if (cancelled) return;
        setDocList(res.docs);
        setDatasetList(res.datasets);

        if (res.datasets[0]) {
          const dsRes = await api.getWorkspaceDataset(res.datasets[0].datasetKey);
          if (!cancelled) setActiveDataset(dsRes.dataset);
        } else if (res.docs[0]) {
          const docRes = await api.getWorkspaceDoc(res.docs[0].docKey);
          if (!cancelled) setActiveDoc(docRes.doc);
        }
      } catch {
        // fallback cleanly to manual search / native workspace link
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadNativeMatch();
    return () => {
      cancelled = true;
    };
  }, [open, initialQuery]);

  if (!open) return null;

  const handleManualSearch = async () => {
    if (searchTerm.trim().length < 2) return;
    setLoading(true);
    try {
      const res = await api.searchWorkspace(searchTerm.trim());
      setDocList(res.docs);
      setDatasetList(res.datasets);
      if (res.datasets[0] && !res.docs[0]) {
        const dsRes = await api.getWorkspaceDataset(res.datasets[0].datasetKey);
        setActiveDataset(dsRes.dataset);
        setActiveDoc(null);
      } else if (res.docs[0]) {
        const docRes = await api.getWorkspaceDoc(res.docs[0].docKey);
        setActiveDoc(docRes.doc);
        setActiveDataset(null);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Workspace search failed');
    } finally {
      setLoading(false);
    }
  };

  const handleOpenNativeDoc = async (docKey: string) => {
    setLoading(true);
    try {
      const res = await api.getWorkspaceDoc(docKey);
      setActiveDoc(res.doc);
      setActiveDataset(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not open document');
    } finally {
      setLoading(false);
    }
  };

  const handleOpenNativeDataset = async (datasetKey: string) => {
    setLoading(true);
    try {
      const res = await api.getWorkspaceDataset(datasetKey);
      setActiveDataset(res.dataset);
      setActiveDoc(null);
      setTableFilter('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not open dataset');
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = () => {
    if (!url) return;
    navigator.clipboard.writeText(url).then(
      () => toast.success('Source reference copied'),
      () => toast.error('Could not copy link')
    );
  };

  const filteredRows = (activeDataset?.rows ?? []).filter((row) => {
    if (!tableFilter.trim()) return true;
    const needle = tableFilter.trim().toLowerCase();
    return Object.values(row).some((val) => String(val ?? '').toLowerCase().includes(needle));
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle="Native In-App Workspace Reader (Zero External Embeds)"
      maxWidth="max-w-5xl"
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
          <div className="flex items-center gap-2 flex-1 min-w-[220px]">
            <Input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleManualSearch();
              }}
              placeholder="Search recreated G8 docs & Excel sheets..."
              className="h-8 text-xs"
            />
            <Button size="sm" variant="secondary" onClick={() => void handleManualSearch()} disabled={loading}>
              <Search className="w-3.5 h-3.5" /> Search
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              onClick={openFullWorkspace}
            >
              <Building2 className="w-3.5 h-3.5" /> Open 8-Dept Native Workspace
            </Button>
            {url && (
              <>
                <Button variant="outline" size="sm" onClick={handleCopy}>
                  <Copy className="w-3.5 h-3.5" /> Copy Ref
                </Button>
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 h-8 px-3 text-xs font-medium rounded-lg border border-[var(--border)] hover:bg-[var(--secondary)]"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Source Link
                </a>
              </>
            )}
          </div>
        </div>

        {(datasetList.length > 0 || docList.length > 0) && (
          <div className="flex flex-wrap gap-1.5 pb-1">
            {datasetList.slice(0, 6).map((ds) => (
              <button
                key={ds.datasetKey}
                type="button"
                onClick={() => void handleOpenNativeDataset(ds.datasetKey)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border transition cursor-pointer ${
                  activeDataset?.datasetKey === ds.datasetKey
                    ? 'bg-[var(--primary)] text-[var(--primary-foreground)] border-transparent'
                    : 'border-[var(--border)] bg-[var(--secondary)]/40 hover:bg-[var(--secondary)]'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate max-w-52">{ds.title}</span>
              </button>
            ))}
            {docList.slice(0, 6).map((doc) => (
              <button
                key={doc.docKey}
                type="button"
                onClick={() => void handleOpenNativeDoc(doc.docKey)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border transition cursor-pointer ${
                  activeDoc?.docKey === doc.docKey
                    ? 'bg-[var(--primary)] text-[var(--primary-foreground)] border-transparent'
                    : 'border-[var(--border)] bg-[var(--secondary)]/40 hover:bg-[var(--secondary)]'
                }`}
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate max-w-52">{doc.title}</span>
              </button>
            ))}
          </div>
        )}

        {loading && (
          <div className="p-8 text-center text-sm text-[var(--muted-foreground)]">
            Loading native workspace content from INZAN database...
          </div>
        )}

        {!loading && activeDataset && (
          <div className="space-y-3 rounded-xl border border-[var(--border)] p-4 bg-[var(--card)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <DepartmentBadge department={activeDataset.department as InzanDepartment} />
                  <span className="text-[11px] text-[var(--muted-foreground)]">
                    {activeDataset.rows.length} rows · {activeDataset.sourceFile}
                  </span>
                </div>
                <h4 className="text-sm font-bold mt-1">{activeDataset.title}</h4>
              </div>
              <Input
                value={tableFilter}
                onChange={(e) => setTableFilter(e.target.value)}
                placeholder="Filter rows..."
                className="w-56 h-8 text-xs"
              />
            </div>

            <div className="max-h-[55dvh] overflow-auto rounded-lg border border-[var(--border)]">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-[var(--secondary)] sticky top-0 z-10">
                  <tr>
                    {activeDataset.columns.map((col) => (
                      <th key={col} className="px-3 py-2 font-semibold border-b border-[var(--border)] whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.slice(0, 120).map((row, rIdx) => (
                    <tr key={rIdx} className="border-b border-[var(--border)]/60 hover:bg-[var(--secondary)]/30">
                      {activeDataset.columns.map((col) => (
                        <td key={col} className="px-3 py-1.5 align-top max-w-xs break-words">
                          {row[col] ?? '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && activeDoc && (
          <div className="space-y-4 rounded-xl border border-[var(--border)] p-4 bg-[var(--card)] max-h-[60dvh] overflow-y-auto">
            <div className="flex flex-wrap items-center gap-2">
              <DepartmentBadge department={activeDoc.department as InzanDepartment} />
              <span className="text-xs px-2 py-0.5 rounded bg-[var(--secondary)]">{activeDoc.pillar}</span>
              <span className="text-[11px] text-[var(--muted-foreground)]">{activeDoc.sourceFile}</span>
            </div>
            {activeDoc.summary && (
              <p className="text-xs text-[var(--muted-foreground)] whitespace-pre-line">{activeDoc.summary}</p>
            )}
            {activeDoc.sections.map((sec, idx) => (
              <div key={idx} className="space-y-2 pt-2 border-t border-[var(--border)]">
                <h5 className="text-sm font-semibold">{sec.title}</h5>
                {sec.summary && (
                  <p className="text-xs text-[var(--foreground)]/90 whitespace-pre-line">{sec.summary}</p>
                )}
                {sec.bullets && sec.bullets.length > 0 && (
                  <ul className="list-disc pl-5 space-y-1 text-xs text-[var(--foreground)]/90">
                    {sec.bullets.map((b, bIdx) => (
                      <li key={bIdx}>{b}</li>
                    ))}
                  </ul>
                )}
                {sec.table && sec.table.headers.length > 0 && (
                  <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-[var(--secondary)]">
                        <tr>
                          {sec.table.headers.map((h, hIdx) => (
                            <th key={hIdx} className="px-2.5 py-1.5 font-semibold border-b border-[var(--border)]">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sec.table.rows.slice(0, 60).map((r, rIdx) => (
                          <tr key={rIdx} className="border-b border-[var(--border)]/50">
                            {r.map((cell, cIdx) => (
                              <td key={cIdx} className="px-2.5 py-1.5">
                                {cell}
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

        {!loading && !activeDoc && !activeDataset && (
          <div className="rounded-xl border border-dashed border-[var(--border)] p-8 text-center space-y-3">
            <BookOpen className="w-8 h-8 text-[var(--inzan-gold)] mx-auto" />
            <p className="text-sm font-medium">
              Open any of the 185 native INZAN workspace documents, Excel trackers, and digital forms directly in-app.
            </p>
            <p className="text-xs text-[var(--muted-foreground)]">
              Use the search bar above or switch to the full 8-Department Native Workspace view.
            </p>
            <Button
              onClick={openFullWorkspace}
            >
              <Building2 className="w-4 h-4" /> Browse All 8 Departments Natively
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}

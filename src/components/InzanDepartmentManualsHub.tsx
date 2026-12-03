import React, { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  FileCheck2,
  Lock,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { collection, doc, getDocs, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAppContext } from '../context';
import {
  getAccessibleManualIdsForUser,
  INZAN_DEPARTMENT_MANUALS,
  ManualDepartmentId,
} from '../data/inzanDepartmentManuals';

interface ManualAcknowledgmentRecord {
  id: string;
  userId: string;
  userName: string;
  department: string;
  manualId: ManualDepartmentId;
  manualVersion: string;
  acknowledgedAt: string;
}

export default function InzanDepartmentManualsHub() {
  const { currentUser } = useAppContext();

  const accessibleIds = useMemo(
    () => getAccessibleManualIdsForUser(currentUser),
    [currentUser?.role, currentUser?.department, currentUser?.jobTitle]
  );

  const visibleManuals = useMemo(
    () => INZAN_DEPARTMENT_MANUALS.filter((m) => accessibleIds.includes(m.id)),
    [accessibleIds]
  );

  const isExecutiveViewer = accessibleIds.length === INZAN_DEPARTMENT_MANUALS.length;

  const [selectedManualId, setSelectedManualId] = useState<ManualDepartmentId>(
    () => visibleManuals[0]?.id || 'management'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSectionId, setActiveSectionId] = useState<string>('');
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});
  const [acknowledgments, setAcknowledgments] = useState<ManualAcknowledgmentRecord[]>([]);
  const [savingAck, setSavingAck] = useState(false);

  useEffect(() => {
    if (!visibleManuals.some((m) => m.id === selectedManualId) && visibleManuals[0]) {
      setSelectedManualId(visibleManuals[0].id);
    }
  }, [visibleManuals, selectedManualId]);

  const activeManual = useMemo(
    () => visibleManuals.find((m) => m.id === selectedManualId) || visibleManuals[0] || INZAN_DEPARTMENT_MANUALS[0]!,
    [visibleManuals, selectedManualId]
  );

  useEffect(() => {
    if (activeManual?.sections[0]) {
      setActiveSectionId(activeManual.sections[0].id);
    }
  }, [activeManual?.id]);

  // Restore local daily checklist progress per manual
  useEffect(() => {
    try {
      const saved = localStorage.getItem(`inzan_manual_checks_${activeManual.id}`);
      if (saved) {
        setCheckedItems(JSON.parse(saved));
      } else {
        setCheckedItems({});
      }
    } catch {
      setCheckedItems({});
    }
  }, [activeManual.id]);

  const loadAcknowledgments = async () => {
    try {
      const snap = await getDocs(collection(db, 'inzanManualAcknowledgments'));
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ManualAcknowledgmentRecord, 'id'>),
      }));
      list.sort((a, b) => String(b.acknowledgedAt || '').localeCompare(String(a.acknowledgedAt || '')));
      setAcknowledgments(list);
    } catch (err) {
      console.warn('[ManualsHub] Could not load acknowledgments:', err);
    }
  };

  useEffect(() => {
    void loadAcknowledgments();
  }, []);

  const filteredSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return activeManual.sections;
    return activeManual.sections.filter((sec) => {
      const haystack = [
        sec.title,
        sec.summary,
        sec.callout || '',
        ...(sec.bullets || []),
        ...(sec.checklist || []),
        ...(sec.scripts?.flatMap((s) => [s.scenario, s.action || '', s.script]) || []),
        ...(sec.table?.rows.flat() || []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [activeManual.sections, searchQuery]);

  const toggleCheckItem = (key: string) => {
    setCheckedItems((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem(`inzan_manual_checks_${activeManual.id}`, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const resetChecklist = () => {
    setCheckedItems({});
    try {
      localStorage.removeItem(`inzan_manual_checks_${activeManual.id}`);
    } catch {}
    toast.info('Checklist reset for new shift');
  };

  const copyScript = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Script copied to clipboard');
    } catch {
      toast.info('Select & copy script text manually');
    }
  };

  const userAckForManual = useMemo(
    () =>
      acknowledgments.find(
        (a) =>
          a.userId === currentUser?.id &&
          a.manualId === activeManual.id &&
          a.manualVersion === activeManual.version
      ),
    [acknowledgments, currentUser?.id, activeManual.id, activeManual.version]
  );

  const manualAcks = useMemo(
    () => acknowledgments.filter((a) => a.manualId === activeManual.id),
    [acknowledgments, activeManual.id]
  );

  const handleAcknowledge = async () => {
    if (!currentUser?.id) return;
    setSavingAck(true);
    try {
      const ackId = `${currentUser.id}_${activeManual.id}_${activeManual.version}`;
      const record: Omit<ManualAcknowledgmentRecord, 'id'> = {
        userId: currentUser.id,
        userName: currentUser.name || currentUser.email || 'Staff Member',
        department: activeManual.departmentLabel,
        manualId: activeManual.id,
        manualVersion: activeManual.version,
        acknowledgedAt: new Date().toISOString(),
      };
      await setDoc(doc(db, 'inzanManualAcknowledgments', ackId), record);
      toast.success(`Signed off on ${activeManual.title} (v${activeManual.version})`);
      await loadAcknowledgments();
    } catch (err: any) {
      toast.error(err?.message || 'Could not record sign-off');
    } finally {
      setSavingAck(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-extrabold tracking-tight flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-emerald-500" />
            INZAN Interactive Department Manuals ({visibleManuals.length}/8 Accessible)
          </h3>
          <p className="text-xs text-muted-foreground flex items-center gap-1.5 mt-0.5">
            <Lock className="h-3 w-3 text-amber-500" />
            Scoped proprietary playbooks, SLA scorecards, scripts, and daily SOP checklists.
          </p>
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="h-4 w-4 absolute left-3 top-2.5 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search policies, scripts, numbers..."
            className="pl-9 h-9 text-xs rounded-xl"
          />
        </div>
      </div>

      {/* Department Selector Pills */}
      <div className="flex flex-wrap gap-1.5">
        {visibleManuals.map((m) => {
          const isSelected = m.id === activeManual.id;
          return (
            <button
              key={m.id}
              type="button"
              data-pill="true"
              onClick={() => {
                setSelectedManualId(m.id);
                setSearchQuery('');
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                isSelected
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 border-transparent shadow-sm'
                  : 'bg-card border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              <span
                className="h-2 w-2 rounded-full shrink-0"
                style={{ backgroundColor: m.accentColor }}
              />
              <span>{m.departmentLabel}</span>
            </button>
          );
        })}
        {!isExecutiveViewer && (
          <Badge variant="outline" className="text-[10px] self-center ml-1">
            Role-Scoped View
          </Badge>
        )}
      </div>

      {/* Hero Header Card (Dark Luxury INZAN Aesthetic) */}
      <Card className="overflow-hidden border-zinc-800 bg-gradient-to-br from-zinc-950 via-zinc-900 to-zinc-950 text-zinc-100">
        <div className="h-1 w-full" style={{ backgroundColor: activeManual.accentColor }} />
        <CardHeader className="pb-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-zinc-400">
                <Sparkles className="h-3 w-3 text-emerald-400" />
                <span>I N Z A N · {activeManual.departmentLabel}</span>
                <span>· v{activeManual.version}</span>
              </div>
              <CardTitle className="text-xl sm:text-2xl font-black tracking-tight text-white">
                {activeManual.title}
              </CardTitle>
              <CardDescription className="text-xs text-zinc-300 max-w-2xl">
                {activeManual.subtitle}
              </CardDescription>
            </div>
            <div className="flex flex-col items-start sm:items-end gap-1.5 shrink-0">
              {userAckForManual ? (
                <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[11px]">
                  <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Signed Off
                </Badge>
              ) : (
                <Button
                  size="sm"
                  onClick={handleAcknowledge}
                  disabled={savingAck}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl"
                >
                  <FileCheck2 className="h-3.5 w-3.5 mr-1.5" />
                  {savingAck ? 'Recording...' : 'Acknowledge & Sign Off'}
                </Button>
              )}
              <span className="text-[10px] text-zinc-400">{activeManual.confidentialityNote}</span>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {activeManual.headlineMetrics.map((metric) => (
              <div
                key={metric.label}
                className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 space-y-0.5"
              >
                <div className="text-lg sm:text-xl font-black tracking-tight text-white">
                  {metric.value}
                </div>
                <div className="text-xs font-semibold text-zinc-200">{metric.label}</div>
                {metric.sublabel && (
                  <div className="text-[10px] text-zinc-400 leading-snug">{metric.sublabel}</div>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Main Content Layout: TOC + Section Reader */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Table of Contents */}
        <Card className="lg:col-span-4 h-fit">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground">
              What&apos;s Inside ({filteredSections.length} Section{filteredSections.length === 1 ? '' : 's'})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {filteredSections.map((sec) => {
              const active = sec.id === activeSectionId;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setActiveSectionId(sec.id)}
                  className={`w-full text-left px-3 py-2.5 rounded-xl border text-xs transition-all flex items-start gap-2.5 ${
                    active
                      ? 'bg-primary/10 border-primary/40 text-foreground font-bold'
                      : 'bg-transparent border-transparent hover:bg-muted/50 text-muted-foreground'
                  }`}
                >
                  <span className="font-mono text-[11px] font-black text-primary shrink-0 mt-0.5">
                    {sec.code}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-foreground font-semibold">{sec.title}</div>
                    <div className="text-[10px] text-muted-foreground line-clamp-1">{sec.summary}</div>
                  </div>
                </button>
              );
            })}

            {/* Source & Team Acknowledgment Summary */}
            <div className="mt-4 pt-3 border-t space-y-2">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span className="flex items-center gap-1 font-semibold">
                  <Users className="h-3.5 w-3.5" /> Team Sign-Offs
                </span>
                <Badge variant="secondary" className="text-[10px]">
                  {manualAcks.length} Signed
                </Badge>
              </div>
              {manualAcks.length > 0 && (
                <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                  {manualAcks.slice(0, 8).map((a) => (
                    <div
                      key={a.id}
                      className="text-[10px] flex items-center justify-between bg-muted/40 rounded-lg px-2 py-1"
                    >
                      <span className="font-semibold truncate">{a.userName}</span>
                      <span className="text-muted-foreground shrink-0">
                        {String(a.acknowledgedAt || '').slice(0, 10)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <div className="text-[10px] text-muted-foreground pt-1">
                Source: <span className="font-mono">{activeManual.sourceFile}</span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Sections Reader */}
        <div className="lg:col-span-8 space-y-4">
          {filteredSections.length === 0 ? (
            <Card className="p-8 text-center text-xs text-muted-foreground">
              No manual sections matched &ldquo;{searchQuery}&rdquo;.
            </Card>
          ) : (
            filteredSections.map((sec) => {
              const highlighted = sec.id === activeSectionId;
              return (
                <Card
                  key={sec.id}
                  onClick={() => setActiveSectionId(sec.id)}
                  className={`transition-all ${
                    highlighted ? 'border-primary/40 shadow-sm' : 'border-border'
                  }`}
                >
                  <CardHeader className="pb-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="font-mono text-[11px] font-bold">
                        SECTION {sec.code}
                      </Badge>
                      <CardTitle className="text-base font-extrabold">{sec.title}</CardTitle>
                    </div>
                    <CardDescription className="text-xs">{sec.summary}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {sec.callout && (
                      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 flex items-start gap-2">
                        <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>{sec.callout}</span>
                      </div>
                    )}

                    {sec.bullets && sec.bullets.length > 0 && (
                      <ul className="space-y-1.5 text-xs text-foreground/90">
                        {sec.bullets.map((b, idx) => (
                          <li key={idx} className="flex items-start gap-2 leading-relaxed">
                            <span className="text-emerald-500 font-bold mt-0.5">▪</span>
                            <span>{b}</span>
                          </li>
                        ))}
                      </ul>
                    )}

                    {sec.table && (
                      <div className="overflow-x-auto rounded-xl border">
                        <table className="w-full text-xs">
                          <thead className="bg-muted/60">
                            <tr>
                              {sec.table.headers.map((h) => (
                                <th key={h} className="text-left px-3 py-2 font-bold text-muted-foreground">
                                  {h}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y">
                            {sec.table.rows.map((row, rIdx) => (
                              <tr key={rIdx} className="hover:bg-muted/20">
                                {row.map((cell, cIdx) => (
                                  <td key={cIdx} className={`px-3 py-2 ${cIdx === 0 ? 'font-semibold' : ''}`}>
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {sec.scripts && sec.scripts.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          Official Floor Scripts (Tap Copy)
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {sec.scripts.map((sc, sIdx) => (
                            <div
                              key={sIdx}
                              className="rounded-xl border bg-muted/25 p-3 space-y-1.5 flex flex-col justify-between"
                            >
                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-foreground">{sc.scenario}</span>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-6 px-2 text-[10px]"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void copyScript(sc.script);
                                    }}
                                  >
                                    <Copy className="h-3 w-3 mr-1" /> Copy
                                  </Button>
                                </div>
                                {sc.action && (
                                  <p className="text-[10px] text-amber-600 dark:text-amber-400 font-medium">
                                    DO: {sc.action}
                                  </p>
                                )}
                              </div>
                              <p className="text-xs italic text-foreground/90 border-l-2 border-emerald-500 pl-2">
                                {sc.script}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {sec.checklist && sec.checklist.length > 0 && (
                      <div className="rounded-xl border bg-muted/20 p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                            <ClipboardCheck className="h-3.5 w-3.5 text-emerald-500" /> Interactive Shift Checklist
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 px-2 text-[10px]"
                            onClick={(e) => {
                              e.stopPropagation();
                              resetChecklist();
                            }}
                          >
                            <RotateCcw className="h-3 w-3 mr-1" /> Reset
                          </Button>
                        </div>
                        <div className="space-y-1.5">
                          {sec.checklist.map((item, cIdx) => {
                            const key = `${sec.id}_${cIdx}`;
                            const checked = Boolean(checkedItems[key]);
                            return (
                              <label
                                key={key}
                                className="flex items-start gap-2.5 text-xs cursor-pointer select-none"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleCheckItem(key)}
                                  className="mt-0.5 h-4 w-4 accent-emerald-600 rounded"
                                />
                                <span className={checked ? 'line-through text-muted-foreground' : 'text-foreground'}>
                                  {item}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

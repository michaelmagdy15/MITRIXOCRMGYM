import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  Loader2,
  Play,
  ShieldCheck,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { auth, getTenantId } from '../firebase';
import { Coach } from '../types';
import {
  detectMissingCoachAccounts,
  isPlaceholderCoachUserId,
  rebindAssignmentsToCoach,
  type MissingCoachAccount,
} from '../utils/coachProvisioning';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

export interface BulkCoachAssignmentItem {
  memberId?: string;
  name: string;
  phone?: string;
  source?: string;
  coachName: string;
  coachUserId: string;
  coachDocId?: string;
  coachCustomId?: string;
}

interface BulkAssignResponse {
  dryRun?: boolean;
  total?: number;
  matchedCount?: number;
  updatedCount?: number;
  alreadyAssignedCount?: number;
  perCoach?: Record<string, { total: number; updated: number; alreadyAssigned: number }>;
  unmatched?: Array<{ memberId?: string; name: string; phone?: string; coachName: string }>;
  transfers?: Array<{ id: string; memberId?: string; name: string; from: string; to: string }>;
  updatedSample?: Array<{ id: string; memberId?: string; name: string; from: string; to: string; matchedBy: string }>;
  error?: string;
}

interface BulkCoachAssignmentModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  coaches: Coach[];
  users: Array<{ id: string; name?: string; email?: string; role?: string; coachId?: string; status?: string }>;
  addCoach?: (coach: Omit<Coach, 'id'>) => Promise<{ id: string; userId?: string; coachId?: string; email?: string } | void>;
  createPortalAccountForCoach?: (coach: Coach) => Promise<{ success: boolean; user?: any; error?: string }>;
}

const COACH_ALIAS_MAP: Record<string, string> = {
  bezo: 'beezo',
  beezo: 'beezo',
  bizo: 'beezo',
  ezzat: 'ahmed ezzat',
  'a. ezzat': 'ahmed ezzat',
  'ahmed ezzat': 'ahmed ezzat',
  tarek: 'ahmed tarek',
  'a. tarek': 'ahmed tarek',
  'ahmed tarek': 'ahmed tarek',
  saleh: 'ahmed saleh',
  'a. saleh': 'ahmed saleh',
  'ahmed saleh': 'ahmed saleh',
  marwan: 'marwan farid',
  'marwan farid': 'marwan farid',
  bassem: 'bassem youssef',
  'bassem youssef': 'bassem youssef',
  kogy: 'kogy',
  kugi: 'kogy',
  akram: 'akram',
  moaz: 'moaz',
  mariam: 'mariam',
};

const KNOWN_COACH_IDS: Record<string, { coachName: string; coachUserId: string; coachDocId: string; coachCustomId: string }> = {
  beezo: { coachName: 'Beezo', coachUserId: '2FhKL2cfyuMSKtxj4bztPpd5I6y2', coachDocId: 'redgits-staff-10', coachCustomId: 'COACH-014' },
  'ahmed ezzat': { coachName: 'Ahmed Ezzat', coachUserId: 'lTEDJ23DmRWoWfumvlSyrPebarC2', coachDocId: 'redgits-staff-128', coachCustomId: 'COACH-002' },
  kogy: { coachName: 'Kogy', coachUserId: 'KoiOrr02gAdnqQjh9qObBRrNk6O2', coachDocId: 'redgits-staff-30', coachCustomId: 'STAFF-030' },
  'ahmed saleh': { coachName: 'Ahmed Saleh', coachUserId: '6Q4ZRjZLhXRcKiAjUGycvyMdLZu1', coachDocId: 'Qz7EhJUkDUKpRr2deJD7', coachCustomId: 'COACH-004' },
  akram: { coachName: 'Akram', coachUserId: 'eIEG0YyqirhaR3H0Ca4AjhHh0I32', coachDocId: 'redgits-staff-72', coachCustomId: 'COACH-013' },
  'marwan farid': { coachName: 'Marwan Farid', coachUserId: 'mH5Q8hxKnVZi83809x6xBY26RhS2', coachDocId: 'redgits-staff-93', coachCustomId: 'STAFF-093' },
  moaz: { coachName: 'Moaz', coachUserId: 'tJbANCoEfeQFmg7CdMHfzF5jFnA3', coachDocId: 'redgits-staff-33', coachCustomId: 'COACH-001' },
  'ahmed tarek': { coachName: 'Ahmed Tarek', coachUserId: 'qwyzE5PwPdfIY3i0HMrzYZqfwt72', coachDocId: 'csihyCMkxqvtq9nehf36', coachCustomId: 'COACH-010' },
  'bassem youssef': { coachName: 'Bassem Youssef', coachUserId: 'redgits-staff-122', coachDocId: 'redgits-staff-122', coachCustomId: 'STAFF-122' },
  mariam: { coachName: 'Mariam', coachUserId: 'coach-mariam', coachDocId: '', coachCustomId: '' },
};

function normText(v: unknown): string {
  return String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normPhone(v: unknown): string {
  return String(v ?? '').replace(/\D/g, '').slice(-10);
}

function resolveCoachFromDirectory(
  rawCoach: string,
  coaches: Coach[],
  users: Array<{ id: string; name?: string; email?: string; role?: string; coachId?: string }>
): { coachName: string; coachUserId: string; coachDocId: string; coachCustomId: string } {
  const cleaned = normText(rawCoach).replace(/^(coach|capt\.?|captain|c\.?)\s+/i, '');
  const aliased = COACH_ALIAS_MAP[cleaned] || cleaned;

  const liveCoach = coaches.find((c) => {
    const cn = normText(c.name);
    return cn === aliased || cn === cleaned || (aliased.length >= 4 && cn.includes(aliased));
  });
  if (liveCoach) {
    const linkedUser = users.find((u) => u.id === liveCoach.userId || normText(u.name) === normText(liveCoach.name));
    return {
      coachName: liveCoach.name,
      coachUserId: liveCoach.userId || linkedUser?.id || liveCoach.id,
      coachDocId: liveCoach.id,
      coachCustomId: liveCoach.coachId || linkedUser?.coachId || '',
    };
  }

  const liveUser = users.find((u) => {
    const un = normText(u.name);
    return un === aliased || un === cleaned;
  });
  if (liveUser) {
    return {
      coachName: liveUser.name || rawCoach.trim(),
      coachUserId: liveUser.id,
      coachDocId: '',
      coachCustomId: liveUser.coachId || '',
    };
  }

  if (KNOWN_COACH_IDS[aliased]) return KNOWN_COACH_IDS[aliased];

  return {
    coachName: rawCoach.trim(),
    coachUserId: `coach-${aliased.replace(/[^a-z0-9]+/g, '-')}`,
    coachDocId: '',
    coachCustomId: '',
  };
}

export const BulkCoachAssignmentModal: React.FC<BulkCoachAssignmentModalProps> = ({
  open,
  onOpenChange,
  coaches,
  users,
  addCoach,
  createPortalAccountForCoach,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [loadedFiles, setLoadedFiles] = useState<string[]>([]);
  const [assignments, setAssignments] = useState<BulkCoachAssignmentItem[]>([]);
  const [parsing, setParsing] = useState(false);
  const [running, setRunning] = useState(false);
  const [mode, setMode] = useState<'idle' | 'dry' | 'apply'>('idle');
  const [result, setResult] = useState<BulkAssignResponse | null>(null);
  const [verifyResult, setVerifyResult] = useState<BulkAssignResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [creatingCoachKey, setCreatingCoachKey] = useState<string | null>(null);
  const [createdCredentials, setCreatedCredentials] = useState<
    Array<{ coachName: string; email: string; coachId: string; uid: string; password: string }>
  >([]);

  const tenantId = getTenantId() || 'inzanathletics';

  const missingCoaches = useMemo(
    () => detectMissingCoachAccounts(assignments, coaches, users, tenantId),
    [assignments, coaches, users, tenantId]
  );

  // Re-resolve placeholder coach IDs automatically when live coaches/users update
  useEffect(() => {
    if (!open || assignments.length === 0) return;
    setAssignments((prev) => {
      let changed = false;
      const next = prev.map((item) => {
        if (!isPlaceholderCoachUserId(item.coachUserId)) return item;
        const resolved = resolveCoachFromDirectory(item.coachName, coaches, users);
        if (
          resolved.coachUserId &&
          !isPlaceholderCoachUserId(resolved.coachUserId) &&
          (resolved.coachUserId !== item.coachUserId ||
            resolved.coachDocId !== (item.coachDocId || '') ||
            resolved.coachCustomId !== (item.coachCustomId || ''))
        ) {
          changed = true;
          return {
            ...item,
            coachName: resolved.coachName,
            coachUserId: resolved.coachUserId,
            coachDocId: resolved.coachDocId,
            coachCustomId: resolved.coachCustomId,
          };
        }
        return item;
      });
      return changed ? next : prev;
    });
  }, [open, coaches, users, assignments.length]);

  const uniqueCoachesLoaded = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of assignments) {
      map.set(a.coachName, (map.get(a.coachName) || 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [assignments]);

  const resetAll = () => {
    setLoadedFiles([]);
    setAssignments([]);
    setResult(null);
    setVerifyResult(null);
    setErrorMsg('');
    setMode('idle');
    setCreatedCredentials([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const provisionOneMissingCoach = async (
    target: MissingCoachAccount
  ): Promise<{ coachName: string; email: string; coachId: string; uid: string; password: string } | null> => {
    if (target.reason === 'no_coach_record') {
      if (!addCoach) {
        throw new Error('Coach creation handler is not wired in this view.');
      }
      const created = await addCoach({
        name: target.coachName,
        email: target.suggestedEmail,
        active: true,
        isFitnessManager: false,
      });
      if (!created?.id) {
        throw new Error(`Failed to create coach record for ${target.coachName}.`);
      }
      if (!created.userId) {
        throw new Error(
          `Created coach record for ${target.coachName}, but portal login creation failed. Click "Create Portal Account" on their row in Coaches.`
        );
      }
      const resolvedEmail = created.email || target.suggestedEmail;
      const resolvedCoachId = created.coachId || '';
      setAssignments((prev) =>
        rebindAssignmentsToCoach(prev, target.coachName, {
          coachName: target.coachName,
          coachUserId: created.userId!,
          coachDocId: created.id,
          coachCustomId: resolvedCoachId,
        })
      );
      return {
        coachName: target.coachName,
        email: resolvedEmail,
        coachId: resolvedCoachId,
        uid: created.userId,
        password: '12345678',
      };
    }

    if (!createPortalAccountForCoach || !target.existingCoachDoc) {
      throw new Error(`Portal creation handler is not available for ${target.coachName}.`);
    }
    const res = await createPortalAccountForCoach({
      ...target.existingCoachDoc,
      email: target.existingCoachDoc.email || target.suggestedEmail,
    });
    if (!res.success || !res.user?.id) {
      throw new Error(res.error || `Failed to create portal account for ${target.coachName}.`);
    }
    const resolvedEmail = res.user.email || target.suggestedEmail;
    const resolvedCoachId = res.user.coachId || target.existingCoachDoc.coachId || '';
    setAssignments((prev) =>
      rebindAssignmentsToCoach(prev, target.coachName, {
        coachName: target.coachName,
        coachUserId: res.user.id,
        coachDocId: target.existingCoachDoc!.id,
        coachCustomId: resolvedCoachId,
      })
    );
    return {
      coachName: target.coachName,
      email: resolvedEmail,
      coachId: resolvedCoachId,
      uid: res.user.id,
      password: '12345678',
    };
  };

  const handleCreateMissingCoach = async (target: MissingCoachAccount) => {
    setCreatingCoachKey(target.coachName);
    setErrorMsg('');
    try {
      const creds = await provisionOneMissingCoach(target);
      if (creds) {
        setCreatedCredentials((prev) => [
          ...prev.filter((c) => c.coachName.toLowerCase() !== creds.coachName.toLowerCase()),
          creds,
        ]);
        setResult(null);
        setVerifyResult(null);
        toast.success(`Created portal account for ${creds.coachName} (${creds.email}) and linked ${target.memberCount} member(s).`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || `Failed to create coach account for ${target.coachName}.`);
      toast.error(err?.message || `Failed to create coach account for ${target.coachName}.`);
    } finally {
      setCreatingCoachKey(null);
    }
  };

  const handleCreateAllMissingCoaches = async () => {
    if (missingCoaches.length === 0) return;
    setCreatingCoachKey('__all__');
    setErrorMsg('');
    const newlyCreated: Array<{ coachName: string; email: string; coachId: string; uid: string; password: string }> = [];
    const errors: string[] = [];
    try {
      for (const target of missingCoaches) {
        try {
          const creds = await provisionOneMissingCoach(target);
          if (creds) newlyCreated.push(creds);
        } catch (err: any) {
          errors.push(`${target.coachName}: ${err?.message || String(err)}`);
        }
      }
      if (newlyCreated.length > 0) {
        setCreatedCredentials((prev) => {
          const next = [...prev];
          for (const c of newlyCreated) {
            const idx = next.findIndex((x) => x.coachName.toLowerCase() === c.coachName.toLowerCase());
            if (idx >= 0) next[idx] = c;
            else next.push(c);
          }
          return next;
        });
        setResult(null);
        setVerifyResult(null);
        toast.success(`Created & linked ${newlyCreated.length} coach portal account(s). Click Apply & Verify Now to commit.`);
      }
      if (errors.length > 0) {
        setErrorMsg(errors.join(' | '));
        toast.error(`Some accounts failed: ${errors.join(' | ')}`);
      }
    } finally {
      setCreatingCoachKey(null);
    }
  };

  const handleCopyCredentials = async () => {
    if (createdCredentials.length === 0) return;
    const text = createdCredentials
      .map(
        (c) =>
          `${c.coachName} | Email: ${c.email} | Coach ID: ${c.coachId || 'N/A'} | Default Password: ${c.password} (must change on first login)`
      )
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Copied credentials for ${createdCredentials.length} coach(es).`);
    } catch {
      toast.error('Could not copy credentials to clipboard.');
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    setParsing(true);
    setErrorMsg('');
    setResult(null);
    setVerifyResult(null);

    try {
      const mergedByKey = new Map<string, BulkCoachAssignmentItem>();
      const names: string[] = [];

      for (const file of files) {
        names.push(file.name);
        const lower = file.name.toLowerCase();

        if (lower.endsWith('.json')) {
          const text = await file.text();
          const parsed = JSON.parse(text);
          const list: any[] = Array.isArray(parsed)
            ? parsed
            : Array.isArray(parsed?.assignments)
            ? parsed.assignments
            : [];
          for (const item of list) {
            const name = String(item?.name || '').trim();
            const coachNameRaw = String(item?.coachName || '').trim();
            if (!name || !coachNameRaw) continue;
            const rawCoachUserId = String(item?.coachUserId || '').trim();
            const resolved =
              rawCoachUserId && !isPlaceholderCoachUserId(rawCoachUserId)
                ? {
                    coachName: coachNameRaw,
                    coachUserId: rawCoachUserId,
                    coachDocId: String(item.coachDocId || '').trim(),
                    coachCustomId: String(item.coachCustomId || '').trim(),
                  }
                : resolveCoachFromDirectory(coachNameRaw, coaches, users);
            const memberId = item.memberId ? String(item.memberId).trim() : undefined;
            const phone = item.phone ? String(item.phone).trim() : undefined;
            const dedupeKey =
              memberId
                ? `id:${memberId.toLowerCase()}`
                : normPhone(phone).length >= 8
                ? `ph:${normPhone(phone)}:${normText(name)}`
                : `nm:${normText(name)}`;
            mergedByKey.set(dedupeKey, {
              ...(memberId ? { memberId } : {}),
              name,
              ...(phone ? { phone } : {}),
              source: item.source ? String(item.source) : file.name,
              ...resolved,
            });
          }
          continue;
        }

        // Excel / CSV parsing
        const XLSX = await import('xlsx');
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const preferredSheets = wb.SheetNames.includes('Main') ? ['Main'] : wb.SheetNames;

        for (const sheetName of preferredSheets) {
          const ws = wb.Sheets[sheetName];
          if (!ws) continue;
          const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
          let headerIdx = -1;
          let colName = -1;
          let colCoach = -1;
          let colId = -1;
          let colPhone = -1;

          for (let r = 0; r < Math.min(rows.length, 15); r += 1) {
            const row = rows[r] || [];
            const lowered = row.map((cell) => normText(cell));
            const nIdx = lowered.findIndex((h) => h.includes('name') || h.includes('client') || h.includes('member'));
            const cIdx = lowered.findIndex((h) => h.includes('coach') || h.includes('trainer'));
            if (nIdx !== -1 && cIdx !== -1) {
              headerIdx = r;
              colName = nIdx;
              colCoach = cIdx;
              colId = lowered.findIndex((h) => h === 'id' || h.includes('member id') || h.includes('code') || h.includes('barcode'));
              colPhone = lowered.findIndex((h) => h.includes('phone') || h.includes('mobile') || h.includes('number') || h.includes('whatsapp'));
              break;
            }
          }

          if (headerIdx === -1) continue;

          for (let r = headerIdx + 1; r < rows.length; r += 1) {
            const row = rows[r] || [];
            const name = String(row[colName] ?? '').trim();
            const coachRaw = String(row[colCoach] ?? '').trim();
            if (!name || !coachRaw) continue;
            const memberId = colId !== -1 ? String(row[colId] ?? '').trim() || undefined : undefined;
            const phone = colPhone !== -1 ? String(row[colPhone] ?? '').trim() || undefined : undefined;
            const resolved = resolveCoachFromDirectory(coachRaw, coaches, users);
            const dedupeKey =
              memberId
                ? `id:${memberId.toLowerCase()}`
                : normPhone(phone).length >= 8
                ? `ph:${normPhone(phone)}:${normText(name)}`
                : `nm:${normText(name)}`;
            mergedByKey.set(dedupeKey, {
              ...(memberId ? { memberId } : {}),
              name,
              ...(phone ? { phone } : {}),
              source: `${file.name} (${sheetName})`,
              ...resolved,
            });
          }
        }
      }

      const finalArr = Array.from(mergedByKey.values());
      if (finalArr.length === 0) {
        throw new Error('No valid assignment rows found. Upload pt_assignments_nov_dec_2026.json or Excel sheets with Name and Coach columns.');
      }
      setLoadedFiles(names);
      setAssignments(finalArr);
      toast.success(`Loaded ${finalArr.length} unique member ↔ coach assignments from ${names.length} file(s).`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to parse uploaded file(s).');
      toast.error(err?.message || 'Failed to parse uploaded file(s).');
    } finally {
      setParsing(false);
    }
  };

  const callBulkAssign = async (dryRun: boolean): Promise<BulkAssignResponse> => {
    const token = await auth.currentUser?.getIdToken();
    if (!token) {
      throw new Error('Admin sign-in token not available. Please sign in as an INZAN admin and retry.');
    }
    const res = await fetch('https://db.inzanathletics.com/v1/admin/bulk-assign-coaches', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ dryRun, assignments }),
    });
    const data = (await res.json().catch(() => ({}))) as BulkAssignResponse;
    if (!res.ok) {
      throw new Error(data?.error || `Server returned HTTP ${res.status}`);
    }
    return data;
  };

  const handleRun = async (dryRun: boolean) => {
    if (assignments.length === 0) {
      toast.error('Upload a JSON or Excel assignment file first.');
      return;
    }
    setRunning(true);
    setMode(dryRun ? 'dry' : 'apply');
    setErrorMsg('');
    if (dryRun) setVerifyResult(null);

    try {
      const first = await callBulkAssign(dryRun);
      setResult(first);
      if (!dryRun) {
        // Immediately run idempotency verification check
        const second = await callBulkAssign(true);
        setVerifyResult(second);
        if ((second.updatedCount ?? 0) === 0) {
          toast.success(`Applied & verified! ${first.updatedCount ?? 0} updated, 0 pending on re-check.`);
        } else {
          toast.warning(`Applied ${first.updatedCount ?? 0}, but ${second.updatedCount} rows still show pending on re-check.`);
        }
      } else {
        toast.info(`Dry run complete: ${first.matchedCount ?? 0} matched, ${first.updatedCount ?? 0} to update.`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Bulk coach assignment request failed.');
      toast.error(err?.message || 'Bulk coach assignment request failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleCopyUnmatched = async () => {
    const rows = result?.unmatched || [];
    if (rows.length === 0) return;
    const csv = ['Member ID,Name,Phone,Coach', ...rows.map((r) => `"${r.memberId || ''}","${r.name.replace(/"/g, '""')}","${r.phone || ''}","${r.coachName}"`)].join('\n');
    try {
      await navigator.clipboard.writeText(csv);
      toast.success(`Copied ${rows.length} unmatched row(s) as CSV.`);
    } catch {
      toast.error('Could not copy to clipboard.');
    }
  };

  const perCoachRows = Object.entries(result?.perCoach || {}).sort((a, b) => b[1].total - a[1].total);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] sm:max-w-3xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-7 bg-card border">
        <DialogHeader>
          <DialogTitle className="text-lg font-black uppercase tracking-tight flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-emerald-500" />
            Bulk Assign Coaches (Excel / JSON)
          </DialogTitle>
          <DialogDescription className="text-xs">
            Upload your merged JSON (<code className="font-mono">pt_assignments_nov_dec_2026.json</code>) or monthly PT Excel sheets to assign members to coaches directly in Hyperdrive Postgres &amp; D1 with instant idempotency verification.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          {/* File Drop / Picker */}
          <div className="rounded-2xl border border-dashed border-border bg-muted/25 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <p className="text-xs font-bold text-foreground">
                {loadedFiles.length > 0
                  ? `${assignments.length} unique assignment(s) loaded from ${loadedFiles.join(', ')}`
                  : 'Choose JSON or Excel (.xlsx / .xls / .csv) file(s)'}
              </p>
              <p className="text-[11px] text-muted-foreground">
                When multiple files are selected, later files override earlier ones on renewals/transfers.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.xlsx,.xls,.csv"
                multiple
                className="hidden"
                onChange={handleFilesSelected}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={parsing || running}
                onClick={() => fileInputRef.current?.click()}
                className="h-9 text-xs font-bold"
              >
                {parsing ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Upload className="h-3.5 w-3.5 mr-1.5" />}
                {assignments.length > 0 ? 'Change Files' : 'Select File(s)'}
              </Button>
              {assignments.length > 0 && (
                <Button type="button" variant="ghost" size="icon" className="h-9 w-9" onClick={resetAll} disabled={running}>
                  <X className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>

          {uniqueCoachesLoaded.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {uniqueCoachesLoaded.map(([coachName, count]) => (
                <Badge key={coachName} variant="outline" className="text-[10px] font-bold">
                  {coachName}: {count}
                </Badge>
              ))}
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400 font-semibold flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {missingCoaches.length > 0 && (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="text-xs font-black uppercase tracking-wide text-amber-400 flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    Missing Coach Portal Account(s) Detected ({missingCoaches.length})
                  </p>
                  <p className="text-[11px] text-amber-200/80">
                    Create their real Coach Portal login(s) now so assigned members link straight to their active UID before applying.
                  </p>
                </div>
                {(addCoach || createPortalAccountForCoach) && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={creatingCoachKey !== null || running}
                    onClick={handleCreateAllMissingCoaches}
                    className="h-8 text-[11px] font-black bg-amber-500 hover:bg-amber-400 text-black shrink-0"
                  >
                    {creatingCoachKey === '__all__' ? (
                      <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                    ) : (
                      <UserPlus className="h-3.5 w-3.5 mr-1.5" />
                    )}
                    Create All Missing Coach Accounts &amp; Link
                  </Button>
                )}
              </div>

              <div className="divide-y divide-amber-500/20 rounded-xl border border-amber-500/25 bg-background/40 overflow-hidden">
                {missingCoaches.map((mc) => (
                  <div
                    key={mc.coachName}
                    className="px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="font-bold text-foreground">{mc.coachName}</span>
                      <Badge variant="outline" className="text-[10px] font-bold border-amber-500/40 text-amber-400">
                        {mc.reason === 'no_coach_record' ? 'No coach profile' : 'No portal login'}
                      </Badge>
                      <span className="text-[11px] text-muted-foreground">
                        {mc.memberCount} member(s) · <span className="font-mono">{mc.suggestedEmail}</span>
                      </span>
                    </div>
                    {(mc.reason === 'no_coach_record' ? addCoach : createPortalAccountForCoach) && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={creatingCoachKey !== null || running}
                        onClick={() => handleCreateMissingCoach(mc)}
                        className="h-7 text-[11px] font-bold border-amber-500/40 text-amber-400 hover:bg-amber-500/15 shrink-0"
                      >
                        {creatingCoachKey === mc.coachName ? (
                          <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                        ) : (
                          <UserPlus className="h-3 w-3 mr-1" />
                        )}
                        Create Account
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {createdCredentials.length > 0 && (
            <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-black uppercase tracking-wide text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  Created Coach Portal Credentials ({createdCredentials.length})
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleCopyCredentials}
                  className="h-7 text-[10px] font-bold border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/15"
                >
                  <Copy className="h-3 w-3 mr-1" /> Copy Credentials
                </Button>
              </div>
              <div className="divide-y divide-emerald-500/20 rounded-xl border border-emerald-500/25 bg-background/40 overflow-hidden text-xs">
                {createdCredentials.map((cred) => (
                  <div key={cred.uid} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-foreground">
                      {cred.coachName}{' '}
                      {cred.coachId ? <span className="font-mono text-emerald-400">({cred.coachId})</span> : null}
                    </span>
                    <span className="text-[11px] font-mono text-muted-foreground">
                      {cred.email} · Password: <strong className="text-foreground">{cred.password}</strong> (must change on login)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={assignments.length === 0 || running}
              onClick={() => handleRun(true)}
              className="h-10 text-xs font-bold"
            >
              {running && mode === 'dry' ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Play className="h-4 w-4 mr-1.5" />}
              Preview (Dry Run)
            </Button>
            <Button
              type="button"
              disabled={assignments.length === 0 || running}
              onClick={() => handleRun(false)}
              className="h-10 text-xs font-black bg-emerald-600 hover:bg-emerald-500 text-white"
            >
              {running && mode === 'apply' ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <ShieldCheck className="h-4 w-4 mr-1.5" />}
              Apply &amp; Verify Now
            </Button>
          </div>

          {/* Results Summary */}
          {result && (
            <div className="space-y-4 pt-2 border-t">
              {verifyResult && (
                <div
                  className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                    (verifyResult.updatedCount ?? 0) === 0
                      ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-400'
                      : 'bg-amber-500/10 border-amber-500/35 text-amber-400'
                  }`}
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  {(verifyResult.updatedCount ?? 0) === 0
                    ? `Idempotency Verified (Postgres + D1): re-check dryRun returned updatedCount = 0 (${verifyResult.alreadyAssignedCount ?? 0} already assigned).`
                    : `Re-check dryRun returned updatedCount = ${verifyResult.updatedCount}. Inspect unmatched or retry.`}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {[
                  { label: 'Total Rows', value: assignments.length, color: 'text-foreground' },
                  { label: 'Matched', value: result.matchedCount ?? 0, color: 'text-sky-400' },
                  { label: result.dryRun ? 'To Update' : 'Updated', value: result.updatedCount ?? 0, color: 'text-emerald-400' },
                  { label: 'Already Set', value: result.alreadyAssignedCount ?? 0, color: 'text-muted-foreground' },
                  { label: 'Unmatched', value: (result.unmatched || []).length, color: (result.unmatched || []).length > 0 ? 'text-rose-400' : 'text-emerald-400' },
                ].map((k) => (
                  <div key={k.label} className="rounded-xl border bg-muted/20 p-3 text-center">
                    <div className={`text-xl font-black tabular-nums ${k.color}`}>{k.value}</div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mt-0.5">{k.label}</div>
                  </div>
                ))}
              </div>

              {perCoachRows.length > 0 && (
                <div className="rounded-xl border overflow-hidden">
                  <div className="px-3.5 py-2 bg-muted/30 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Per-Coach Breakdown
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b bg-muted/10 text-[10px] uppercase text-muted-foreground">
                        <tr>
                          <th className="text-left px-3.5 py-2">Coach</th>
                          <th className="text-right px-3 py-2">Total Matched</th>
                          <th className="text-right px-3 py-2">{result.dryRun ? 'To Update' : 'Updated'}</th>
                          <th className="text-right px-3.5 py-2">Already Assigned</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/50">
                        {perCoachRows.map(([coachName, stats]) => (
                          <tr key={coachName}>
                            <td className="px-3.5 py-2 font-semibold">{coachName}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{stats.total}</td>
                            <td className="px-3 py-2 text-right tabular-nums text-emerald-400 font-bold">{stats.updated}</td>
                            <td className="px-3.5 py-2 text-right tabular-nums text-muted-foreground">{stats.alreadyAssigned}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {(result.transfers || []).length > 0 && (
                <div className="rounded-xl border overflow-hidden">
                  <div className="px-3.5 py-2 bg-muted/30 text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <ArrowRightLeft className="h-3.5 w-3.5" />
                    Coach Transfers ({result.transfers!.length})
                  </div>
                  <div className="max-h-40 overflow-y-auto divide-y divide-border/50 text-xs">
                    {result.transfers!.map((t) => (
                      <div key={`${t.id}-${t.to}`} className="px-3.5 py-1.5 flex items-center justify-between gap-2">
                        <span className="font-semibold truncate">
                          {t.name} {t.memberId ? <span className="text-muted-foreground font-mono">#{t.memberId}</span> : null}
                        </span>
                        <span className="text-[11px] whitespace-nowrap">
                          <span className="text-muted-foreground">{t.from}</span> → <strong className="text-emerald-400">{t.to}</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(result.unmatched || []).length > 0 && (
                <div className="rounded-xl border border-rose-500/30 overflow-hidden">
                  <div className="px-3.5 py-2 bg-rose-500/10 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-rose-400">
                      Unmatched Rows ({result.unmatched!.length})
                    </span>
                    <Button type="button" size="sm" variant="outline" onClick={handleCopyUnmatched} className="h-7 text-[10px] font-bold">
                      <Copy className="h-3 w-3 mr-1" /> Copy CSV
                    </Button>
                  </div>
                  <div className="max-h-48 overflow-y-auto divide-y divide-border/50 text-xs">
                    {result.unmatched!.map((u, idx) => (
                      <div key={`${u.memberId || u.name}-${idx}`} className="px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">
                          {u.name} {u.memberId ? <span className="text-muted-foreground font-mono">#{u.memberId}</span> : null}
                        </span>
                        <span className="text-[11px] text-muted-foreground font-mono">
                          {u.phone || 'no phone'} · Coach: {u.coachName}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

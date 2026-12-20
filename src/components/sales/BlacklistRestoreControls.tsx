import React, { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { Check, Clock, Loader2, RotateCcw, ShieldCheck, Undo2, X } from 'lucide-react';
import { toast } from 'sonner';
import { db } from '../../firebase';
import type { Client, User } from '../../types';
import {
  BLACKLIST_RESTORE_REQUESTS_COLLECTION,
  canApproveBlacklistRestore,
  isWithinMisclickWindow,
  sortRestoreRequests,
  type BlacklistRestoreRequest,
} from '../../utils/blacklistRestore';
import {
  approveBlacklistRestore,
  directRestoreFromBlacklist,
  rejectBlacklistRestore,
  requestBlacklistRestore,
} from '../../services/blacklistRestoreService';
import { safeFormatDate } from '../../utils/dateUtils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

/**
 * Per-client restore action. Approvers restore directly; everyone else gets
 * "Undo (misclick)" within 15 min of blacklisting, otherwise "Request restore" + reason.
 */
export const BlacklistRestoreButton: React.FC<{
  client: Client;
  currentUser: User | null;
  size?: 'xs' | 'sm';
  onDone?: () => void;
}> = ({ client, currentUser, size = 'xs', onDone }) => {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [, setTick] = useState(0);
  const c = client as any;
  const isApprover = canApproveBlacklistRestore(currentUser);
  const misclick = isWithinMisclickWindow(c.blacklistedAt);

  // Re-render so the Undo button disappears once the 15-minute window closes.
  useEffect(() => {
    if (!misclick) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, [misclick]);

  const cls = size === 'xs' ? 'h-7 px-2 text-[11px] gap-1' : 'h-8 px-2.5 text-xs gap-1';

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      setOpen(false);
      setReason('');
      onDone?.();
    } catch (err: any) {
      toast.error(err?.message || 'Restore action failed');
    } finally {
      setBusy(false);
    }
  };

  if (isApprover) {
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => {
          const note = window.prompt(`Restore ${client.name || 'this client'} from Black-List?\nOptional note:`, '');
          if (note === null) return;
          void run(() => directRestoreFromBlacklist(client, currentUser, note), `${client.name || 'Client'} restored.`);
        }}
        className={`${cls} font-bold border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10`}
      >
        {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />} Restore
      </Button>
    );
  }

  if (c.pendingRestoreRequestId) {
    return (
      <Badge variant="outline" className="text-[10px] gap-1 border-amber-500/40 text-amber-400">
        <Clock className="h-3 w-3" /> Restore pending approval
      </Badge>
    );
  }

  if (misclick) {
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => void run(() => requestBlacklistRestore(client, currentUser, 'Misclick undo'), 'Undo request sent (high priority).')}
        className={`${cls} font-bold border-amber-500/40 text-amber-400 hover:bg-amber-500/10`}
      >
        {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Undo2 className="h-3 w-3" />} Undo (misclick)
      </Button>
    );
  }

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => setOpen((v) => !v)}
        className={`${cls} font-bold border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10`}
      >
        <RotateCcw className="h-3 w-3" /> Request restore
      </Button>
      {open && (
        <span className="flex flex-col gap-1 w-64 text-left">
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason for restore (required)"
            aria-label="Restore reason"
            rows={2}
            className="w-full rounded border border-border bg-background p-1.5 text-xs"
          />
          <Button
            type="button"
            size="sm"
            disabled={busy || reason.trim().length < 3}
            onClick={() => void run(() => requestBlacklistRestore(client, currentUser, reason), 'Restore request sent for approval.')}
            className="h-7 text-[11px]"
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Submit request'}
          </Button>
        </span>
      )}
    </span>
  );
};

/** Pending restore approvals (approvers only). Misclick requests are listed first. */
export const BlacklistRestoreApprovals: React.FC<{
  currentUser: User | null;
  clients: Client[];
  onChanged?: () => void;
}> = ({ currentUser, clients, onChanged }) => {
  const isApprover = canApproveBlacklistRestore(currentUser);
  const [rows, setRows] = useState<BlacklistRestoreRequest[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!isApprover) return;
    const q = query(collection(db, BLACKLIST_RESTORE_REQUESTS_COLLECTION), where('status', '==', 'pending'));
    return onSnapshot(
      q,
      (snap) => setRows(snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }))),
      () => setRows([])
    );
  }, [isApprover]);

  const sorted = useMemo(() => sortRestoreRequests(rows.filter((r) => r.status === 'pending')), [rows]);
  if (!isApprover || sorted.length === 0) return null;

  const decide = async (r: BlacklistRestoreRequest, approve: boolean) => {
    setBusyId(r.id);
    try {
      const note = notes[r.id] || '';
      if (approve) {
        const client = clients.find((c) => c.id === r.clientId) || ({ id: r.clientId, name: r.clientName } as any);
        await approveBlacklistRestore(r, client, currentUser, note);
        toast.success(`Restored ${r.clientName}.`);
      } else {
        await rejectBlacklistRestore(r, currentUser, note);
        toast.success(`Rejected restore for ${r.clientName}.`);
      }
      onChanged?.();
    } catch (err: any) {
      toast.error(err?.message || 'Decision failed');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card className="border-amber-500/30">
      <CardContent className="p-3 space-y-2">
        <div className="flex items-center gap-2 text-sm font-bold">
          <ShieldCheck className="h-4 w-4 text-amber-400" /> Restore Approvals
          <Badge variant="outline" className="text-[10px]">{sorted.length} pending</Badge>
        </div>
        {sorted.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center gap-2 rounded border border-border p-2 text-xs">
            {r.type === 'misclick' ? (
              <Badge className="bg-rose-500/15 text-rose-400 border-rose-500/40 text-[10px]">MISCLICK · HIGH</Badge>
            ) : (
              <Badge variant="outline" className="text-[10px]">Standard</Badge>
            )}
            <span className="font-bold">{r.clientName || r.clientId}</span>
            {r.memberId && <span className="font-mono text-muted-foreground">#{r.memberId}</span>}
            <span className="text-muted-foreground">
              by {r.requestedBy?.name || '—'} · {r.requestedAt ? safeFormatDate(r.requestedAt, 'MMM d, HH:mm') : '—'}
            </span>
            <span className="flex-1 min-w-[160px] italic">“{r.reason}”</span>
            <input
              value={notes[r.id] || ''}
              onChange={(e) => setNotes((p) => ({ ...p, [r.id]: e.target.value }))}
              placeholder="Decision note (optional)"
              aria-label="Decision note"
              className="h-7 w-44 rounded border border-border bg-background px-2 text-xs"
            />
            <Button type="button" size="sm" disabled={busyId === r.id} onClick={() => void decide(r, true)} className="h-7 px-2 text-[11px] gap-1 bg-emerald-600 hover:bg-emerald-700">
              <Check className="h-3 w-3" /> Approve
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busyId === r.id} onClick={() => void decide(r, false)} className="h-7 px-2 text-[11px] gap-1 border-rose-500/40 text-rose-400">
              <X className="h-3 w-3" /> Reject
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
};

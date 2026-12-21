import React, { useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { Ban } from 'lucide-react';
import { toast } from 'sonner';
import { db } from '../firebase';
import { useAppContext } from '../context';
import type { Client, User } from '../types';
import { BLACKLIST_REP_ID, BLACKLIST_REP_NAME, isClientBlacklisted } from '../utils/blacklist';
import { blacklistClientsD1, isD1AdapterActive } from '../lib/d1FirestoreAdapter';
import { addAuditLog } from '../services/auditService';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

const QUICK_REASONS = [
  'No-Show / Misconduct',
  'Do Not Contact',
  'Unpaid Balance',
  'Duplicate / Fake',
  'Wrong Number',
  'Other',
];

export async function applyBlacklistToClients(params: {
  clientIds: string[];
  clientNames?: string[];
  reason: string;
  currentUser?: User | null;
  updateClient?: (id: string, updates: Partial<Client>) => Promise<unknown> | void;
}): Promise<number> {
  const uniqueIds = Array.from(new Set((params.clientIds || []).map((id) => String(id || '').trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return 0;

  const cleanReason = String(params.reason || '').trim() || 'Blacklisted by staff';
  const nowIso = new Date().toISOString();
  const actorName = String(params.currentUser?.name || params.currentUser?.email || 'Staff').trim();
  const actorId = String(params.currentUser?.id || (params.currentUser as any)?.uid || '').trim();

  const patch: Record<string, any> = {
    isBlacklisted: true,
    blacklisted: true,
    outOfSelection: true,
    blacklistedAt: nowIso,
    blacklistedBy: actorName,
    blacklistedById: actorId,
    blacklistReason: cleanReason,
    blacklistedReason: cleanReason,
    assignedTo: BLACKLIST_REP_ID,
    salesName: BLACKLIST_REP_NAME,
    salesRep: BLACKLIST_REP_ID,
    updatedAt: nowIso,
  };

  if (isD1AdapterActive()) {
    await blacklistClientsD1({
      clientIds: uniqueIds,
      blacklisted: true,
      reason: cleanReason,
    });
  }

  for (const cid of uniqueIds) {
    try {
      if (params.updateClient) {
        await params.updateClient(cid, patch as Partial<Client>);
      } else {
        await updateDoc(doc(db, 'clients', cid), patch);
      }
    } catch {
      // Fallback direct Firestore/adapter patch so local state mirrors server state
      await updateDoc(doc(db, 'clients', cid), patch).catch(() => {});
    }
  }

  const label =
    uniqueIds.length === 1
      ? params.clientNames?.[0] || uniqueIds[0]
      : `${uniqueIds.length} records`;

  void addAuditLog(
    'UPDATE',
    'CLIENT',
    uniqueIds[0]!,
    `Blacklisted ${label}: ${cleanReason}`,
    actorName,
    { reason: cleanReason, count: uniqueIds.length }
  ).catch(() => {});

  return uniqueIds.length;
}

interface BlacklistQuickButtonProps {
  client: Partial<Client> & { id: string; name?: string };
  compact?: boolean;
  size?: 'xs' | 'sm';
  className?: string;
  onBlacklisted?: () => void;
}

export const BlacklistQuickButton: React.FC<BlacklistQuickButtonProps> = ({
  client,
  compact = false,
  size = 'xs',
  className = '',
  onBlacklisted,
}) => {
  const { currentUser, updateClient } = useAppContext();
  const [open, setOpen] = useState(false);
  const [selectedReason, setSelectedReason] = useState(QUICK_REASONS[0]!);
  const [customNote, setCustomNote] = useState('');
  const [saving, setSaving] = useState(false);

  if (!client?.id) return null;

  if (isClientBlacklisted(client)) {
    return (
      <Badge
        variant="outline"
        className={`border-rose-500/40 bg-rose-500/15 text-rose-600 dark:text-rose-300 font-bold uppercase tracking-wider shrink-0 ${
          compact ? 'text-[9px] px-1.5 py-0 h-5' : 'text-[10px] px-2 py-0.5'
        } ${className}`}
        title="This record is on the Black-List. Restore requires GM / CEO approval."
      >
        <Ban className="h-2.5 w-2.5 mr-1" />
        Blacklisted
      </Badge>
    );
  }

  const handleConfirm = async () => {
    const finalReason =
      selectedReason === 'Other'
        ? customNote.trim() || 'Other'
        : customNote.trim()
        ? `${selectedReason} — ${customNote.trim()}`
        : selectedReason;
    setSaving(true);
    try {
      await applyBlacklistToClients({
        clientIds: [client.id],
        clientNames: [client.name || client.id],
        reason: finalReason,
        currentUser,
        updateClient,
      });
      toast.success(`${client.name || 'Record'} added to Black-List`);
      setOpen(false);
      setCustomNote('');
      onBlacklisted?.();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to blacklist record');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-compact={compact ? 'true' : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title={`Blacklist ${client.name || 'this person'}`}
        aria-label={`Blacklist ${client.name || 'this person'}`}
        className={`border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-300 font-semibold shrink-0 ${
          compact
            ? 'h-7 px-2 text-[10px]'
            : size === 'sm'
            ? 'h-8 px-2.5 text-xs'
            : 'h-7 px-2 text-[11px]'
        } ${className}`}
      >
        <Ban className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5 mr-1'} />
        {!compact && 'Blacklist'}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="max-w-md rounded-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-rose-500">
              <Ban className="h-5 w-5" /> Blacklist {client.name || 'Record'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              This moves the record to the Black-List immediately. Restoring later requires General Manager / CEO approval.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Reason</Label>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setSelectedReason(r)}
                    className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold transition-colors cursor-pointer ${
                      selectedReason === r
                        ? 'bg-rose-500 text-white border-rose-500'
                        : 'border-border bg-muted/40 text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Additional Note (optional)</Label>
              <Input
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder="Add brief context..."
                className="text-xs"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={saving}
              onClick={handleConfirm}
              className="font-bold"
            >
              {saving ? 'Blacklisting...' : 'Confirm Blacklist'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

interface BulkBlacklistButtonProps {
  selectedIds: string[];
  selectedClients?: Array<Partial<Client> & { id: string; name?: string }>;
  onCompleted?: () => void;
  className?: string;
}

export const BulkBlacklistButton: React.FC<BulkBlacklistButtonProps> = ({
  selectedIds,
  selectedClients = [],
  onCompleted,
  className = '',
}) => {
  const { currentUser, updateClient } = useAppContext();
  const [open, setOpen] = useState(false);
  const [selectedReason, setSelectedReason] = useState(QUICK_REASONS[0]!);
  const [customNote, setCustomNote] = useState('');
  const [saving, setSaving] = useState(false);

  if (!selectedIds || selectedIds.length === 0) return null;

  const handleConfirm = async () => {
    const finalReason =
      selectedReason === 'Other'
        ? customNote.trim() || 'Other'
        : customNote.trim()
        ? `${selectedReason} — ${customNote.trim()}`
        : selectedReason;
    setSaving(true);
    try {
      const count = await applyBlacklistToClients({
        clientIds: selectedIds,
        clientNames: selectedClients.map((c) => c.name || c.id),
        reason: finalReason,
        currentUser,
        updateClient,
      });
      toast.success(`Blacklisted ${count} selected record${count === 1 ? '' : 's'}`);
      setOpen(false);
      setCustomNote('');
      onCompleted?.();
    } catch (err: any) {
      toast.error(err?.message || 'Bulk blacklist failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="destructive"
        size="sm"
        onClick={() => setOpen(true)}
        className={`h-8 text-xs font-bold gap-1.5 ${className}`}
      >
        <Ban className="h-3.5 w-3.5" />
        Bulk Blacklist ({selectedIds.length})
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-rose-500">
              <Ban className="h-5 w-5" /> Bulk Blacklist ({selectedIds.length})
            </DialogTitle>
            <DialogDescription className="text-xs">
              All {selectedIds.length} selected records will be moved to the Black-List. Restoring any record later requires GM / CEO approval.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Reason for Blacklisting</Label>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setSelectedReason(r)}
                    className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold transition-colors cursor-pointer ${
                      selectedReason === r
                        ? 'bg-rose-500 text-white border-rose-500'
                        : 'border-border bg-muted/40 text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Additional Note (optional)</Label>
              <Input
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder="Add brief context..."
                className="text-xs"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={saving}
              onClick={handleConfirm}
              className="font-bold"
            >
              {saving ? 'Blacklisting...' : `Blacklist ${selectedIds.length} Records`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

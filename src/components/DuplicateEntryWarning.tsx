import React from 'react';
import { AlertTriangle, Ban, ExternalLink, ShieldAlert } from 'lucide-react';
import { addDoc, collection } from 'firebase/firestore';
import { db } from '../firebase';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { DuplicateMatchItem } from '../utils/duplicateEntryValidation';

export type DuplicateOverrideMode =
  | 'hard_block'
  | 'payment_reason'
  | 'shared_number'
  | 'warn_with_reason'
  | 'warn_only';

export function isDuplicateGateSatisfied(params: {
  matches: DuplicateMatchItem[];
  overrideMode: DuplicateOverrideMode;
  overrideReason?: string;
  sharedNumberConfirmed?: boolean;
}): boolean {
  const { matches, overrideMode, overrideReason = '', sharedNumberConfirmed = false } = params;
  if (!matches || matches.length === 0) return true;
  const hasBlock = matches.some((m) => m.severity === 'block');
  if (!hasBlock) {
    if (overrideMode === 'warn_only') return true;
    return overrideReason.trim().length > 0 || overrideMode === 'shared_number' || overrideMode === 'payment_reason';
  }
  switch (overrideMode) {
    case 'hard_block':
      return false;
    case 'payment_reason':
      return ['installment', 'correction', 'second_package'].includes(overrideReason.trim().toLowerCase());
    case 'shared_number':
      return Boolean(sharedNumberConfirmed) && overrideReason.trim().length > 0;
    case 'warn_with_reason':
      return overrideReason.trim().length > 0;
    case 'warn_only':
      return true;
    default:
      return false;
  }
}

export async function logDuplicateOverrideAudit(params: {
  entityType: DuplicateMatchItem['entityType'];
  entityId: string;
  staffId?: string;
  staffName?: string;
  reason: string;
  note?: string;
  matches: DuplicateMatchItem[];
}): Promise<void> {
  if (!params.matches || params.matches.length === 0) return;
  try {
    await addDoc(collection(db, 'auditLogs'), {
      action: 'DUPLICATE_OVERRIDE',
      category: params.entityType.toUpperCase(),
      entityType: params.entityType,
      entityId: params.entityId,
      userId: params.staffId || '',
      user: params.staffName || 'Staff',
      reason: params.reason,
      note: params.note || '',
      matchedRecords: params.matches.map((m) => ({
        id: m.id,
        entityType: m.entityType,
        rule: m.rule,
        title: m.title,
        where: m.where,
        when: m.when,
        byWhom: m.byWhom,
      })),
      details: `Duplicate override (${params.reason}) on ${params.entityType} ${params.entityId}: matched ${params.matches
        .map((m) => `${m.where} [${m.rule}]`)
        .join('; ')}${params.note ? ` — ${params.note}` : ''}`,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.warn('[DuplicateEntryWarning] Audit log write failed:', err);
  }
}

interface DuplicateEntryWarningProps {
  matches: DuplicateMatchItem[];
  overrideMode: DuplicateOverrideMode;
  overrideReason?: string;
  onOverrideReasonChange?: (value: string) => void;
  overrideNote?: string;
  onOverrideNoteChange?: (value: string) => void;
  sharedNumberConfirmed?: boolean;
  onSharedNumberConfirmedChange?: (checked: boolean) => void;
  onOpenExisting?: (match: DuplicateMatchItem) => void;
  className?: string;
}

export const DuplicateEntryWarning: React.FC<DuplicateEntryWarningProps> = ({
  matches,
  overrideMode,
  overrideReason = '',
  onOverrideReasonChange,
  overrideNote = '',
  onOverrideNoteChange,
  sharedNumberConfirmed = false,
  onSharedNumberConfirmedChange,
  onOpenExisting,
  className = '',
}) => {
  if (!matches || matches.length === 0) return null;

  const hasBlock = matches.some((m) => m.severity === 'block');
  const isHardBlocked = hasBlock && overrideMode === 'hard_block';
  const gateOpen = isDuplicateGateSatisfied({
    matches,
    overrideMode,
    overrideReason,
    sharedNumberConfirmed,
  });

  const containerCls = hasBlock
    ? 'border-destructive/50 bg-destructive/10 text-foreground'
    : 'border-amber-500/45 bg-amber-500/10 text-foreground';
  const headerCls = hasBlock
    ? 'text-destructive'
    : 'text-amber-700 dark:text-amber-300';

  return (
    <div className={`rounded-xl border p-3 text-xs space-y-2.5 ${containerCls} ${className}`} role="alert">
      <div className={`flex items-center gap-1.5 font-bold ${headerCls}`}>
        {isHardBlocked ? (
          <Ban className="h-4 w-4 shrink-0" />
        ) : hasBlock ? (
          <ShieldAlert className="h-4 w-4 shrink-0" />
        ) : (
          <AlertTriangle className="h-4 w-4 shrink-0" />
        )}
        <span>
          {isHardBlocked
            ? `Blocked — Duplicate / Conflict Detected (${matches.length})`
            : hasBlock
              ? `Duplicate Match Found (${matches.length}) — Override Reason Required`
              : `Possible Duplicate Warning (${matches.length})`}
        </span>
      </div>

      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
        {matches.map((m) => (
          <div
            key={`${m.entityType}-${m.id}-${m.rule}`}
            className="flex items-start justify-between gap-2 rounded-lg border border-border/60 bg-background/90 px-2.5 py-2"
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-bold text-foreground truncate">{m.title}</span>
                <Badge
                  variant={m.severity === 'block' ? 'destructive' : 'secondary'}
                  className="text-[10px] px-1.5 py-0 h-4"
                >
                  {m.rule}
                </Badge>
              </div>
              <div className="text-[11px] text-muted-foreground leading-snug">
                <span className="font-medium text-foreground/85">{m.where}</span>
                {' · '}
                <span>{m.when}</span>
                {' · '}
                <span>By: {m.byWhom}</span>
              </div>
              {m.details ? (
                <div className="text-[11px] text-muted-foreground">{m.details}</div>
              ) : null}
            </div>
            {onOpenExisting ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[11px] shrink-0"
                onClick={() => onOpenExisting(m)}
              >
                <ExternalLink className="h-3 w-3 mr-1" />
                Open
              </Button>
            ) : null}
          </div>
        ))}
      </div>

      {/* Override Controls */}
      {hasBlock && overrideMode === 'payment_reason' && (
        <div className="pt-1 border-t border-border/50 grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label className="text-[11px] font-bold">Reason to save anyway *</Label>
            <select
              value={overrideReason}
              onChange={(e) => onOverrideReasonChange?.(e.target.value)}
              className="w-full h-8 rounded-md border bg-background px-2 text-xs font-medium"
            >
              <option value="">Select reason (required)...</option>
              <option value="installment">Installment payment</option>
              <option value="correction">Correction / adjustment</option>
              <option value="second_package">Second package purchase</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-[11px] font-medium">Note (optional)</Label>
            <Input
              value={overrideNote}
              onChange={(e) => onOverrideNoteChange?.(e.target.value)}
              placeholder="Audit trail note..."
              className="h-8 text-xs"
            />
          </div>
        </div>
      )}

      {hasBlock && overrideMode === 'shared_number' && (
        <div className="pt-1 border-t border-border/50 space-y-2">
          <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={sharedNumberConfirmed}
              onChange={(e) => onSharedNumberConfirmedChange?.(e.target.checked)}
              className="rounded border-border"
            />
            <span>Shared number (e.g., sibling, parent, or spouse sharing this phone)</span>
          </label>
          {sharedNumberConfirmed && (
            <Input
              value={overrideReason}
              onChange={(e) => onOverrideReasonChange?.(e.target.value)}
              placeholder="Reason required (e.g. Sibling of existing member)..."
              className="h-8 text-xs bg-background"
            />
          )}
        </div>
      )}

      {overrideMode === 'warn_with_reason' && (
        <div className="pt-1 border-t border-border/50 space-y-1">
          <Label className="text-[11px] font-bold">Override reason (logged to audit trail) *</Label>
          <Input
            value={overrideReason}
            onChange={(e) => onOverrideReasonChange?.(e.target.value)}
            placeholder="Explain why this entry is not a duplicate..."
            className="h-8 text-xs bg-background"
          />
        </div>
      )}

      {!isHardBlocked && overrideMode !== 'warn_only' && (
        <div className="text-[10px] text-muted-foreground">
          {gateOpen
            ? 'Override ready — saving will write a permanent entry to the Audit Log.'
            : 'Saving is blocked until the required reason is provided above.'}
        </div>
      )}
    </div>
  );
};

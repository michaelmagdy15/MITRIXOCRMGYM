import React, { useEffect, useMemo, useState } from 'react';
import type { Client } from '../types';
import {
  checkDuplicateMemberOrLead,
  type DuplicateMatchItem,
} from '../utils/duplicateEntryValidation';
import { isD1AdapterActive, searchClientsFastD1 } from '../lib/d1FirestoreAdapter';
import {
  DuplicateEntryWarning,
  type DuplicateOverrideMode,
} from './DuplicateEntryWarning';

interface DuplicateMemberBannerProps {
  phone?: string;
  nationalId?: string;
  email?: string;
  name?: string;
  excludeClientId?: string;
  clients: Client[];
  mode?: 'member' | 'lead';
  overrideMode?: DuplicateOverrideMode;
  overrideReason?: string;
  onOverrideReasonChange?: (value: string) => void;
  sharedNumberConfirmed?: boolean;
  onSharedNumberConfirmedChange?: (checked: boolean) => void;
  onMatchesChange?: (matches: DuplicateMatchItem[]) => void;
  onOpenExisting?: (clientId: string) => void;
}

export const DuplicateMemberBanner: React.FC<DuplicateMemberBannerProps> = ({
  phone,
  nationalId,
  email,
  name,
  excludeClientId,
  clients,
  mode = 'member',
  overrideMode = 'warn_only',
  overrideReason = '',
  onOverrideReasonChange,
  sharedNumberConfirmed = false,
  onSharedNumberConfirmedChange,
  onMatchesChange,
  onOpenExisting,
}) => {
  const [remotePool, setRemotePool] = useState<Client[]>([]);

  const lookupQuery = useMemo(() => {
    const phoneDigits = String(phone || '').replace(/\D/g, '');
    if (phoneDigits.length >= 6) return phoneDigits;
    const natDigits = String(nationalId || '').replace(/\D/g, '');
    if (natDigits.length >= 8) return natDigits;
    const cleanEmail = String(email || '').trim();
    if (cleanEmail.includes('@') && cleanEmail.length >= 5) return cleanEmail;
    const cleanName = String(name || '').trim();
    if (cleanName.split(/\s+/).filter(Boolean).length >= 2 && cleanName.length >= 5) return cleanName;
    return '';
  }, [phone, nationalId, email, name]);

  useEffect(() => {
    if (!lookupQuery || !isD1AdapterActive() || navigator?.onLine === false) {
      setRemotePool([]);
      return;
    }

    let cancelled = false;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = window.setTimeout(async () => {
      try {
        const res = await searchClientsFastD1<Client>(lookupQuery, 'all', 12, controller?.signal);
        if (!cancelled) {
          setRemotePool(res.docs || []);
        }
      } catch {
        if (!cancelled) setRemotePool([]);
      }
    }, 220);

    return () => {
      cancelled = true;
      controller?.abort();
      window.clearTimeout(timer);
    };
  }, [lookupQuery]);

  const matches = useMemo(() => {
    const combinedMap = new Map<string, Client>();
    for (const c of clients || []) {
      if (c?.id) combinedMap.set(c.id, c);
    }
    for (const rc of remotePool) {
      if (rc?.id && !combinedMap.has(rc.id)) combinedMap.set(rc.id, rc);
    }
    return checkDuplicateMemberOrLead(
      { phone, nationalId, email, name, excludeId: excludeClientId },
      Array.from(combinedMap.values()),
      mode
    );
  }, [clients, remotePool, phone, nationalId, email, name, excludeClientId, mode]);

  useEffect(() => {
    onMatchesChange?.(matches);
  }, [matches, onMatchesChange]);

  if (matches.length === 0) return null;

  return (
    <DuplicateEntryWarning
      matches={matches}
      overrideMode={overrideMode}
      overrideReason={overrideReason}
      onOverrideReasonChange={onOverrideReasonChange}
      sharedNumberConfirmed={sharedNumberConfirmed}
      onSharedNumberConfirmedChange={onSharedNumberConfirmedChange}
      onOpenExisting={onOpenExisting ? (m) => onOpenExisting(m.id) : undefined}
    />
  );
};

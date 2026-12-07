import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ExternalLink } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { Client } from '../types';
import { findPotentialDuplicateMembers } from '../utils/duplicateMemberGuard';
import { isD1AdapterActive, searchClientsFastD1 } from '../lib/d1FirestoreAdapter';

interface DuplicateMemberBannerProps {
  phone?: string;
  nationalId?: string;
  email?: string;
  name?: string;
  excludeClientId?: string;
  clients: Client[];
  onOpenExisting?: (clientId: string) => void;
}

export const DuplicateMemberBanner: React.FC<DuplicateMemberBannerProps> = ({
  phone,
  nationalId,
  email,
  name,
  excludeClientId,
  clients,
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
        const res = await searchClientsFastD1<Client>(lookupQuery, 'all', 10, controller?.signal);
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
    return findPotentialDuplicateMembers(
      { phone, nationalId, email, name, excludeClientId },
      Array.from(combinedMap.values()),
      5
    );
  }, [clients, remotePool, phone, nationalId, email, name, excludeClientId]);

  if (matches.length === 0) return null;

  return (
    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs space-y-2">
      <div className="flex items-center gap-1.5 font-bold text-amber-700 dark:text-amber-300">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        <span>Possible Existing Record ({matches.length}) — Check before creating a duplicate</span>
      </div>
      <div className="space-y-1.5 max-h-36 overflow-y-auto">
        {matches.map(({ client: m, reason }) => (
          <div
            key={m.id}
            className="flex items-center justify-between gap-2 bg-background/80 px-2.5 py-1.5 rounded-lg border border-amber-500/20"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-semibold text-foreground truncate">{m.name || 'Unnamed'}</span>
                {m.memberId ? (
                  <Badge variant="outline" className="text-[10px] px-1 py-0 h-4 font-mono">
                    #{m.memberId}
                  </Badge>
                ) : null}
                <Badge
                  variant="secondary"
                  className="text-[10px] px-1.5 py-0 h-4 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                >
                  {reason}
                </Badge>
              </div>
              <div className="text-[11px] text-muted-foreground truncate">
                {m.status || 'Unknown'} {m.phone ? `• ${m.phone}` : ''}
              </div>
            </div>
            {onOpenExisting && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[11px] shrink-0 border-amber-500/40 hover:bg-amber-500/15"
                onClick={() => onOpenExisting(m.id)}
              >
                <ExternalLink className="h-3 w-3 mr-1" />
                Open
              </Button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

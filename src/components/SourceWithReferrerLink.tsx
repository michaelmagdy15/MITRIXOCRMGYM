import React, { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { useAppContext } from '../context';
import type { Client } from '../types';
import { isD1AdapterActive, searchClientsFastD1 } from '../lib/d1FirestoreAdapter';
import { getAttributionSourceKind, resolveReferrerClient } from '../utils/referralLinkHelpers';

interface SourceWithReferrerLinkProps {
  client: Partial<Client> & Record<string, any>;
  allClients?: Client[];
  sourceOverride?: string;
  onOpenMember?: (clientId: string) => void;
  compact?: boolean;
  className?: string;
}

export const SourceWithReferrerLink: React.FC<SourceWithReferrerLinkProps> = ({
  client,
  allClients,
  sourceOverride,
  onOpenMember,
  compact = false,
  className = '',
}) => {
  const { allClients: ctxAllClients, clients: ctxClients, setActiveTab, setActiveClientId } = useAppContext();
  const [lookingUp, setLookingUp] = useState(false);

  const pool =
    allClients && allClients.length > 0
      ? allClients
      : ctxAllClients && ctxAllClients.length > 0
      ? ctxAllClients
      : ctxClients || [];

  const sourceKind = getAttributionSourceKind(client, sourceOverride);
  const rawLabel =
    sourceOverride ||
    client?.source ||
    (client as any)?.comeFromType ||
    (client as any)?.comeFrom ||
    (sourceKind === 'invitation' ? 'Invitation' : sourceKind === 'referral' ? 'Referral' : '');

  const referrerInfo = resolveReferrerClient(client as Client, pool);

  if (!rawLabel && !referrerInfo.referrerLabel) {
    return null;
  }

  const navigateTo = (id: string) => {
    if (onOpenMember) {
      onOpenMember(id);
    } else {
      setActiveTab('clients');
      setActiveClientId(id);
    }
  };

  const handleOpenReferrer = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (referrerInfo.referrerClientId) {
      navigateTo(referrerInfo.referrerClientId);
      return;
    }
    const query = referrerInfo.referrerMemberId || referrerInfo.referrerLabel;
    if (!query || !isD1AdapterActive()) return;
    setLookingUp(true);
    try {
      const res = await searchClientsFastD1<Client>(query, 'all', 3);
      const found = res.docs.find((d) => d.id && d.id !== client.id);
      if (found?.id) {
        navigateTo(found.id);
      } else {
        toast.info(`Could not locate member profile for "${query}"`);
      }
    } catch {
      toast.error('Failed to look up referring member');
    } finally {
      setLookingUp(false);
    }
  };

  const showLink = Boolean(
    referrerInfo.referrerLabel &&
      (sourceKind === 'referral' || sourceKind === 'invitation' || referrerInfo.referrerClientId)
  );
  const prefixLabel = sourceKind === 'invitation' ? 'Invited by' : 'by';

  return (
    <span className={`inline-flex items-center flex-wrap gap-1.5 ${className}`}>
      {rawLabel && (
        <span className={`${compact ? 'text-[10px]' : 'text-xs'} font-semibold text-foreground/85`}>
          {rawLabel}
        </span>
      )}
      {showLink && (
        <button
          type="button"
          onClick={handleOpenReferrer}
          disabled={lookingUp}
          title={`Open member profile: ${referrerInfo.referrerLabel}${referrerInfo.referrerMemberId ? ` (#${referrerInfo.referrerMemberId})` : ''}`}
          className={`inline-flex items-center gap-1 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40 font-bold underline decoration-emerald-500/60 underline-offset-2 transition-colors cursor-pointer ${
            compact ? 'px-1.5 py-0 text-[10px] leading-4' : 'px-2 py-0.5 text-[11px]'
          }`}
        >
          <span>
            {lookingUp ? 'Opening...' : `${prefixLabel} ${referrerInfo.referrerLabel}`}
            {!lookingUp && referrerInfo.referrerMemberId ? ` (#${referrerInfo.referrerMemberId})` : ''}
          </span>
          <ExternalLink className={compact ? 'h-2.5 w-2.5 shrink-0' : 'h-3 w-3 shrink-0'} />
        </button>
      )}
    </span>
  );
};

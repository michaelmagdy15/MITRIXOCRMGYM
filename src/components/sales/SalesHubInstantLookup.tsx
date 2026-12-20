import React, { useState } from 'react';
import {
  Ban,
  Footprints,
  Loader2,
  Plus,
  Search,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import type { Client } from '../../types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isD1AdapterActive, searchClientsFastD1 } from '../../lib/d1FirestoreAdapter';
import { isClientBlacklisted } from '../../utils/blacklist';
import { safeFormatDate } from '../../utils/dateUtils';
import { evaluateLeadFollowUpExpiry } from '../../utils/salesManualEngine';
import { resolveUserDisplay } from '../../utils/resolveUserDisplay';
import { buildMemberProfileHref, handleSpaAnchorClick } from '../../utils/memberLink';
import { maskEgyptianPhone } from '../../utils/phoneSimilarity';
import { isOwnedByAnotherSalesRep } from '../../utils/permissions';
import type { User } from '../../types';

interface SalesHubInstantLookupProps {
  localPool: Client[];
  users: any[];
  currentUser?: User | null;
  canSeeAllSalesNumbers?: boolean;
  onOpenCopilot: (lead: Client) => void;
  onOpenTour: (lead: Client) => void;
  onOpenProfile: (clientId: string) => void;
  onOpenNewLead?: () => void;
}

export const SalesHubInstantLookup: React.FC<SalesHubInstantLookupProps> = ({
  localPool,
  users,
  currentUser,
  canSeeAllSalesNumbers = true,
  onOpenCopilot,
  onOpenTour,
  onOpenProfile,
  onOpenNewLead,
}) => {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<Client[] | null>(null);

  const runLookup = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = query.trim();
    if (!q) {
      setResults(null);
      return;
    }

    setLoading(true);
    try {
      const qLower = q.toLowerCase();
      const qDigits = q.replace(/\D/g, '');
      const map = new Map<string, Client>();

      for (const c of localPool || []) {
        if (!c?.id || c.isDeleted || (c as any).mergedInto) continue;
        const phoneDigits = String(c.phone || '').replace(/\D/g, '');
        const match =
          String(c.name || '').toLowerCase().includes(qLower) ||
          String(c.memberId || '').toLowerCase() === qLower ||
          String(c.leadId || '').toLowerCase() === qLower ||
          (qDigits.length >= 4 && phoneDigits.includes(qDigits));
        if (match) map.set(c.id, c);
        if (map.size >= 8) break;
      }

      if (isD1AdapterActive()) {
        const res = await searchClientsFastD1<Client>(q, 'all', 8);
        for (const doc of res.docs || []) {
          if (doc?.id && !map.has(doc.id)) {
            map.set(doc.id, doc);
          }
        }
      }

      setResults(Array.from(map.values()).slice(0, 8));
    } catch {
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative rounded-xl border border-border/80 bg-muted/25 p-2.5 space-y-2">
      <form onSubmit={runLookup} className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="h-3.5 w-3.5 text-amber-400 absolute left-3 top-2.5" />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!e.target.value.trim()) setResults(null);
            }}
            placeholder="Instant Floor Check across 32K+ accounts: phone, name, or ID..."
            className="h-9 pl-8 pr-8 text-xs bg-background"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setResults(null);
              }}
              className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <Button type="submit" size="sm" disabled={loading || !query.trim()} className="h-9 text-xs font-bold gap-1.5">
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
          Check Floor / Dups
        </Button>
      </form>

      {results !== null && (
        <div className="rounded-lg border border-border bg-background/95 p-2.5 space-y-2">
          {results.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground px-1">
              <span>No existing record found for &ldquo;{query}&rdquo; — safe to register!</span>
              {onOpenNewLead && (
                <Button type="button" size="sm" onClick={onOpenNewLead} className="h-7 text-xs font-bold gap-1">
                  <Plus className="h-3 w-3" /> Register Walk-In / Lead
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              {results.map((item) => {
                const blacklisted = isClientBlacklisted(item);
                const oos = Boolean((item as any).outOfSelection);
                const expiry = evaluateLeadFollowUpExpiry(item);
                const owner =
                  resolveUserDisplay(item.assignedTo || item.salesName || item.salesRep, users) ||
                  item.salesName ||
                  'Unassigned';
                const statusLower = String(item.status || '').toLowerCase();
                const lockedToOtherRep =
                  !canSeeAllSalesNumbers &&
                  !blacklisted &&
                  !expiry.isOwnershipExpired &&
                  isOwnedByAnotherSalesRep(item, currentUser);
                const visiblePhone = lockedToOtherRep
                  ? maskEgyptianPhone(item.phone || '')
                  : item.phone;

                return (
                  <div
                    key={item.id}
                    className={`rounded-lg border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
                      blacklisted || oos
                        ? 'border-red-500/60 bg-red-500/10'
                        : lockedToOtherRep
                        ? 'border-amber-500/45 bg-amber-500/5'
                        : 'border-border/70 bg-muted/20'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      {lockedToOtherRep ? (
                        <span className="font-extrabold text-foreground">{item.name || 'Unnamed'}</span>
                      ) : (
                        <a
                          href={buildMemberProfileHref(item.id)}
                          onClick={(e) => handleSpaAnchorClick(e, () => onOpenProfile(item.id))}
                          title="Open profile (Ctrl+Click for new tab)"
                          className="font-extrabold text-foreground hover:underline no-underline"
                        >
                          {item.name || 'Unnamed'}
                        </a>
                      )}
                      <span className="font-mono text-muted-foreground">{visiblePhone}</span>
                      {lockedToOtherRep && (
                        <Badge className="bg-amber-500/20 text-amber-400 border-amber-500/40 text-[10px] font-bold">
                          Owned by {owner} · Number Hidden
                        </Badge>
                      )}
                      {blacklisted ? (
                        <Badge className="bg-red-600 text-white text-[10px] font-black gap-1">
                          <Ban className="h-3 w-3" /> BLACKLISTED
                        </Badge>
                      ) : oos ? (
                        <Badge className="bg-red-500/20 text-red-400 border-red-500/40 text-[10px] font-bold">
                          Out of Selection
                        </Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          className={`text-[10px] font-bold ${
                            statusLower === 'active'
                              ? 'border-emerald-500/50 text-emerald-400'
                              : statusLower === 'expired'
                              ? 'border-orange-500/50 text-orange-400'
                              : 'border-amber-500/50 text-amber-400'
                          }`}
                        >
                          {item.status || 'Lead'}
                        </Badge>
                      )}
                      <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                        <UserCheck className="h-3 w-3" /> Owner: <strong>{owner}</strong>
                      </span>
                      {item.membershipExpiry && !lockedToOtherRep && (
                        <a
                          href={buildMemberProfileHref(item.id)}
                          onClick={(e) => handleSpaAnchorClick(e, () => onOpenProfile(item.id))}
                          title="View membership & expiry (Ctrl+Click for new tab)"
                          className="text-[11px] font-semibold text-amber-400 hover:underline no-underline"
                        >
                          Exp: {safeFormatDate(item.membershipExpiry, 'MMM d, yy')}
                        </a>
                      )}
                      {expiry.status !== 'not_applicable' && (
                        <Badge variant="outline" className="text-[10px]">
                          {expiry.isOwnershipExpired
                            ? `Expired ${expiry.daysSinceLastComment}d (Reassignable)`
                            : expiry.isReferralOrInvitation
                            ? '∞ Referral/Invite'
                            : `${expiry.daysRemaining}d Lock Left`}
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {!blacklisted && !lockedToOtherRep && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => onOpenCopilot(item)}
                            className="h-7 text-[11px] font-bold border-amber-500/40 text-amber-400"
                          >
                            <Sparkles className="h-3 w-3 mr-1" /> Copilot
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => onOpenTour(item)}
                            className="h-7 text-[11px] font-bold border-purple-500/40 text-purple-400"
                          >
                            <Footprints className="h-3 w-3 mr-1" /> Tour
                          </Button>
                        </>
                      )}
                      {!lockedToOtherRep && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => onOpenProfile(item.id)}
                          className="h-7 text-[11px]"
                        >
                          Profile
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Award, Lock, Scan, Search, User as UserIcon, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import type { Client } from '../../types';
import { getPreferredMemberCode } from '../../constants';
import { scoreNameMatch } from '../../utils/fuzzyNameSearch';
import { convertArabicNumerals, matchesPhoneSearch } from '../../utils/phoneUtils';
import { isLegacyAliasOfDifferentMemberId, resolveExactSearchClient } from '../../utils/memberLookup';

interface InzanUnifiedOmniboxProps {
  clients: Client[];
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  onSelectClient: (clientId: string) => void;
  onQuickCheckIn?: (clientId: string) => void;
  onQuickAwardLoyalty?: (clientId: string) => void;
  onQuickLocker?: (clientId: string) => void;
  onSubmitSearch: (q: string) => void;
  canAwardLoyalty?: boolean;
  canCheckIn?: boolean;
  canAccessLockers?: boolean;
  compact?: boolean;
  resetNonce?: number;
}

export default function InzanUnifiedOmnibox({
  clients,
  searchQuery,
  setSearchQuery,
  onSelectClient,
  onQuickCheckIn,
  onQuickAwardLoyalty,
  onQuickLocker,
  onSubmitSearch,
  canAwardLoyalty = true,
  canCheckIn = true,
  canAccessLockers = true,
  compact = false,
  resetNonce = 0,
}: InzanUnifiedOmniboxProps) {
  const [localInput, setLocalInput] = useState(searchQuery);
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [userMovedHighlight, setUserMovedHighlight] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setLocalInput(searchQuery);
    setHighlightedIndex(0);
    setUserMovedHighlight(false);
  }, [searchQuery]);

  useEffect(() => {
    if (resetNonce > 0) {
      setLocalInput('');
      setOpen(false);
      setHighlightedIndex(0);
      setUserMovedHighlight(false);
    }
  }, [resetNonce]);

  const clearLocalAndClose = () => {
    setOpen(false);
    setLocalInput('');
    setHighlightedIndex(0);
    setUserMovedHighlight(false);
  };

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const matches = useMemo(() => {
    const raw = convertArabicNumerals(localInput || '').trim();
    if (!raw) return [];
    const q = raw.toLowerCase();
    const cleanId = q.replace(/^#/, '').trim();
    const compactId = cleanId.replace(/\s|-/g, '');
    const hasLetters = /[a-z\u0600-\u06FF]/i.test(raw);
    const digitsOnly = cleanId.replace(/[^\d]/g, '');
    const scored: Array<{ client: Client; score: number; matchedCodeLen: number }> = [];

    const normField = (val: unknown) => {
      if (val === null || val === undefined || typeof val === 'object') return '';
      const s = convertArabicNumerals(String(val)).replace(/^#/, '').toLowerCase().trim();
      if (!s || s === 'null' || s === 'undefined' || s === '{}' || s.includes('[object object]')) return '';
      return s;
    };

    for (let i = 0; i < clients.length; i++) {
      const c = clients[i];
      if (!c || (c as any).isDeleted || (c as any).mergedInto) continue;
      if (String(c.status || '').toLowerCase().trim() === 'merged') continue;

      const mId = normField(c.memberId);
      const accNum = normField((c as any).accountNumber);
      const leadId = normField((c as any).leadId);
      const bCode = normField(c.barcode);
      const mCode = normField((c as any).memberCode);
      const redId = normField((c as any).redgitsId);
      const cardId = normField((c as any).cardId);
      const pref = normField(getPreferredMemberCode(c));

      const rawSecBarcodes = Array.isArray(c.secondaryBarcodes)
        ? c.secondaryBarcodes.map(normField).filter(Boolean)
        : [];
      const nonLegacySec: string[] = [];
      const legacySec: string[] = [];
      for (const b of rawSecBarcodes) {
        if (isLegacyAliasOfDifferentMemberId(c, b)) legacySec.push(b);
        else nonLegacySec.push(b);
      }

      const idTiers: Array<{ values: string[]; exactScore: number; prefixScore: number; subScore: number }> = [
        { values: [mId].filter(Boolean), exactScore: 1200, prefixScore: 700, subScore: 240 },
        {
          values: [
            bCode && !isLegacyAliasOfDifferentMemberId(c, c.barcode) ? bCode : '',
            pref && !isLegacyAliasOfDifferentMemberId(c, pref) ? pref : '',
          ].filter(Boolean),
          exactScore: 1120,
          prefixScore: 660,
          subScore: 220,
        },
        { values: [accNum, leadId].filter(Boolean), exactScore: 1060, prefixScore: 650, subScore: 210 },
        {
          values: [
            mCode && !isLegacyAliasOfDifferentMemberId(c, (c as any).memberCode) ? mCode : '',
            ...nonLegacySec,
          ].filter(Boolean),
          exactScore: 980,
          prefixScore: 640,
          subScore: 205,
        },
        {
          values: [redId, cardId, bCode, mCode, ...legacySec].filter(Boolean),
          exactScore: 760,
          prefixScore: 450,
          subScore: 170,
        },
      ];

      let bestScore = 0;
      let matchedCodeLen = 9999;
      for (const tier of idTiers) {
        for (const idVal of tier.values) {
          const compactVal = idVal.replace(/\s|-/g, '');
          if (idVal === cleanId || compactVal === compactId) {
            if (tier.exactScore > bestScore) {
              bestScore = tier.exactScore;
              matchedCodeLen = idVal.length;
            }
          } else if (idVal.startsWith(cleanId) || (compactId && compactVal.startsWith(compactId))) {
            if (tier.prefixScore > bestScore) {
              bestScore = tier.prefixScore;
              matchedCodeLen = idVal.length;
            }
          } else if (idVal.includes(cleanId) || (compactId && compactVal.includes(compactId))) {
            if (tier.subScore > bestScore) {
              bestScore = tier.subScore;
              matchedCodeLen = idVal.length;
            }
          }
        }
      }

      if (
        !hasLetters &&
        digitsOnly.length >= 4 &&
        (matchesPhoneSearch(c.phone, q) || matchesPhoneSearch((c as any).mobile, q))
      ) {
        if (350 > bestScore) bestScore = 350;
      }

      const nameStr = String(c.name || '').toLowerCase();
      if (nameStr.includes(q)) {
        const ns = nameStr.startsWith(q) ? 550 : 400;
        if (ns > bestScore) bestScore = ns;
      } else if (q.length >= 3) {
        const nameRes = scoreNameMatch(c.name, q);
        if (nameRes.matched && nameRes.score > bestScore) {
          bestScore = nameRes.score;
        }
      }

      if (bestScore > 0) {
        scored.push({ client: c, score: bestScore, matchedCodeLen });
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const aActive = String(a.client.status || '').toLowerCase() === 'active' ? 1 : 0;
      const bActive = String(b.client.status || '').toLowerCase() === 'active' ? 1 : 0;
      if (bActive !== aActive) return bActive - aActive;
      if (a.matchedCodeLen !== b.matchedCodeLen) return a.matchedCodeLen - b.matchedCodeLen;
      return String(a.client.name || '').localeCompare(String(b.client.name || ''));
    });
    return scored.slice(0, 8).map((x) => x.client);
  }, [clients, localInput]);

  return (
    <div ref={containerRef} className="relative w-full max-w-2xl">
      <div className="relative flex items-center">
        <Search className="h-4 w-4 text-muted-foreground absolute start-3.5 pointer-events-none" />
        <Input
          type="search"
          value={localInput}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            const v = e.target.value;
            setLocalInput(v);
            setOpen(true);
            setHighlightedIndex(0);
            setUserMovedHighlight(false);
            if (!v && searchQuery) {
              setSearchQuery('');
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && matches.length > 0) {
              e.preventDefault();
              setOpen(true);
              setUserMovedHighlight(true);
              setHighlightedIndex((prev) => (prev + 1) % matches.length);
              return;
            }
            if (e.key === 'ArrowUp' && matches.length > 0) {
              e.preventDefault();
              setOpen(true);
              setUserMovedHighlight(true);
              setHighlightedIndex((prev) => (prev - 1 + matches.length) % matches.length);
              return;
            }
            if (e.key === 'Escape') {
              setOpen(false);
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              const q = localInput.trim();
              if (!q) {
                clearLocalAndClose();
                return;
              }
              if (open && userMovedHighlight && matches[highlightedIndex]) {
                const chosen = matches[highlightedIndex]!;
                clearLocalAndClose();
                onSelectClient((chosen as any).mergedInto || chosen.id);
                return;
              }
              const exactClient = resolveExactSearchClient(clients, q);
              if (exactClient) {
                clearLocalAndClose();
                onSelectClient((exactClient as any).mergedInto || exactClient.id);
                return;
              }
              if (open && matches.length === 1 && matches[0]) {
                const sole = matches[0]!;
                clearLocalAndClose();
                onSelectClient((sole as any).mergedInto || sole.id);
                return;
              }
              clearLocalAndClose();
              onSubmitSearch(q);
            }
          }}
          placeholder="Search member by name, phone, ID, or barcode..."
          className={`w-full ps-10 pe-9 bg-muted/55 border-border/80 rounded-xl font-medium [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden [&::-ms-clear]:hidden ${
            compact ? 'h-10 text-sm' : 'h-11 text-sm'
          }`}
        />
        {localInput && (
          <button
            type="button"
            data-compact="true"
            onClick={() => {
              setLocalInput('');
              if (searchQuery) setSearchQuery('');
              setOpen(false);
            }}
            className="absolute end-2.5 p-1 rounded-md text-muted-foreground hover:text-foreground"
            aria-label="Clear search"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {open && localInput.trim().length > 0 && (
        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-2xl border bg-card shadow-2xl overflow-hidden max-h-[70vh] overflow-y-auto">
          {matches.length === 0 ? (
            <div className="p-4 text-center space-y-2">
              <p className="text-xs text-muted-foreground">No instant cached match for &ldquo;{localInput}&rdquo;.</p>
              <button
                type="button"
                onClick={() => {
                  const q = localInput.trim();
                  clearLocalAndClose();
                  if (q) {
                    onSubmitSearch(q);
                  }
                }}
                className="px-3.5 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-semibold cursor-pointer"
              >
                Deep Search Database (Press Enter)
              </button>
            </div>
          ) : (
            <div className="divide-y divide-border/60">
              {matches.map((m, idx) => {
                const code = getPreferredMemberCode(m) || m.memberId || m.id.slice(0, 6);
                const status = m.status || 'Active';
                const statusClass =
                  status === 'Active'
                    ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10'
                    : status === 'Expired'
                      ? 'border-rose-500/40 text-rose-700 dark:text-rose-300 bg-rose-500/10'
                      : 'border-amber-500/40 text-amber-700 dark:text-amber-300 bg-amber-500/10';
                const isHighlighted = open && idx === highlightedIndex && (userMovedHighlight || idx === 0);
                return (
                  <div
                    key={m.id}
                    className={`p-3 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                      isHighlighted ? 'bg-primary/10' : 'hover:bg-muted/50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        clearLocalAndClose();
                        onSelectClient(m.id);
                      }}
                      className="flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <div className="h-9 w-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                        <UserIcon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-foreground truncate">{m.name}</span>
                          <Badge variant="outline" className={`text-[10px] px-1.5 py-0 ${statusClass}`}>
                            {status}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground truncate">
                          #{code} {m.phone ? `· ${m.phone}` : ''}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center flex-wrap gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          clearLocalAndClose();
                          onSelectClient(m.id);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold cursor-pointer"
                      >
                        Profile
                      </button>
                      {canCheckIn && onQuickCheckIn && (
                        <button
                          type="button"
                          onClick={() => {
                            clearLocalAndClose();
                            onQuickCheckIn(m.id);
                          }}
                          className="px-2.5 py-1.5 rounded-lg border bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Scan className="h-3 w-3" /> Check-In
                        </button>
                      )}
                      {canAccessLockers && onQuickLocker && (
                        <button
                          type="button"
                          onClick={() => {
                            clearLocalAndClose();
                            onQuickLocker(m.id);
                          }}
                          className="px-2.5 py-1.5 rounded-lg border bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Lock className="h-3 w-3" /> Locker
                        </button>
                      )}
                      {canAwardLoyalty && onQuickAwardLoyalty && (
                        <button
                          type="button"
                          onClick={() => {
                            clearLocalAndClose();
                            onQuickAwardLoyalty(m.id);
                          }}
                          className="px-2.5 py-1.5 rounded-lg border bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Award className="h-3 w-3" /> Loyalty
                        </button>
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
}

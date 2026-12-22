import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Package } from '../types';
import { MemberCategory, normalizeMemberCategory } from '../utils/memberCategories';
import {
  getEffectivePackageCategory,
  resolvePackageCategoryBucket,
} from '../utils/membershipRules';
import { isSellableSalesPackage } from '../utils/sellablePackages';
import { rankPackagesForSearch } from '../utils/packageSearch';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { CheckCircle2, Search, X } from 'lucide-react';

export type SimplePackageCategoryTab =
  | 'ALL'
  | 'MEMBERSHIP'
  | 'PT'
  | 'SGF'
  | 'CLASSES'
  | 'GYMNASTICS'
  | 'NUTRITION'
  | 'PHYSIO'
  | 'COMPLIMENTARY';

export interface SimplePackageFinderProps {
  packages: Package[];
  selectedPackageName: string;
  onPackageSelect: (pkg: Package | null, isPt: boolean) => void;
  resolveDisplayPrice?: (pkg: Package) => number;
  allowCustomPackage?: boolean;
  initialCategory?: string;
  initialBranch?: string;
  branches?: string[];
  onCategoryChange?: (category: MemberCategory) => void;
  onBranchChange?: (branch: string) => void;
  accountTypeHint?: string;
  compact?: boolean;
  className?: string;
}

const QUICK_DURATION_PILLS: ReadonlyArray<{ label: string; query: string }> = [
  { label: '1M', query: '1m' },
  { label: '3M', query: '3m' },
  { label: '6M', query: '6m' },
  { label: '12M', query: '12m' },
  { label: 'Morning', query: 'morning' },
  { label: 'Drop-in', query: 'drop' },
];

function isPtPackageForPos(pkg: Package): boolean {
  const bucket = resolvePackageCategoryBucket(pkg);
  if (bucket === 'Personal Training') return true;
  if (
    bucket === 'Membership' ||
    bucket === 'SGF' ||
    bucket === 'Classes' ||
    bucket === 'MMA' ||
    bucket === 'Gymnastics' ||
    bucket === 'Nutrition' ||
    bucket === 'Physiotherapy' ||
    bucket === 'Complimentary'
  ) {
    return false;
  }
  const c = String(pkg.category || '').toLowerCase().trim();
  const team = String(pkg.targetTeam || '').toLowerCase().trim();
  const n = String(pkg.name || '').toLowerCase();
  if (c === 'pt' || team === 'pt') return true;
  return /\b(pt|personal\s+training|private\s+training)\b/i.test(n);
}

function matchesTabBucket(pkg: Package, tab: SimplePackageCategoryTab): boolean {
  if (tab === 'ALL') return true;
  const bucket = resolvePackageCategoryBucket(pkg);
  switch (tab) {
    case 'MEMBERSHIP':
      return bucket === 'Membership';
    case 'PT':
      return bucket === 'Personal Training';
    case 'SGF':
      return bucket === 'SGF';
    case 'CLASSES':
      return bucket === 'Classes' || bucket === 'MMA';
    case 'GYMNASTICS':
      return bucket === 'Gymnastics';
    case 'NUTRITION':
      return bucket === 'Nutrition';
    case 'PHYSIO':
      return bucket === 'Physiotherapy';
    case 'COMPLIMENTARY':
      return bucket === 'Complimentary';
    default:
      return true;
  }
}

function formatDurationOrSessionsLabel(pkg: Package): string {
  const parts: string[] = [];
  const sessions = Number(pkg.sessions ?? 0);
  if (sessions === -1 || sessions === 0) {
    parts.push('Unlimited');
  } else if (sessions > 0) {
    parts.push(`${sessions} ${sessions === 1 ? 'Session' : 'Sessions'}`);
  }

  const days = Number(pkg.expiryDays ?? 0);
  if (days > 0) {
    if (days >= 355 && days <= 375) parts.push('12 Months');
    else if (days >= 175 && days <= 190) parts.push('6 Months');
    else if (days >= 85 && days <= 95) parts.push('3 Months');
    else if (days >= 55 && days <= 65) parts.push('2 Months');
    else if (days >= 28 && days <= 35) parts.push('1 Month');
    else parts.push(`${days} Days`);
  }

  return parts.join(' · ');
}

function formatMorningBadge(pkg: Package): string | null {
  if (!pkg.isTimeRestricted && !(pkg.allowedStartTime && pkg.allowedEndTime)) {
    return null;
  }
  const start = pkg.allowedStartTime || '06:00';
  const end = pkg.allowedEndTime || '14:00';
  return `Morning ${start}–${end}`;
}

const SimplePackageFinderComponent: React.FC<SimplePackageFinderProps> = ({
  packages,
  selectedPackageName,
  onPackageSelect,
  resolveDisplayPrice,
  allowCustomPackage = false,
  onCategoryChange,
  onBranchChange,
  accountTypeHint,
  className = '',
}) => {
  const [activeTab, setActiveTab] = useState<SimplePackageCategoryTab>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [highlightedIndex, setHighlightedIndex] = useState<number>(0);
  const [isPickerExpanded, setIsPickerExpanded] = useState<boolean>(!selectedPackageName);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Sync collapsed/expanded state whenever external selection changes (e.g. "Renew Same Package" button or form reset)
  useEffect(() => {
    setIsPickerExpanded(!selectedPackageName);
  }, [selectedPackageName]);

  useEffect(() => {
    setActiveTab('ALL');
  }, [accountTypeHint]);

  // Sellable packages pool (includes complimentary/0-price items strictly under the Complimentary bucket if present)
  const sellablePaidPackages = useMemo(
    () =>
      packages.filter((pkg) =>
        isSellableSalesPackage(pkg, {
          allowZeroPrice: false,
          allowComplimentary: false,
        })
      ),
    [packages]
  );

  const complimentaryPackages = useMemo(
    () =>
      packages.filter(
        (pkg) =>
          isSellableSalesPackage(pkg, {
            allowZeroPrice: true,
            allowComplimentary: true,
          }) && matchesTabBucket(pkg, 'COMPLIMENTARY')
      ),
    [packages]
  );

  const allFinderPackages = useMemo(() => {
    const seen = new Set<string>();
    const combined: Package[] = [];
    for (const pkg of [...sellablePaidPackages, ...complimentaryPackages]) {
      const key = pkg.id || pkg.name;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      combined.push(pkg);
    }
    return combined;
  }, [sellablePaidPackages, complimentaryPackages]);

  const tabCounts = useMemo(() => {
    const counts: Record<SimplePackageCategoryTab, number> = {
      ALL: sellablePaidPackages.length,
      MEMBERSHIP: 0,
      PT: 0,
      SGF: 0,
      CLASSES: 0,
      GYMNASTICS: 0,
      NUTRITION: 0,
      PHYSIO: 0,
      COMPLIMENTARY: complimentaryPackages.length,
    };
    for (const p of sellablePaidPackages) {
      if (matchesTabBucket(p, 'MEMBERSHIP')) counts.MEMBERSHIP++;
      else if (matchesTabBucket(p, 'PT')) counts.PT++;
      else if (matchesTabBucket(p, 'SGF')) counts.SGF++;
      else if (matchesTabBucket(p, 'CLASSES')) counts.CLASSES++;
      else if (matchesTabBucket(p, 'GYMNASTICS')) counts.GYMNASTICS++;
      else if (matchesTabBucket(p, 'NUTRITION')) counts.NUTRITION++;
      else if (matchesTabBucket(p, 'PHYSIO')) counts.PHYSIO++;
    }
    return counts;
  }, [sellablePaidPackages, complimentaryPackages]);

  const categoryTabs = useMemo(() => {
    const defs: Array<{ id: SimplePackageCategoryTab; label: string; count: number }> = [
      { id: 'ALL', label: 'All', count: tabCounts.ALL },
      { id: 'MEMBERSHIP', label: 'Membership', count: tabCounts.MEMBERSHIP },
      { id: 'PT', label: 'PT', count: tabCounts.PT },
      { id: 'SGF', label: 'SGF', count: tabCounts.SGF },
      { id: 'CLASSES', label: 'Classes', count: tabCounts.CLASSES },
      { id: 'GYMNASTICS', label: 'Gymnastics', count: tabCounts.GYMNASTICS },
      { id: 'NUTRITION', label: 'Nutrition', count: tabCounts.NUTRITION },
      { id: 'PHYSIO', label: 'Physio', count: tabCounts.PHYSIO },
      { id: 'COMPLIMENTARY', label: 'Complimentary', count: tabCounts.COMPLIMENTARY },
    ];
    return defs.filter((t) => t.id === 'ALL' || t.count > 0);
  }, [tabCounts]);

  const visiblePackages = useMemo(() => {
    const basePool =
      activeTab === 'COMPLIMENTARY'
        ? complimentaryPackages
        : activeTab === 'ALL'
          ? sellablePaidPackages
          : sellablePaidPackages.filter((pkg) => matchesTabBucket(pkg, activeTab));

    const q = searchQuery.trim();
    if (!q) return basePool;

    const rankedInTab = rankPackagesForSearch(basePool, q, 80).map((m) => m.pkg);
    if (rankedInTab.length > 0 || activeTab === 'ALL') {
      return rankedInTab;
    }
    // Forgiving fallback: if user typed a search while inside another tab that had 0 matches, search all packages
    return rankPackagesForSearch(allFinderPackages, q, 80).map((m) => m.pkg);
  }, [activeTab, complimentaryPackages, sellablePaidPackages, allFinderPackages, searchQuery]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [activeTab, searchQuery, visiblePackages.length]);

  const selectedPackage = useMemo(() => {
    if (!selectedPackageName || selectedPackageName === 'Custom') return null;
    return packages.find((p) => p.name === selectedPackageName) || null;
  }, [packages, selectedPackageName]);

  const getPrice = (pkg: Package): number => {
    if (resolveDisplayPrice) {
      const val = resolveDisplayPrice(pkg);
      if (Number.isFinite(val)) return val;
    }
    return Number(pkg.price || 0);
  };

  const handleSelectPackage = (pkg: Package) => {
    const isPt = isPtPackageForPos(pkg);
    const pkgMemberCat = (pkg as any).memberCategory;
    if (pkgMemberCat && onCategoryChange) {
      onCategoryChange(normalizeMemberCategory(pkgMemberCat));
    }
    if (pkg.branch && pkg.branch !== 'All Branches' && pkg.branch !== 'All' && onBranchChange) {
      onBranchChange(pkg.branch);
    }
    onPackageSelect(pkg, isPt);
    setIsPickerExpanded(false);
    setSearchQuery('');
  };

  // 1. Collapsed Selected State (once a package is picked!)
  if (selectedPackageName && !isPickerExpanded && (selectedPackage || selectedPackageName === 'Custom')) {
    const isCustom = selectedPackageName === 'Custom' || !selectedPackage;
    const categoryLabel = selectedPackage ? getEffectivePackageCategory(selectedPackage) : 'Custom';
    const durationLabel = selectedPackage ? formatDurationOrSessionsLabel(selectedPackage) : '';
    const morningLabel = selectedPackage ? formatMorningBadge(selectedPackage) : null;
    const displayPrice = selectedPackage ? getPrice(selectedPackage) : null;

    return (
      <div
        className={`rounded-2xl border-2 border-emerald-500/50 bg-emerald-500/10 px-4 py-3.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 transition-all ${className}`}
      >
        <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
          <div className="h-8 w-8 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5 sm:mt-0 shadow-xs">
            <CheckCircle2 className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="font-extrabold text-sm sm:text-base text-foreground truncate">
              {isCustom ? 'Custom Package' : selectedPackage.name}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {categoryLabel && (
                <span className="inline-flex items-center rounded-md border border-sky-500/30 bg-sky-500/15 px-2 py-0.5 text-[11px] font-bold text-sky-700 dark:text-sky-300">
                  {categoryLabel}
                </span>
              )}
              {durationLabel && (
                <span className="inline-flex items-center rounded-md border border-border bg-background/80 px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                  {durationLabel}
                </span>
              )}
              {morningLabel && (
                <span className="inline-flex items-center rounded-md border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                  {morningLabel}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0 ml-auto">
          {displayPrice !== null && (
            <span className="font-mono font-black text-base sm:text-lg text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
              {displayPrice.toLocaleString()} LE
            </span>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setIsPickerExpanded(true);
              setTimeout(() => searchInputRef.current?.focus(), 20);
            }}
            className="h-10 px-4 rounded-xl font-bold text-xs sm:text-sm bg-background hover:bg-muted border-border shadow-xs cursor-pointer"
          >
            Change Package
          </Button>
        </div>
      </div>
    );
  }

  // 2. Expanded Picker State (Zero technical headers, 3 clean rows)
  return (
    <div
      className={`rounded-2xl border border-border dark:border-white/10 bg-card/80 p-3.5 space-y-3 shadow-xs ${className}`}
    >
      {/* Row 1 — Big Category Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {categoryTabs.map((tab) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
              }}
              className={`h-9 px-3 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-1.5 cursor-pointer ${
                isSelected
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'bg-background hover:bg-muted text-muted-foreground hover:text-foreground border border-border/70'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded-full leading-none ${
                  isSelected
                    ? 'bg-primary-foreground/20 text-primary-foreground'
                    : 'bg-muted text-muted-foreground'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}

        {selectedPackageName && (
          <button
            type="button"
            onClick={() => setIsPickerExpanded(false)}
            className="ml-auto text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline px-2 py-1 cursor-pointer"
          >
            Keep Current
          </button>
        )}
      </div>

      {/* Row 2 — One Instant Search Bar + Compact Inline Quick-Duration Pills */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setHighlightedIndex((prev) => Math.min(prev + 1, Math.max(0, visiblePackages.length - 1)));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setHighlightedIndex((prev) => Math.max(prev - 1, 0));
              } else if (e.key === 'Enter') {
                const target = visiblePackages[highlightedIndex] || visiblePackages[0];
                if (target) {
                  e.preventDefault();
                  handleSelectPackage(target);
                }
              } else if (e.key === 'Escape') {
                if (searchQuery) {
                  e.stopPropagation();
                  setSearchQuery('');
                } else if (selectedPackageName) {
                  e.stopPropagation();
                  setIsPickerExpanded(false);
                }
              }
            }}
            placeholder="Search package name, 3m, 6m, 12m, pt 12, sgf, morning, or price..."
            className="h-11 pl-10 pr-9 rounded-xl bg-background border-input text-sm font-medium"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear package search"
              onClick={() => {
                setSearchQuery('');
                searchInputRef.current?.focus();
              }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {QUICK_DURATION_PILLS.map((pill) => {
            const isActivePill = searchQuery.trim().toLowerCase() === pill.query.toLowerCase();
            return (
              <button
                key={pill.label}
                type="button"
                onClick={() => setSearchQuery(isActivePill ? '' : pill.query)}
                className={`h-7 px-2.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                  isActivePill
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-background hover:bg-muted text-muted-foreground hover:text-foreground border-border/70'
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Row 3 — Immediate Clickable Package List */}
      <div className="max-h-60 overflow-y-auto rounded-xl border border-border bg-background divide-y divide-border/60">
        {visiblePackages.length > 0 ? (
          visiblePackages.map((pkg, idx) => {
            const isSelected = selectedPackageName === pkg.name;
            const isHighlighted = searchQuery.trim().length > 0 && idx === highlightedIndex;
            const catLabel = getEffectivePackageCategory(pkg);
            const durLabel = formatDurationOrSessionsLabel(pkg);
            const morningLabel = formatMorningBadge(pkg);
            const displayPrice = getPrice(pkg);

            return (
              <button
                key={pkg.id || pkg.name}
                type="button"
                onClick={() => handleSelectPackage(pkg)}
                className={`w-full min-h-[48px] px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-emerald-500/15 hover:bg-emerald-500/20'
                    : isHighlighted
                      ? 'bg-primary/10 hover:bg-primary/15'
                      : 'hover:bg-muted/60'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-sm text-foreground truncate">{pkg.name}</div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] text-muted-foreground">
                    {catLabel && <span className="font-semibold text-foreground/80">{catLabel}</span>}
                    {catLabel && durLabel && <span>·</span>}
                    {durLabel && <span>{durLabel}</span>}
                    {morningLabel && (
                      <span className="inline-flex items-center rounded px-1.5 py-0.2 text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                        {morningLabel}
                      </span>
                    )}
                  </div>
                </div>

                <div className="shrink-0 text-right">
                  <span className="font-mono font-extrabold text-sm text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                    {displayPrice.toLocaleString()} LE
                  </span>
                </div>
              </button>
            );
          })
        ) : (
          <div className="px-4 py-6 text-center text-xs text-muted-foreground space-y-1.5">
            <p className="font-semibold text-foreground">
              No packages found{searchQuery.trim() ? ` for "${searchQuery.trim()}"` : ''}.
            </p>
            {(searchQuery.trim() || activeTab !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setActiveTab('ALL');
                }}
                className="text-xs font-bold text-primary hover:underline cursor-pointer"
              >
                Show all packages
              </button>
            )}
          </div>
        )}

        {allowCustomPackage && (
          <button
            type="button"
            onClick={() => {
              onPackageSelect(null, false);
              setIsPickerExpanded(false);
            }}
            className="w-full min-h-[44px] px-3.5 py-2 text-left text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors cursor-pointer"
          >
            + Custom Package Entry...
          </button>
        )}
      </div>
    </div>
  );
};

export const SimplePackageFinder = React.memo(SimplePackageFinderComponent);
export default SimplePackageFinder;

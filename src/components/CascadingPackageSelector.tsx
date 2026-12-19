import { getTenantId } from '../firebase';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Package } from '../types';
import { MEMBER_CATEGORIES, MemberCategory, normalizeMemberCategory, isPackageMatchingFilter } from '../utils/memberCategories';
import { getEffectivePackageHierarchy, getEffectivePackageCategory, resolvePackageCategoryBucket } from '../utils/membershipRules';
import { isSellableSalesPackage } from '../utils/sellablePackages';
import {
  rankPackagesForSearch,
  PackageSubTypeFilter,
  PackageTimeFilter,
  matchesPackageSubTypeFilter,
  matchesPackageTimeFilter,
} from '../utils/packageSearch';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Sparkles, Dumbbell, MapPin, Layers, CheckCircle2, UserCheck, ShieldAlert, Search, X, Check, ArrowRight, ChevronDown } from 'lucide-react';

export interface CascadingPackageSelectorProps {
  packages: Package[];
  selectedPackageName: string;
  onPackageSelect: (pkg: Package | null, isPt: boolean) => void;
  initialCategory?: string;
  initialBranch?: string;
  branches?: string[];
  onCategoryChange?: (category: MemberCategory) => void;
  onBranchChange?: (branch: string) => void;
  showPtToggle?: boolean;
  compact?: boolean;
  className?: string;
  readOnlyCategory?: boolean;
  readOnlyBranch?: boolean;
  accountTypeHint?: string;
}

const CascadingPackageSelectorComponent: React.FC<CascadingPackageSelectorProps> = ({
  packages,
  selectedPackageName,
  onPackageSelect,
  initialCategory,
  initialBranch,
  branches = ['Main Complex', 'Envida'],
  onCategoryChange,
  onBranchChange,
  showPtToggle = true,
  compact = false,
  className = '',
  readOnlyCategory = false,
  readOnlyBranch = false,
  accountTypeHint,
}) => {
  // Step 1: Member Category
  const [category, setCategory] = useState<MemberCategory>(() => 
    initialCategory ? normalizeMemberCategory(initialCategory) : 'Adults'
  );

  // Step 2: Branch / Location
  const [branch, setBranch] = useState<string>(() => 
    initialBranch || 'All Branches'
  );

  // PT Add-on Toggle
  const [isPtSelected, setIsPtSelected] = useState<boolean>(false);

  // Segmented package category filter (Inzan-only POS segmentation)
  const showCategoryTabs = getTenantId().toLowerCase().includes('inzan');
  const [packageTypeFilter, setPackageTypeFilter] = useState<
    'ALL' | 'MEMBERSHIP' | 'PT' | 'CLASSES' | 'SGF' | 'MMA' | 'GYMNASTICS' | 'NUTRITION' | 'PHYSIO' | 'DROPIN'
  >('ALL');
  const [pkgSubTypeFilter, setPkgSubTypeFilter] = useState<PackageSubTypeFilter>('ALL');
  const [pkgTimeFilter, setPkgTimeFilter] = useState<PackageTimeFilter>('ALL');

  // Instant quick search query across all packages
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [highlightedSearchIndex, setHighlightedSearchIndex] = useState<number>(0);
  const [isDropdownOpen, setIsDropdownOpen] = useState<boolean>(false);
  const [dropdownFilterQuery, setDropdownFilterQuery] = useState<string>('');
  const dropdownContainerRef = useRef<HTMLDivElement>(null);
  const dropdownSearchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isDropdownOpen) {
      setDropdownFilterQuery('');
      return;
    }
    setTimeout(() => dropdownSearchInputRef.current?.focus(), 0);
    const handleOutsideClick = (e: MouseEvent) => {
      if (dropdownContainerRef.current && !dropdownContainerRef.current.contains(e.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isDropdownOpen]);

  const isNutritionPackage = (pkg: Package) => {
    const n = (pkg.name || '').toLowerCase();
    const c = (pkg.category || '').toLowerCase().trim();
    const team = (pkg.targetTeam || '').toLowerCase().trim();
    return c === 'nutrition' || c.includes('nutrition') || team === 'nutrition' || n.includes('nutrition') || n.includes('diet');
  };

  const isPhysioPackage = (pkg: Package) => {
    const n = (pkg.name || '').toLowerCase();
    const c = (pkg.category || '').toLowerCase().trim();
    return c === 'physiotherapy' || c.includes('physio') || n.includes('physio') || n.includes('recovery');
  };

  const isGymnasticsPackage = (pkg: Package) => {
    const n = (pkg.name || '').toLowerCase();
    const c = (pkg.category || '').toLowerCase().trim();
    return c === 'gymnastics' || c.includes('gymnastic') || n.includes('gymnastic');
  };

  const isSgfPackage = (pkg: Package) => {
    const n = (pkg.name || '').toLowerCase();
    const c = (pkg.category || '').toLowerCase().trim();
    return c === 'sgf' || c.includes('sgf') || n.includes('sgf') || n.includes('small group');
  };

  const isClassesPackage = (pkg: Package) => {
    const n = (pkg.name || '').toLowerCase();
    const c = (pkg.category || '').toLowerCase().trim();
    const team = (pkg.targetTeam || '').toLowerCase().trim();
    return (
      c === 'classes' ||
      c === 'mma' ||
      c.includes('class') ||
      team === 'class instructors' ||
      n.includes('class') ||
      n.includes('mma') ||
      (n.includes('academy') && !isGymnasticsPackage(pkg) && !isSgfPackage(pkg)) ||
      n.includes('bootcamp')
    );
  };

  const isPtPackage = (pkg: Package) => {
    const c = (pkg.category || '').toLowerCase().trim();
    if (
      c === 'nutrition' ||
      c === 'physiotherapy' ||
      c === 'sgf' ||
      c === 'classes' ||
      c === 'mma' ||
      c === 'gymnastics' ||
      c === 'complimentary' ||
      c === 'membership' ||
      c === 'memberships'
    ) {
      return false;
    }
    const n = (pkg.name || '').toLowerCase();
    const team = (pkg.targetTeam || '').toLowerCase().trim();
    if (c === 'personal training' || c === 'personal training (pt)' || c === 'pt' || team === 'pt') {
      return true;
    }
    if (/\b(pt|personal\s+training|private\s+training)\b/i.test(n)) {
      return true;
    }
    return !showCategoryTabs && (pkg.type || '').toLowerCase() === 'private';
  };

  const isDropInPackage = (pkg: Package) => {
    const n = (pkg.name || '').toLowerCase();
    const c = (pkg.category || '').toLowerCase().trim();
    return (
      c.includes('drop') ||
      c.includes('day pass') ||
      c === 'complimentary' ||
      n.includes('drop') ||
      n.includes('day pass') ||
      n.includes('daypass') ||
      n.includes('complimentary') ||
      n.includes('visit') ||
      n.includes('single') ||
      (pkg.sessions === 1 && !isPtPackage(pkg) && !isNutritionPackage(pkg) && !isPhysioPackage(pkg) && !isGymnasticsPackage(pkg))
    );
  };

  const isMembershipPackage = (pkg: Package) => {
    const c = (pkg.category || '').toLowerCase().trim();
    if (c === 'membership' || c === 'memberships' || c === 'gym memberships') {
      return true;
    }
    if (getEffectivePackageHierarchy(pkg) === 'Primary') {
      return true;
    }
    return (
      !isPtPackage(pkg) &&
      !isDropInPackage(pkg) &&
      !isSgfPackage(pkg) &&
      !isGymnasticsPackage(pkg) &&
      !isNutritionPackage(pkg) &&
      !isPhysioPackage(pkg) &&
      !isClassesPackage(pkg)
    );
  };

  const getPackageMetadataBadges = (pkg: Package) => {
    const badges: { key: string; label: string; className: string }[] = [];

    const resolvedHierarchy = showCategoryTabs ? getEffectivePackageHierarchy(pkg) : pkg.hierarchy;
    if (resolvedHierarchy === 'Primary') {
      badges.push({
        key: 'hierarchy',
        label: 'Primary',
        className: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
      });
    } else if (resolvedHierarchy === 'Secondary') {
      badges.push({
        key: 'hierarchy',
        label: 'Secondary',
        className: 'bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-500/30',
      });
    }

    const resolvedCat = getEffectivePackageCategory(pkg);
    if (resolvedCat) {
      badges.push({
        key: 'category',
        label: resolvedCat,
        className: 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30',
      });
    }

    if (pkg.isTimeRestricted || (pkg.allowedStartTime && pkg.allowedEndTime)) {
      const start = pkg.allowedStartTime || '06:00';
      const end = pkg.allowedEndTime || '14:00';
      const startHour = parseInt(start.split(':')[0] || '6', 10);
      const endHour = parseInt(end.split(':')[0] || '14', 10);
      const isMorningWindow = !isNaN(startHour) && !isNaN(endHour) && startHour < 12 && endHour <= 16;
      badges.push({
        key: 'time',
        label: isMorningWindow ? `⏰ Morning ${start}-${end}` : `⏰ ${start}-${end}`,
        className: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
      });
    }

    const freePt = pkg.benefits?.freePtSessions ?? pkg.freePtSessions ?? 0;
    if (freePt > 0) {
      badges.push({
        key: 'free-pt',
        label: `Free PT: ${freePt}`,
        className: 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30',
      });
    }

    const freezeDays = pkg.benefits?.freezeAllowanceDays ?? pkg.freezeAllowanceDays ?? 0;
    if (freezeDays > 0) {
      badges.push({
        key: 'freeze',
        label: `Freeze Allowance: ${freezeDays}d`,
        className: 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border-cyan-500/30',
      });
    }

    const invitations = pkg.benefits?.guestInvitations ?? pkg.guestInvitations ?? 0;
    if (invitations > 0) {
      badges.push({
        key: 'invitations',
        label: `Invitations: ${invitations}`,
        className: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-indigo-500/30',
      });
    }

    const classTrials = pkg.benefits?.freeClassTrials ?? pkg.freeClassTrials ?? 0;
    if (classTrials > 0) {
      badges.push({
        key: 'trials',
        label: `Class Trials: ${classTrials}`,
        className: 'bg-pink-500/15 text-pink-600 dark:text-pink-400 border-pink-500/30',
      });
    }

    return badges;
  };

  // Sync initial props
  useEffect(() => {
    if (initialCategory) {
      setCategory(normalizeMemberCategory(initialCategory));
    }
  }, [initialCategory]);

  useEffect(() => {
    if (initialBranch) {
      setBranch(initialBranch);
    }
  }, [initialBranch]);

  useEffect(() => {
    setPackageTypeFilter('ALL');
    setPkgSubTypeFilter('ALL');
    setPkgTimeFilter('ALL');
  }, [accountTypeHint]);

  // Handle Category Change
  const handleCategoryChange = (newCat: MemberCategory) => {
    if (readOnlyCategory) return;
    setCategory(newCat);
    onCategoryChange?.(newCat);
  };

  // Handle Branch Change
  const handleBranchChange = (newBranch: string | null) => {
    if (readOnlyBranch || !newBranch) return;
    setBranch(newBranch);
    onBranchChange?.(newBranch);
  };

  const isPackageActive = (pkg: Package) => {
    const cleanName = (pkg.name || '').trim();
    if (!cleanName || cleanName.toLowerCase() === 'package code') return false;
    if (/^\d+$/.test(cleanName) && !pkg.category) return false;
    if (showCategoryTabs) {
      return isSellableSalesPackage(pkg, {
        allowZeroPrice: packageTypeFilter === 'DROPIN',
        allowComplimentary: packageTypeFilter === 'DROPIN',
      });
    }
    return (
      pkg.status !== 'Hold' &&
      (pkg.status as string) !== 'Inactive' &&
      pkg.isActive !== false &&
      (pkg.isActive as any) !== 0 &&
      pkg.is_active !== false &&
      (pkg.is_active as any) !== 0 &&
      !pkg.archivedAt
    );
  };

  const activePackagesList = useMemo(() => packages.filter(isPackageActive), [packages, showCategoryTabs, packageTypeFilter]);

  const matchesInzanPackageBucket = (
    pkg: Package,
    bucket: 'ALL' | 'MEMBERSHIP' | 'PT' | 'CLASSES' | 'SGF' | 'MMA' | 'GYMNASTICS' | 'NUTRITION' | 'PHYSIO' | 'DROPIN'
  ): boolean => {
    if (bucket === 'ALL') return true;
    const resolved = resolvePackageCategoryBucket(pkg);
    if (bucket === 'MEMBERSHIP') return resolved === 'Membership';
    if (bucket === 'PT') return resolved === 'Personal Training';
    if (bucket === 'CLASSES') return resolved === 'Classes';
    if (bucket === 'SGF') return resolved === 'SGF';
    if (bucket === 'MMA') return resolved === 'MMA';
    if (bucket === 'GYMNASTICS') return resolved === 'Gymnastics';
    if (bucket === 'NUTRITION') return resolved === 'Nutrition';
    if (bucket === 'PHYSIO') return resolved === 'Physiotherapy';
    if (bucket === 'DROPIN') return resolved === 'Complimentary';
    return true;
  };

  const categoryCounts = useMemo(() => {
    const counts = {
      ALL: activePackagesList.length,
      MEMBERSHIP: 0,
      PT: 0,
      CLASSES: 0,
      SGF: 0,
      MMA: 0,
      GYMNASTICS: 0,
      NUTRITION: 0,
      PHYSIO: 0,
      DROPIN: 0,
    };
    for (const p of activePackagesList) {
      if (matchesInzanPackageBucket(p, 'MEMBERSHIP')) counts.MEMBERSHIP++;
      if (matchesInzanPackageBucket(p, 'PT')) counts.PT++;
      if (matchesInzanPackageBucket(p, 'CLASSES')) counts.CLASSES++;
      if (matchesInzanPackageBucket(p, 'SGF')) counts.SGF++;
      if (matchesInzanPackageBucket(p, 'MMA')) counts.MMA++;
      if (matchesInzanPackageBucket(p, 'GYMNASTICS')) counts.GYMNASTICS++;
      if (matchesInzanPackageBucket(p, 'NUTRITION')) counts.NUTRITION++;
      if (matchesInzanPackageBucket(p, 'PHYSIO')) counts.PHYSIO++;
      if (matchesInzanPackageBucket(p, 'DROPIN')) counts.DROPIN++;
    }
    return counts;
  }, [activePackagesList]);

  // Filter packages dynamically using canonical category classification so all Inzan categories filter accurately
  const filteredPackages = useMemo(() => {
    return activePackagesList.filter((pkg) => {
      const isPkgPt = isPtPackage(pkg);

      if (showCategoryTabs) {
        if (isPtSelected && packageTypeFilter === 'ALL' && !isPkgPt) {
          return false;
        }
        if (!matchesInzanPackageBucket(pkg, packageTypeFilter)) {
          return false;
        }
        if (!matchesPackageSubTypeFilter(pkg, pkgSubTypeFilter, getEffectivePackageHierarchy(pkg))) {
          return false;
        }
        if (!matchesPackageTimeFilter(pkg, pkgTimeFilter)) {
          return false;
        }
        return true;
      }

      const pkgForMatch = { ...pkg, type: (isPkgPt ? 'Private' : 'Group') as Package['type'] };
      const shouldMatchPt = packageTypeFilter === 'PT' || isPtSelected;
      if (!isPackageMatchingFilter(pkgForMatch, category, branch, shouldMatchPt)) {
        return false;
      }

      if (packageTypeFilter === 'MEMBERSHIP') return isMembershipPackage(pkg);
      if (packageTypeFilter === 'PT') return isPkgPt;
      if (packageTypeFilter === 'CLASSES') return isClassesPackage(pkg);
      return true;
    });
  }, [activePackagesList, category, branch, isPtSelected, packageTypeFilter, pkgSubTypeFilter, pkgTimeFilter, showCategoryTabs]);

  // Currently selected package object
  const activePackage = useMemo(() => {
    return packages.find(p => p.name === selectedPackageName) || null;
  }, [packages, selectedPackageName]);

  // Smart Search Filter: multi-token alias & typo-tolerant ranking across all active packages
  const searchedPackages = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return [];
    return rankPackagesForSearch(activePackagesList, q, 60).map((m) => m.pkg);
  }, [activePackagesList, searchQuery]);

  const isSearching = searchQuery.trim().length > 0;
  const effectiveFilteredPackages = useMemo(() => {
    const baseList = isSearching ? searchedPackages : filteredPackages;
    const subQ = dropdownFilterQuery.trim();
    if (!subQ) return baseList;
    return rankPackagesForSearch(baseList, subQ, 100).map((m) => m.pkg);
  }, [isSearching, searchedPackages, filteredPackages, dropdownFilterQuery]);

  useEffect(() => {
    setHighlightedSearchIndex(0);
  }, [searchQuery, searchedPackages.length]);

  // Direct package selection (from search results or dropdown)
  const handleDirectSelect = (pkg: Package) => {
    const isPt = isPtPackage(pkg);
    setIsPtSelected(isPt);
    const pkgMemberCat = (pkg as any).memberCategory;
    if (pkgMemberCat) {
      const norm = normalizeMemberCategory(pkgMemberCat);
      setCategory(norm);
      onCategoryChange?.(norm);
    }
    if (pkg.branch && pkg.branch !== 'All Branches' && pkg.branch !== 'All') {
      setBranch(pkg.branch);
      onBranchChange?.(pkg.branch);
    }
    onPackageSelect(pkg, isPt);
  };

  // Combined branch list
  const branchOptions = useMemo(() => {
    const list = ['All Branches', ...branches];
    return Array.from(new Set(list));
  }, [branches]);

  return (
    <div className={`${compact ? 'space-y-2.5 p-3' : 'space-y-4 p-4'} rounded-2xl border border-border dark:border-white/10 bg-card dark:bg-card/60 shadow-sm ${className}`}>
      {/* Header Banner */}
      {!compact && (
        <div className="flex items-center justify-between border-b border-border/60 dark:border-border/30 pb-3">
          <div className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-primary" />
            <span className="text-sm font-bold uppercase tracking-wider text-foreground">
              Dynamic Pricing & Package Filter
            </span>
          </div>
          <Badge variant="outline" className="text-xs bg-primary/10 text-primary border-primary/20">
            POS Safe Guard
          </Badge>
        </div>
      )}

      {/* Instant Smart Package Search Bar */}
      <div className="space-y-2 rounded-xl bg-muted/30 dark:bg-background/60 p-3 border border-border dark:border-white/10 shadow-xs">
        <div className="flex items-center justify-between">
          <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <Search className="h-3.5 w-3.5 text-primary" />
            Smart Package Search
          </Label>
          {isSearching ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-[11px] font-medium text-primary hover:underline flex items-center gap-1 cursor-pointer"
            >
              <X className="h-3 w-3" />
              Clear search
            </button>
          ) : (
            <span className="text-[10px] text-muted-foreground hidden sm:inline">
              Try "3m", "pt 12", "morning 6m", "sgf", or price · Enter to select
            </span>
          )}
        </div>

        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (!isSearching || searchedPackages.length === 0) {
                if (e.key === 'Escape') setSearchQuery('');
                return;
              }
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setHighlightedSearchIndex((i) => Math.min(i + 1, searchedPackages.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setHighlightedSearchIndex((i) => Math.max(i - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const chosen = searchedPackages[highlightedSearchIndex] || searchedPackages[0];
                if (chosen) handleDirectSelect(chosen);
              } else if (e.key === 'Escape') {
                setSearchQuery('');
              }
            }}
            placeholder="Smart search: name, shorthand (3m, 6m, 12m, pt 12, sgf, drop), morning, sessions, price..."
            className="pl-9 pr-9 h-10 rounded-xl bg-background border-input dark:border-border/70 focus-visible:border-primary text-xs font-medium placeholder:text-muted-foreground/70 shadow-xs"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground rounded-full hover:bg-muted transition-colors cursor-pointer"
              title="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Quick Suggestion Chips */}
        {!isSearching && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">Quick:</span>
            {[
              { label: '1 Month', q: '1m' },
              { label: '3 Months', q: '3m' },
              { label: '6 Months', q: '6m' },
              { label: '12 Months', q: '12m' },
              { label: 'Morning', q: 'Morning' },
              { label: 'PT', q: 'PT' },
              { label: 'SGF', q: 'SGF' },
              { label: 'MMA', q: 'MMA' },
              { label: 'Youth', q: 'Youth' },
              { label: 'Group', q: 'Group' },
              { label: 'Partner', q: 'Partner' },
              { label: 'Classes', q: 'Classes' },
              { label: 'Nutrition', q: 'Nutrition' },
              { label: 'Drop-in', q: 'drop' },
            ].map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => setSearchQuery(chip.q)}
                className="text-[10px] px-2 py-0.5 rounded-md bg-background dark:bg-muted/60 hover:bg-muted border border-border dark:border-border/40 text-muted-foreground hover:text-foreground transition-all cursor-pointer font-medium shadow-2xs"
              >
                {chip.label}
              </button>
            ))}
          </div>
        )}

        {/* Live Search Results */}
        {isSearching && (
          <div className="space-y-1.5 pt-1 animate-in fade-in duration-150">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-foreground flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-emerald-500" />
                Found {searchedPackages.length} package{searchedPackages.length === 1 ? '' : 's'} matching "{searchQuery}"
              </span>
              <span className="text-muted-foreground text-[10px]">
                Click or press Enter to select
              </span>
            </div>

            {searchedPackages.length > 0 ? (
              <div className="max-h-[260px] overflow-y-auto space-y-1.5 pr-1">
                {searchedPackages.map((pkg, idx) => {
                  const isSelected = selectedPackageName === pkg.name;
                  const isHighlighted = idx === highlightedSearchIndex;
                  const metaBadges = getPackageMetadataBadges(pkg);
                  return (
                    <div
                      key={pkg.id}
                      onClick={() => handleDirectSelect(pkg)}
                      className={`group p-2.5 rounded-xl border text-xs transition-all cursor-pointer flex items-center justify-between gap-3 ${
                        isSelected
                          ? 'bg-emerald-500/15 border-emerald-500 shadow-sm'
                          : isHighlighted
                            ? 'bg-primary/10 border-primary/50 shadow-xs'
                            : 'bg-background hover:bg-accent/50 border-border dark:border-border/60 hover:border-primary/50'
                      }`}
                    >
                      <div className="flex flex-col gap-1 min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className={`font-bold truncate ${isSelected ? 'text-emerald-700 dark:text-emerald-300' : 'text-foreground'}`}>
                            {pkg.name}
                          </span>
                          {isSelected && (
                            <Badge className="h-4 px-1.5 text-[9px] bg-emerald-600 hover:bg-emerald-600 text-white font-bold">
                              Selected
                            </Badge>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          {(pkg as any).memberCategory && (
                            <span className="inline-flex items-center rounded px-1.5 py-0.2 text-[10px] font-medium bg-primary/10 text-primary border border-primary/20">
                              {(pkg as any).memberCategory}
                            </span>
                          )}
                          {pkg.branch && pkg.branch !== 'All Branches' && pkg.branch !== 'All' && (
                            <span className="inline-flex items-center rounded px-1.5 py-0.2 text-[10px] font-medium bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                              {pkg.branch}
                            </span>
                          )}
                          <span className="text-[10px] text-muted-foreground">
                            {pkg.sessions === -1 || pkg.sessions === 0 ? 'Unlimited' : `${pkg.sessions} ses`} • {pkg.expiryDays}d
                          </span>
                          {metaBadges.map((b) => (
                            <span
                              key={b.key}
                              className={`inline-flex items-center rounded px-1.5 py-0.2 text-[9px] font-semibold ${b.className}`}
                            >
                              {b.label}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        {!showCategoryTabs && (
                          <div className="text-right">
                            <span className="text-xs font-black text-emerald-600 dark:text-emerald-400">
                              {pkg.price.toLocaleString()} LE
                            </span>
                          </div>
                        )}
                        <div className={`h-7 w-7 rounded-lg flex items-center justify-center border transition-all ${
                          isSelected
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'border-border/60 group-hover:border-primary group-hover:text-primary'
                        }`}>
                          {isSelected ? <Check className="h-4 w-4" /> : <ArrowRight className="h-3.5 w-3.5" />}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="p-4 rounded-xl border border-dashed border-border/60 text-center text-xs text-muted-foreground space-y-1">
                <p>No package matches "<strong>{searchQuery}</strong>".</p>
                <p className="text-[11px] text-primary">Try searching by partial name, category (e.g. PT, Classes), or price (e.g. 2000).</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Step 1 & Step 2: Member Category & Branch (Non-Inzan / Strike Boxing) */}
      {!showCategoryTabs && (
        <>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <UserCheck className="h-3.5 w-3.5 text-primary" />
                Step 1: Member Tier & Category
              </Label>
              <span className="text-[11px] text-muted-foreground">
                Current: <strong className="text-foreground">{category}</strong>
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1.5">
              {MEMBER_CATEGORIES.map((cat) => {
                const isSelected = category === cat;
                return (
                  <button
                    type="button"
                    key={cat}
                    disabled={readOnlyCategory}
                    onClick={() => handleCategoryChange(cat)}
                    className={`flex flex-col items-center justify-center p-2 rounded-xl text-xs font-semibold transition-all border ${
                      isSelected
                        ? 'bg-primary text-primary-foreground border-primary shadow-sm scale-[1.02]'
                        : 'bg-background/80 text-muted-foreground border-border/50 hover:bg-accent hover:text-foreground'
                    } ${readOnlyCategory ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    <span>{cat}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="space-y-2">
              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-primary" />
                Step 2: Location / Branch
              </Label>
              <select
                value={branch}
                onChange={(e) => handleBranchChange(e.target.value)}
                disabled={readOnlyBranch}
                aria-label="Select Branch"
                className="h-10 w-full rounded-xl bg-background/70 border border-border/50 px-3 text-xs font-semibold text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {branchOptions.map((b) => (
                  <option key={b} value={b} className="bg-background text-foreground">
                    {b}
                  </option>
                ))}
              </select>
            </div>

            {showPtToggle && (
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Dumbbell className="h-3.5 w-3.5 text-amber-500" />
                  Package Type Filter
                </Label>
                <div className="flex sm:grid sm:grid-cols-4 gap-1 bg-muted/40 p-1 rounded-xl border border-border/40 min-h-10 h-auto items-stretch overflow-x-auto no-scrollbar max-w-full">
                  {([
                    { id: 'ALL', label: 'All' },
                    { id: 'MEMBERSHIP', label: 'Memberships' },
                    { id: 'PT', label: 'Private PT' },
                    { id: 'CLASSES', label: 'Group / Classes' },
                  ] as const).map((tab) => {
                    const isSel = packageTypeFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        data-pill="true"
                        onClick={() => {
                          setPackageTypeFilter(tab.id);
                          setIsPtSelected(tab.id === 'PT');
                        }}
                        className={`flex-[1_0_auto] sm:flex-auto min-h-8 h-auto px-3 sm:px-1.5 py-1.5 rounded-lg text-[11px] font-semibold transition-all whitespace-nowrap sm:truncate cursor-pointer ${
                          isSel
                            ? 'bg-primary text-primary-foreground shadow-xs font-bold'
                            : 'text-muted-foreground hover:text-foreground hover:bg-background/70'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* Unified Inzan RedGITS Category + Type + Training Time Filters */}
      {showCategoryTabs && (
        <div className="space-y-2 pt-0.5">
          {/* RedGITS 3-Dropdown Filter Bar (Category | Type | Training Time) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="space-y-1">
              <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Package Category
              </Label>
              <select
                value={packageTypeFilter}
                onChange={(e) => {
                  const val = e.target.value as typeof packageTypeFilter;
                  setPackageTypeFilter(val);
                  setSearchQuery('');
                  setIsPtSelected(val === 'PT');
                }}
                className="w-full h-9 rounded-xl border border-border/60 bg-background px-2.5 text-xs font-semibold text-foreground"
              >
                <option value="ALL">All Categories ({categoryCounts.ALL})</option>
                {categoryCounts.MEMBERSHIP > 0 && <option value="MEMBERSHIP">Membership ({categoryCounts.MEMBERSHIP})</option>}
                {categoryCounts.PT > 0 && <option value="PT">Personal Training ({categoryCounts.PT})</option>}
                {categoryCounts.SGF > 0 && <option value="SGF">SGF ({categoryCounts.SGF})</option>}
                {categoryCounts.MMA > 0 && <option value="MMA">MMA ({categoryCounts.MMA})</option>}
                {categoryCounts.CLASSES > 0 && <option value="CLASSES">Classes ({categoryCounts.CLASSES})</option>}
                {categoryCounts.GYMNASTICS > 0 && <option value="GYMNASTICS">Gymnastics ({categoryCounts.GYMNASTICS})</option>}
                {categoryCounts.NUTRITION > 0 && <option value="NUTRITION">Nutrition ({categoryCounts.NUTRITION})</option>}
                {categoryCounts.PHYSIO > 0 && <option value="PHYSIO">Physiotherapy ({categoryCounts.PHYSIO})</option>}
                {categoryCounts.DROPIN > 0 && <option value="DROPIN">Drop-in / Complimentary ({categoryCounts.DROPIN})</option>}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Type Filter
              </Label>
              <select
                value={pkgSubTypeFilter}
                onChange={(e) => setPkgSubTypeFilter(e.target.value as PackageSubTypeFilter)}
                className="w-full h-9 rounded-xl border border-border/60 bg-background px-2.5 text-xs font-semibold text-foreground"
              >
                <option value="ALL">All Types</option>
                <option value="Primary">Primary (Membership)</option>
                <option value="Secondary">Secondary (Add-on)</option>
                <option value="Group">Group</option>
                <option value="Partner">Partner</option>
                <option value="Private">Private (1-on-1)</option>
                <option value="Youth">Youth / Kids</option>
              </select>
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Training Time
                </Label>
                {(packageTypeFilter !== 'ALL' || pkgSubTypeFilter !== 'ALL' || pkgTimeFilter !== 'ALL') && (
                  <button
                    type="button"
                    onClick={() => {
                      setPackageTypeFilter('ALL');
                      setPkgSubTypeFilter('ALL');
                      setPkgTimeFilter('ALL');
                      setIsPtSelected(false);
                    }}
                    className="text-[10px] font-bold text-primary hover:underline cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </div>
              <select
                value={pkgTimeFilter}
                onChange={(e) => setPkgTimeFilter(e.target.value as PackageTimeFilter)}
                className="w-full h-9 rounded-xl border border-border/60 bg-background px-2.5 text-xs font-semibold text-foreground"
              >
                <option value="ALL">All Times</option>
                <option value="AM">AM / Morning</option>
                <option value="FULL_DAY">Full Day / Open</option>
              </select>
            </div>
          </div>

          {/* Clickable Quick Category Pills */}
          <div className={`flex flex-wrap gap-1 bg-muted/40 ${compact ? 'p-1.5' : 'p-2'} rounded-xl border border-border/50`}>
            {[
              { id: 'ALL' as const, label: 'All', count: categoryCounts.ALL },
              { id: 'MEMBERSHIP' as const, label: 'Membership', count: categoryCounts.MEMBERSHIP },
              { id: 'PT' as const, label: 'PT', count: categoryCounts.PT },
              { id: 'SGF' as const, label: 'SGF', count: categoryCounts.SGF },
              { id: 'MMA' as const, label: 'MMA', count: categoryCounts.MMA },
              { id: 'CLASSES' as const, label: 'Classes', count: categoryCounts.CLASSES },
              { id: 'GYMNASTICS' as const, label: 'Gymnastics', count: categoryCounts.GYMNASTICS },
              { id: 'NUTRITION' as const, label: 'Nutrition', count: categoryCounts.NUTRITION },
              { id: 'PHYSIO' as const, label: 'Physio', count: categoryCounts.PHYSIO },
              { id: 'DROPIN' as const, label: 'Complimentary', count: categoryCounts.DROPIN },
            ]
              .filter((tab) => tab.id === 'ALL' || tab.count > 0)
              .map((tab) => {
                const isSel = packageTypeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setPackageTypeFilter(tab.id);
                      setSearchQuery('');
                      setIsPtSelected(tab.id === 'PT');
                    }}
                    className={`${compact ? 'py-1 px-2 text-[11px]' : 'py-1.5 px-3 text-xs'} rounded-lg font-semibold transition-all inline-flex items-center gap-1 cursor-pointer ${
                      isSel
                        ? 'bg-primary text-primary-foreground shadow-sm font-bold'
                        : 'bg-background/80 text-muted-foreground hover:text-foreground hover:bg-background border border-border/50'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`text-[10px] font-mono px-1 rounded-full ${
                        isSel ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-muted text-muted-foreground'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
          </div>
        </div>
      )}

      {/* Package Selection Listbox (zero Radix Select subtree lag) */}
      <div className="space-y-2 pt-1" ref={dropdownContainerRef}>
        <div className="flex items-center justify-between">
          <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-emerald-500" />
            {isSearching
              ? `Matching Search Packages (${effectiveFilteredPackages.length})`
              : `${showCategoryTabs ? 'Step 2' : 'Step 3'}: Select Package (${effectiveFilteredPackages.length})`}
          </Label>
          {effectiveFilteredPackages.length === 0 && (
            <span className="text-[11px] text-amber-500 font-medium">
              {isSearching ? 'No packages matched search' : 'No direct package for this combination'}
            </span>
          )}
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setIsDropdownOpen((prev) => !prev)}
            className="w-full h-12 px-3.5 rounded-xl bg-background border border-primary/30 hover:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/30 text-sm font-semibold shadow-inner flex items-center justify-between gap-2 text-left cursor-pointer transition-colors"
          >
            <span className={`truncate ${selectedPackageName ? 'text-foreground' : 'text-muted-foreground font-normal'}`}>
              {selectedPackageName || (effectiveFilteredPackages.length > 0 ? 'Select package...' : 'No matching packages — click for options')}
            </span>
            <ChevronDown className={`h-4 w-4 text-muted-foreground shrink-0 transition-transform duration-150 ${isDropdownOpen ? 'rotate-180' : ''}`} />
          </button>

          {isDropdownOpen && (
            <div className="mt-1.5 rounded-2xl border border-border bg-popover text-popover-foreground shadow-xl max-h-80 overflow-y-auto p-1.5 space-y-1 z-50">
              <div className="sticky top-0 z-10 bg-popover pb-1.5 border-b border-border/60 mb-1">
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                  <Input
                    ref={dropdownSearchInputRef}
                    value={dropdownFilterQuery}
                    onChange={(e) => setDropdownFilterQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const top = effectiveFilteredPackages[0];
                        if (top) {
                          e.preventDefault();
                          handleDirectSelect(top);
                          setIsDropdownOpen(false);
                        }
                      } else if (e.key === 'Escape') {
                        setIsDropdownOpen(false);
                      }
                    }}
                    placeholder="Type to filter list (e.g. 3m, 6m, pt, morning)..."
                    className="h-8 pl-8 pr-7 text-xs bg-background border-input rounded-lg"
                  />
                  {dropdownFilterQuery && (
                    <button
                      type="button"
                      onClick={() => setDropdownFilterQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
              {effectiveFilteredPackages.length > 0 ? (
                effectiveFilteredPackages.map((pkg) => {
                  const isSelected = selectedPackageName === pkg.name;
                  const metaBadges = getPackageMetadataBadges(pkg);
                  return (
                    <button
                      key={pkg.id}
                      type="button"
                      onClick={() => {
                        handleDirectSelect(pkg);
                        setIsDropdownOpen(false);
                      }}
                      className={`w-full text-left py-2.5 px-3 rounded-xl cursor-pointer transition-colors flex flex-col gap-1 ${
                        isSelected
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40'
                          : 'hover:bg-accent/60'
                      }`}
                    >
                      <div className="flex items-center justify-between w-full gap-4">
                        <span className="font-semibold text-xs text-foreground truncate">{pkg.name}</span>
                        <div className="flex items-center gap-2 text-right shrink-0">
                          <span className="text-[11px] text-muted-foreground">
                            {pkg.sessions === -1 || pkg.sessions === 0 ? 'Unlimited' : `${pkg.sessions} ses`} • {pkg.expiryDays}d
                          </span>
                          {pkg.price > 0 && (
                            <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                              {pkg.price.toLocaleString()} LE
                            </span>
                          )}
                        </div>
                      </div>
                      {metaBadges.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          {metaBadges.map((b) => (
                            <span
                              key={b.key}
                              className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${b.className}`}
                            >
                              {b.label}
                            </span>
                          ))}
                        </div>
                      )}
                    </button>
                  );
                })
              ) : (
                <div className="p-3 text-center text-xs text-muted-foreground">
                  {isSearching ? (
                    <>
                      <p>No package matches search query "<strong>{searchQuery}</strong>".</p>
                      <p className="mt-1 text-[11px] text-primary">Try another keyword, or clear search to browse all tiers.</p>
                    </>
                  ) : (
                    <>
                      <p>No package matches <strong>{category}</strong> at <strong>{branch}</strong>.</p>
                      <p className="mt-1 text-[11px] text-primary">Try changing the Branch or Category, or create a custom package.</p>
                    </>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  onPackageSelect(null, isPtSelected);
                  setIsDropdownOpen(false);
                }}
                className="w-full text-left py-2 px-3 rounded-xl text-xs italic text-muted-foreground hover:bg-accent/60 border-t border-border/40 mt-1 cursor-pointer"
              >
                + Custom Package Entry...
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Selected Package Confirmation Card */}
      {activePackage && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/20 p-3 flex flex-col gap-2 text-xs animate-in fade-in duration-200">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
              <div>
                <p className="font-bold text-foreground">{activePackage.name}</p>
                <p className="text-[11px] text-muted-foreground">
                  {showCategoryTabs ? (
                    <>
                      Category: <span className="font-semibold text-foreground">{getEffectivePackageCategory(activePackage)}</span> •{' '}
                      Valid: <span className="font-semibold text-foreground">{activePackage.expiryDays} Days</span>
                    </>
                  ) : (
                    <>
                      Tier: <span className="font-semibold text-foreground">{category}</span> •{' '}
                      Location: <span className="font-semibold text-foreground">{branch}</span> •{' '}
                      Valid: <span className="font-semibold text-foreground">{activePackage.expiryDays} Days</span>
                    </>
                  )}
                </p>
              </div>
            </div>
            {activePackage.price > 0 && (
              <div className="text-right">
                <span className="text-sm font-black text-emerald-600 dark:text-emerald-400">
                  {activePackage.price.toLocaleString()} LE
                </span>
              </div>
            )}
          </div>
          {getPackageMetadataBadges(activePackage).length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pl-6 pt-1 border-t border-emerald-500/15">
              {getPackageMetadataBadges(activePackage).map((b) => (
                <span
                  key={b.key}
                  className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${b.className}`}
                >
                  {b.label}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const CascadingPackageSelector = React.memo(CascadingPackageSelectorComponent);
export default CascadingPackageSelector;

import React, { useState, useRef } from 'react';
import { useAppContext } from './context';
import { usePackageCategories } from './hooks/usePackageCategories';
import { PackageCategoryManagerDialog } from './components/packages/PackageCategoryManagerDialog';
import PackageBenefitsFormSection, { PackageEnhancementsState, DEFAULT_PACKAGE_ENHANCEMENTS } from './components/packages/PackageBenefitsFormSection';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Package, Branch } from './types';
import { Plus, Edit, Upload, X, Archive, RotateCcw, HelpCircle, ChevronDown, ChevronUp, Layers, Tag, FolderCog, PauseCircle, PlayCircle, Target, Calendar, User as UserIcon, Search, ArrowUpDown, CheckSquare } from 'lucide-react';
import { getTenantId, db } from './firebase';
import { writeBatch, doc } from 'firebase/firestore';
import { toast } from 'sonner';
import { cleanData } from './utils';
import { addAuditLog } from './services/auditService';
import { isTenantInzan } from './utils/inzanOrg';
import { hasPermission } from './utils/permissions';
import { getEffectivePackageHierarchy, getEffectivePackageCategory } from './utils/membershipRules';
import { rankPackagesForSearch } from './utils/packageSearch';
import { uploadTenantAsset } from './services/storageService';
import { ConfirmDialog } from './components/ConfirmDialog';
import ImageCropperDialog from './components/ImageCropperDialog';
import { RedgitsLiveSyncDialog } from './components/RedgitsLiveSyncDialog';

export const INZAN_PACKAGE_CATEGORIES = [
  'Membership',
  'Personal Training',
  'SGF Academy',
  'Gymnastics',
  'Nutrition',
  'Complimentary',
  'Classes',
  'Physiotherapy',
  'Gym Memberships',
  'Personal Training (PT)',
  'Drop-in / Day Pass',
  'Other'
] as const;

export function normalizePackageCategoryKey(cat?: string): string {
  const lower = String(cat || '').toLowerCase().trim();
  if (lower === 'sgf' || lower === 'sgf academy' || lower === 'sgf (small group fitness)') {
    return 'sgf';
  }
  if (lower === 'membership' || lower === 'gym memberships') {
    return 'membership';
  }
  if (lower === 'personal training' || lower === 'personal training (pt)') {
    return 'personal training';
  }
  return lower;
}

export function matchesPackageCategory(pkgCat: string | undefined, selectedCat: string): boolean {
  if (selectedCat === 'ALL') return true;
  return normalizePackageCategoryKey(pkgCat) === normalizePackageCategoryKey(selectedCat);
}

export const STANDARD_PACKAGE_CATEGORIES = [
  'Gym Memberships',
  'Personal Training (PT)',
  'Drop-in / Day Pass',
  'Classes',
  'Nutrition',
  'Other'
] as const;

export const PACKAGE_CATEGORIES = INZAN_PACKAGE_CATEGORIES;

export default function Packages() {
  const { currentUser, branches, features, packages, permissionTemplates, addPackage, updatePackage, togglePackageHold, deletePackage, restorePackage, clearHeaderSearch } = useAppContext();
  const { categoryNames } = usePackageCategories();
  const isInzanTenant = isTenantInzan() || getTenantId().toLowerCase().includes('inzan');
  const isInzan =
    features?.packageBenefitsEngine !== undefined || features?.secondaryPackages !== undefined
      ? Boolean(features?.packageBenefitsEngine ?? features?.secondaryPackages ?? isInzanTenant)
      : isInzanTenant;
  const availableCategories = isInzan ? INZAN_PACKAGE_CATEGORIES : STANDARD_PACKAGE_CATEGORIES;
  const effectiveCategories: readonly string[] = isInzan && categoryNames && categoryNames.length > 0 ? categoryNames : availableCategories;

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isCatManagerOpen, setIsCatManagerOpen] = useState(false);
  const [isConfirmDeleteOpen, setIsConfirmDeleteOpen] = useState(false);
  const [packageToDelete, setPackageToDelete] = useState<string | null>(null);
  const [archiveReason, setArchiveReason] = useState('');
  const [editingPackage, setEditingPackage] = useState<Package | null>(null);

  const [name, setName] = useState('');
  const [benefitSubtitle, setBenefitSubtitle] = useState('');
  const [sessions, setSessions] = useState<number | ''>('');
  const [unlimitedSessions, setUnlimitedSessions] = useState(false);
  const [price, setPrice] = useState<number | ''>('');
  const [memberPrice, setMemberPrice] = useState<number | ''>('');
  const [withPtPrice, setWithPtPrice] = useState<number | ''>('');
  const [expiryDays, setExpiryDays] = useState<number | ''>('');
  const [branch, setBranch] = useState<Branch | 'ALL'>('ALL');
  const [packageType, setPackageType] = useState<Package['type']>('Group');
  const [category, setCategory] = useState<string>('Gym Memberships');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<'default' | 'price-asc' | 'price-desc' | 'duration-desc' | 'name-asc' | 'type'>('default');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'Primary' | 'Secondary'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Active' | 'Hold'>('ALL');
  const [selectedPackageIds, setSelectedPackageIds] = useState<Set<string>>(() => new Set());
  const [imageUrl, setImageUrl] = useState('');
  const [enhancements, setEnhancements] = useState<PackageEnhancementsState>(DEFAULT_PACKAGE_ENHANCEMENTS);
  const [uploading, setUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [cropSrc, setCropSrc] = useState('');
  const [isCropOpen, setIsCropOpen] = useState(false);

  const addFileInputRef = useRef<HTMLInputElement>(null);
  const editFileInputRef = useRef<HTMLInputElement>(null);

  const canCreatePackage = hasPermission(currentUser, 'packages.create', permissionTemplates);
  const canEditPackage = hasPermission(currentUser, 'packages.edit', permissionTemplates);
  const canDeletePackage = hasPermission(currentUser, 'packages.delete', permissionTemplates);
  const canViewPackages =
    hasPermission(currentUser, 'packages.view', permissionTemplates) ||
    canCreatePackage ||
    canEditPackage;

  if (!canViewPackages) {
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-muted-foreground">You do not have permission to view this page.</p>
      </div>
    );
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = () => {
        setCropSrc(reader.result as string);
        setIsCropOpen(true);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleCroppedImageUpload = async (blob: Blob) => {
    setUploading(true);
    try {
      const path = `packages/pkg_${Date.now()}.jpg`;
      const url = await uploadTenantAsset(path, blob, {
        contentType: blob.type || 'image/jpeg',
        kind: 'banner',
      });
      setImageUrl(url);
    } catch (err: any) {
      console.error('Failed to upload image:', err);
      alert('Upload failed: ' + err.message);
    } finally {
      setUploading(false);
    }
  };

  const buildEnhancementPayload = (numericPrice: number) => {
    const enh: any = enhancements || DEFAULT_PACKAGE_ENHANCEMENTS;
    const freePtSessions = Number(enh.freePtSessions ?? enh.benefits?.freePtSessions ?? 0);
    const freezeAllowanceDays = Number(enh.freezeAllowanceDays ?? enh.benefits?.freezeAllowanceDays ?? 0);
    const minFreezeDays = Number(enh.minFreezeDays ?? enh.benefits?.minFreezeDays ?? 0);
    const maxFreezeDays = Number(enh.maxFreezeDays ?? enh.benefits?.maxFreezeDays ?? 0);
    const guestInvitations = Number(enh.guestInvitations ?? enh.benefits?.guestInvitations ?? 0);
    const freeClassTrials = Number(enh.freeClassTrials ?? enh.benefits?.freeClassTrials ?? 0);
    const pkgStatus: 'Active' | 'Hold' = enh.status === 'Hold' ? 'Hold' : 'Active';
    const isTimeRestricted = Boolean(enh.isTimeRestricted);

    return {
      hierarchy: (enh.hierarchy || 'Primary') as Package['hierarchy'],
      status: pkgStatus,
      isActive: pkgStatus !== 'Hold',
      is_active: pkgStatus !== 'Hold',
      benefits: {
        freePtSessions,
        freezeAllowanceDays,
        minFreezeDays,
        maxFreezeDays,
        guestInvitations,
        freeClassTrials,
      },
      freePtSessions,
      freezeAllowanceDays,
      minFreezeDays,
      maxFreezeDays,
      guestInvitations,
      freeClassTrials,
      isTimeRestricted,
      allowedStartTime: isTimeRestricted ? (enh.allowedStartTime || '06:00') : undefined,
      allowedEndTime: isTimeRestricted ? (enh.allowedEndTime || '14:00') : undefined,
      targetTeam: (enh.targetTeam || 'Sales') as Package['targetTeam'],
      targetAmount: enh.targetAmount !== undefined && enh.targetAmount !== '' ? Number(enh.targetAmount) : numericPrice,
    };
  };

  const handleAdd = async () => {
    if (!canCreatePackage) return;
    if (name && (unlimitedSessions || sessions !== '') && price !== '' && expiryDays !== '') {
      setIsSubmitting(true);
      try {
        const numericPrice = Number(price);
        const resolvedStoredType: Package['type'] = isInzan
          ? (getEffectivePackageCategory({ name, category }) === 'Personal Training' ? 'Private' : 'Group')
          : packageType;
        const dualPricingFields: Partial<Package> = {};
        if (isInzan) {
          const isNutr = category.toLowerCase().includes('nutrition') || name.toLowerCase().includes('nutrition');
          if (memberPrice !== '' && Number(memberPrice) > 0) {
            dualPricingFields.memberPrice = Number(memberPrice);
            dualPricingFields.outsiderPrice = numericPrice;
          }
          if (withPtPrice !== '' && Number(withPtPrice) > 0) {
            dualPricingFields.withPtPrice = Number(withPtPrice);
            dualPricingFields.withoutPtPrice = numericPrice;
          } else if (isNutr && memberPrice !== '' && Number(memberPrice) > 0) {
            dualPricingFields.withPtPrice = Number(memberPrice);
            dualPricingFields.withoutPtPrice = numericPrice;
          }
        }
        await addPackage({
          name,
          benefitSubtitle: benefitSubtitle.trim() || undefined,
          sessions: unlimitedSessions ? 0 : Number(sessions),
          price: numericPrice,
          ...dualPricingFields,
          expiryDays: Number(expiryDays),
          branch,
          category,
          type: resolvedStoredType,
          imageUrl: imageUrl || undefined,
          ...(isInzan ? buildEnhancementPayload(numericPrice) : {}),
        });
        setIsAddOpen(false);
        resetForm();
      } catch (err: any) {
        // Error is surfaced via sonner toast in usePackages
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  const handleEdit = async () => {
    if (!canEditPackage) return;
    if (editingPackage && name && (unlimitedSessions || sessions !== '') && price !== '' && expiryDays !== '') {
      setIsSubmitting(true);
      try {
        const numericPrice = Number(price);
        const resolvedStoredType: Package['type'] = isInzan
          ? (getEffectivePackageCategory({ name, category }) === 'Personal Training' ? 'Private' : 'Group')
          : packageType;
        const dualPricingFields: Partial<Package> = {};
        if (isInzan) {
          dualPricingFields.memberPrice = memberPrice !== '' && Number(memberPrice) > 0 ? Number(memberPrice) : undefined;
          if (memberPrice !== '' && Number(memberPrice) > 0) dualPricingFields.outsiderPrice = numericPrice;
          dualPricingFields.withPtPrice = withPtPrice !== '' && Number(withPtPrice) > 0 ? Number(withPtPrice) : undefined;
          if (withPtPrice !== '' && Number(withPtPrice) > 0) dualPricingFields.withoutPtPrice = numericPrice;
        }
        await updatePackage(editingPackage.id, {
          name,
          benefitSubtitle: benefitSubtitle.trim() || undefined,
          sessions: unlimitedSessions ? 0 : Number(sessions),
          price: numericPrice,
          ...dualPricingFields,
          expiryDays: Number(expiryDays),
          branch,
          category,
          type: resolvedStoredType,
          imageUrl: imageUrl || undefined,
          ...(isInzan ? buildEnhancementPayload(numericPrice) : {}),
        });
        setIsEditOpen(false);
        setEditingPackage(null);
        resetForm();
      } catch (err: any) {
        // Error is surfaced via sonner toast in usePackages
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  const isArchived = (pkg: Package) => {
    return Boolean(pkg.archivedAt);
  };

  const isOnHold = (pkg: Package) => {
    if (isArchived(pkg)) return false;
    return pkg.status === 'Hold' || (pkg.status as string) === 'Inactive' || pkg.isActive === false || pkg.is_active === false;
  };

  const togglePackageSelected = (pkgId: string) => {
    setSelectedPackageIds((prev) => {
      const next = new Set(prev);
      if (next.has(pkgId)) next.delete(pkgId);
      else next.add(pkgId);
      return next;
    });
  };

  const handleBulkSetHold = async (hold: boolean) => {
    if (!canEditPackage) return;
    const ids = Array.from(selectedPackageIds).filter((id) => {
      const p = packages.find((item) => item.id === id);
      return p && !isArchived(p);
    });
    if (ids.length === 0) return;

    setIsSubmitting(true);
    try {
      const newStatus = hold ? 'Hold' : 'Active';
      const nowIso = new Date().toISOString();
      for (let i = 0; i < ids.length; i += 400) {
        const chunk = ids.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const id of chunk) {
          batch.update(
            doc(db, 'packages', id),
            cleanData({
              status: newStatus,
              isActive: !hold,
              is_active: !hold,
              updatedAt: nowIso,
            })
          );
        }
        await batch.commit();
      }
      await addAuditLog(
        'UPDATE',
        'CLIENT',
        ids[0] || '',
        `Bulk updated ${ids.length} package(s) to ${newStatus}`,
        currentUser?.name
      );
      toast.success(`${ids.length} package(s) set to ${hold ? 'On Hold' : 'Active'}`);
      setSelectedPackageIds(new Set());
    } catch (err: any) {
      toast.error(`Bulk package update failed: ${err?.message || 'Unknown error'}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleHold = async (pkg: Package) => {
    if (!canEditPackage) return;
    const currentlyHold = isOnHold(pkg);
    setIsSubmitting(true);
    try {
      if (togglePackageHold) {
        await togglePackageHold(pkg.id, !currentlyHold);
      } else {
        await updatePackage(pkg.id, {
          status: !currentlyHold ? 'Hold' : 'Active',
          isActive: currentlyHold,
          is_active: currentlyHold,
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canDeletePackage) return;
    setPackageToDelete(id);
    setArchiveReason('');
    setIsConfirmDeleteOpen(true);
  };

  const confirmDelete = async () => {
    if (!canDeletePackage) return;
    if (packageToDelete) {
      setIsSubmitting(true);
      try {
        await deletePackage(packageToDelete, archiveReason || undefined);
        setPackageToDelete(null);
        setArchiveReason('');
        setIsConfirmDeleteOpen(false);
      } catch (err) {
        // error surfaced
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  const handleRestore = async (id: string) => {
    if (!canDeletePackage) return;
    setIsSubmitting(true);
    try {
      await restorePackage(id);
    } finally {
      setIsSubmitting(false);
    }
  };

  const openEdit = (pkg: Package) => {
    if (!canEditPackage) return;
    setEditingPackage(pkg);
    setName(pkg.name);
    setBenefitSubtitle(pkg.benefitSubtitle || '');
    const isUnlimited = pkg.sessions === 0;
    setUnlimitedSessions(isUnlimited);
    setSessions(isUnlimited ? '' : pkg.sessions);
    setPrice(pkg.price);
    setMemberPrice(pkg.memberPrice ?? '');
    setWithPtPrice(pkg.withPtPrice ?? '');
    setExpiryDays(pkg.expiryDays);
    setBranch(pkg.branch);
    setCategory(pkg.category || (pkg.type === 'Private' ? 'Personal Training (PT)' : 'Gym Memberships'));
    setPackageType(pkg.type || 'Group');
    setImageUrl(pkg.imageUrl || '');

    const freePtSessions = pkg.freePtSessions ?? pkg.benefits?.freePtSessions ?? 0;
    const freezeAllowanceDays = pkg.freezeAllowanceDays ?? pkg.benefits?.freezeAllowanceDays ?? 0;
    const minFreezeDays = pkg.minFreezeDays ?? pkg.benefits?.minFreezeDays ?? 7;
    const maxFreezeDays = pkg.maxFreezeDays ?? pkg.benefits?.maxFreezeDays ?? 30;
    const guestInvitations = pkg.guestInvitations ?? pkg.benefits?.guestInvitations ?? 0;
    const freeClassTrials = pkg.freeClassTrials ?? pkg.benefits?.freeClassTrials ?? 0;

    setEnhancements({
      ...DEFAULT_PACKAGE_ENHANCEMENTS,
      hierarchy: getEffectivePackageHierarchy(pkg),
      status: isOnHold(pkg) ? 'Hold' : 'Active',
      freePtSessions,
      freezeAllowanceDays,
      minFreezeDays,
      maxFreezeDays,
      guestInvitations,
      freeClassTrials,
      isTimeRestricted: Boolean(pkg.isTimeRestricted),
      allowedStartTime: pkg.allowedStartTime || '06:00',
      allowedEndTime: pkg.allowedEndTime || '14:00',
      targetTeam: pkg.targetTeam || 'Sales',
      targetAmount: pkg.targetAmount ?? pkg.price ?? 0,
    });

    setIsEditOpen(true);
  };

  const resetForm = () => {
    setName('');
    setBenefitSubtitle('');
    setSessions('');
    setUnlimitedSessions(false);
    setPrice('');
    setMemberPrice('');
    setWithPtPrice('');
    setExpiryDays('');
    setBranch('ALL');
    setCategory(effectiveCategories[0] || 'Gym Memberships');
    setPackageType('Group');
    setImageUrl('');
    setEnhancements(DEFAULT_PACKAGE_ENHANCEMENTS);
    setUploading(false);
  };

  const getCategoryBadgeClass = (cat?: string) => {
    switch (cat) {
      case 'Membership':
      case 'Gym Memberships':
        return 'bg-blue-500/10 text-blue-500 border-blue-500/20';
      case 'Personal Training':
      case 'Personal Training (PT)':
        return 'bg-purple-500/10 text-purple-500 border-purple-500/20';
      case 'SGF':
      case 'SGF Academy':
      case 'SGF (Small Group Fitness)':
        return 'bg-amber-500/10 text-amber-500 border-amber-500/20';
      case 'Gymnastics':
        return 'bg-cyan-500/10 text-cyan-500 border-cyan-500/20';
      case 'Drop-in / Day Pass':
        return 'bg-yellow-500/10 text-yellow-500 border-yellow-500/20';
      case 'Nutrition':
        return 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20';
      case 'Classes':
        return 'bg-rose-500/10 text-rose-500 border-rose-500/20';
      case 'Physiotherapy':
        return 'bg-indigo-500/10 text-indigo-500 border-indigo-500/20';
      case 'Complimentary':
        return 'bg-teal-500/10 text-teal-500 border-teal-500/20';
      default:
        return 'bg-muted text-muted-foreground border-border';
    }
  };

  const renderBenefitsBadges = (pkg: Package) => {
    const pt = pkg.freePtSessions ?? pkg.benefits?.freePtSessions ?? 0;
    const freeze = pkg.freezeAllowanceDays ?? pkg.benefits?.freezeAllowanceDays ?? 0;
    const minF = pkg.minFreezeDays ?? pkg.benefits?.minFreezeDays ?? 0;
    const maxF = pkg.maxFreezeDays ?? pkg.benefits?.maxFreezeDays ?? 0;
    const invites = pkg.guestInvitations ?? pkg.benefits?.guestInvitations ?? 0;
    const trials = pkg.freeClassTrials ?? pkg.benefits?.freeClassTrials ?? 0;
    const timeRestricted = Boolean(pkg.isTimeRestricted);

    const badges: React.ReactNode[] = [];
    if (pt > 0) {
      badges.push(
        <span key="pt" className="inline-flex items-center rounded-md bg-purple-500/10 border border-purple-500/20 px-1.5 py-0.5 text-[11px] font-medium text-purple-600 dark:text-purple-400">
          🎁 {pt} PT
        </span>
      );
    }
    if (freeze > 0) {
      const rangeText = minF > 0 || maxF > 0 ? ` (${minF || 1}-${maxF || freeze}d)` : '';
      badges.push(
        <span key="freeze" className="inline-flex items-center rounded-md bg-sky-500/10 border border-sky-500/20 px-1.5 py-0.5 text-[11px] font-medium text-sky-600 dark:text-sky-400">
          ❄️ {freeze}d Freeze{rangeText}
        </span>
      );
    }
    if (invites > 0) {
      badges.push(
        <span key="invites" className="inline-flex items-center rounded-md bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
          🎟️ {invites} Invites
        </span>
      );
    }
    if (trials > 0) {
      badges.push(
        <span key="trials" className="inline-flex items-center rounded-md bg-rose-500/10 border border-rose-500/20 px-1.5 py-0.5 text-[11px] font-medium text-rose-600 dark:text-rose-400">
          🏋️ {trials} Class Trials
        </span>
      );
    }
    if (timeRestricted) {
      badges.push(
        <span key="time" className="inline-flex items-center rounded-md bg-orange-500/10 border border-orange-500/20 px-1.5 py-0.5 text-[11px] font-medium text-orange-600 dark:text-orange-400">
          ⏰ {pkg.allowedStartTime || '06:00'}-{pkg.allowedEndTime || '14:00'}
        </span>
      );
    }

    if (badges.length === 0) {
      return <span className="text-xs text-muted-foreground">—</span>;
    }

    return <div className="flex flex-wrap gap-1 max-w-[260px]">{badges}</div>;
  };

  const filteredPackages = packages
    .filter(pkg => features?.ptPackages !== false || pkg.type !== 'Private')
    .filter(pkg => {
      if (selectedCategory === 'ALL') return true;
      const cat = pkg.category || (pkg.type === 'Private' ? 'Personal Training (PT)' : 'Gym Memberships');
      return matchesPackageCategory(cat, selectedCategory);
    })
    .filter(pkg => {
      if (statusFilter === 'ALL') return true;
      if (statusFilter === 'Hold') return isOnHold(pkg);
      return !isArchived(pkg) && !isOnHold(pkg);
    })
    .filter(pkg => {
      if (!isInzan || typeFilter === 'ALL') return true;
      const h = getEffectivePackageHierarchy(pkg);
      return h === typeFilter;
    })
    .filter(pkg => {
      if (!isInzan || !searchQuery.trim()) return true;
      return rankPackagesForSearch([pkg], searchQuery, 1).length > 0;
    })
    .sort((a, b) => {
      if (sortBy === 'price-asc') return (a.price || 0) - (b.price || 0);
      if (sortBy === 'price-desc') return (b.price || 0) - (a.price || 0);
      if (sortBy === 'duration-desc') return (b.expiryDays || 0) - (a.expiryDays || 0);
      if (sortBy === 'name-asc') return (a.name || '').localeCompare(b.name || '');
      if (sortBy === 'type') {
        const hA = getEffectivePackageHierarchy(a);
        const hB = getEffectivePackageHierarchy(b);
        if (hA !== hB) return hA === 'Primary' ? -1 : 1;
        const cA = a.category || '';
        const cB = b.category || '';
        if (cA !== cB) return cA.localeCompare(cB);
        return (a.price || 0) - (b.price || 0);
      }
      // Default logical sort order
      const getOrder = (pkg: Package): number => {
        const n = (pkg.name || '').toLowerCase();
        if (n.includes('golden package')) return 10;
        if (n.includes('welcome session') || n.includes('program (1)')) return 20;
        if (n.includes('2 month (20s)') || n.includes('program (2)')) return 30;
        if (n.includes('3 month (30s)') || n.includes('program (3)')) return 40;
        if (n.includes('fighter team')) {
          if (n.includes('3 month')) return 50;
          if (n.includes('6 month')) return 51;
          if (n.includes('12 month')) return 52;
          return 55;
        }
        if (n.includes('kids mivida')) return 100 + (pkg.sessions || 0);
        if (n.includes('extra ')) return (n.includes('pro') ? 250 : 200) + (pkg.sessions || 0);
        const isPT = getEffectivePackageCategory(pkg) === 'Personal Training' || /\bpt\b/i.test(n);
        if (!isPT) {
          if (n.includes('drop') || pkg.sessions === 1) return 301;
          if (pkg.sessions === 5) return 305;
          if (pkg.sessions === 10) return 310;
          if (pkg.sessions === 20) return 320;
          if (pkg.sessions === 30) return 330;
          if (n.includes('6 month') || pkg.sessions >= 90) return 360;
          return 300 + (pkg.sessions || 0);
        }
        if (n.includes('drop') || pkg.sessions === 1) return 401;
        return 400 + (pkg.sessions || 0);
      };
      return getOrder(a) - getOrder(b);
    });

  return (
    <div className="space-y-4">
      <div className={isInzan ? 'rounded-2xl border border-border/80 bg-card p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4' : 'flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3'}>
        <div>
          {isInzan && (
            <p className="inzan-eyebrow text-muted-foreground mb-1">[ INZAN ATHLETICS · PACKAGES ]</p>
          )}
          <h2 className={isInzan ? 'inzan-display text-xl sm:text-2xl tracking-tight' : 'text-2xl font-bold tracking-tight'}>
            Package Management
          </h2>
          <p className="text-sm text-muted-foreground">
            Configure memberships, PT tiers, day passes, and service entitlements
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isInzan && canEditPackage && <RedgitsLiveSyncDialog variant="button" />}
          <Button
            variant="outline"
            size={isInzan ? 'default' : 'sm'}
            onClick={() => setShowGuide(!showGuide)}
            className={isInzan ? 'h-11 px-4 rounded-xl text-sm font-bold gap-2' : 'gap-1.5'}
          >
            <HelpCircle className={isInzan ? 'h-4 w-4' : 'h-4 w-4 text-primary'} />
            <span>Guide</span>
            {showGuide ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </Button>

          {isInzan && canEditPackage && (
            <Button
              variant="outline"
              size="default"
              onClick={() => setIsCatManagerOpen(true)}
              className="h-11 px-4 rounded-xl text-sm font-bold gap-2"
            >
              <FolderCog className="h-4 w-4" />
              <span>Manage Categories</span>
            </Button>
          )}

          {canCreatePackage && (
          <Dialog open={isAddOpen} onOpenChange={(open) => { setIsAddOpen(open); if (!open) resetForm(); }}>
            <DialogTrigger render={<Button className={isInzan ? 'h-12 px-6 rounded-2xl text-sm font-extrabold gap-2 shadow-sm' : 'gap-1.5'} />}>
              <Plus className="h-4 w-4" /> Add Package
            </DialogTrigger>
            <DialogContent className="w-[95vw] sm:max-w-xl md:max-w-3xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-8">
              <DialogHeader>
                <DialogTitle className="text-xl md:text-2xl font-bold">Add New Package</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 py-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Package Name (Standard Display Name)</Label>
                    <Input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Basic or Basic Annual Membership" />
                  </div>
                  <div className="space-y-2">
                    <Label>Category</Label>
                    <Select value={category} onValueChange={(v: any) => v && setCategory(v)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {effectiveCategories.map(cat => (
                          <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Benefits Subtitle / Wave Details (Optional)</Label>
                  <Input
                    value={benefitSubtitle}
                    onChange={e => setBenefitSubtitle(e.target.value)}
                    placeholder="e.g. Includes 2 Free PT, 30d Freeze & 3 Guest Invites (changeable per wave without renaming package)"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Sessions</Label>
                    <div className="flex items-center gap-2 mb-1">
                      <input
                        type="checkbox"
                        id="unlimited-add"
                        checked={unlimitedSessions}
                        onChange={e => { setUnlimitedSessions(e.target.checked); if (e.target.checked) setSessions(''); }}
                        className="h-4 w-4 rounded border-gray-300"
                      />
                      <label htmlFor="unlimited-add" className="text-sm text-muted-foreground cursor-pointer select-none">∞ Unlimited (time-governed)</label>
                    </div>
                    <Input type="number" value={sessions} disabled={unlimitedSessions} placeholder={unlimitedSessions ? 'Unlimited' : ''} onChange={e => setSessions(e.target.value ? Number(e.target.value) : '')} />
                  </div>
                  <div className="space-y-2">
                    <Label>Price (LE)</Label>
                    <Input type="number" value={price} onChange={e => setPrice(e.target.value ? Number(e.target.value) : '')} />
                  </div>
                </div>
                {isInzan && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Member Rate (LE, Optional)</Label>
                      <Input type="number" placeholder="e.g. 2750" value={memberPrice} onChange={e => setMemberPrice(e.target.value ? Number(e.target.value) : '')} />
                    </div>
                    <div className="space-y-2">
                      <Label>With PT Rate (LE, Optional)</Label>
                      <Input type="number" placeholder="e.g. 2750 for Nutrition" value={withPtPrice} onChange={e => setWithPtPrice(e.target.value ? Number(e.target.value) : '')} />
                    </div>
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Expiry (Days)</Label>
                    <Input type="number" value={expiryDays} onChange={e => setExpiryDays(e.target.value ? Number(e.target.value) : '')} />
                  </div>
                  <div className="space-y-2">
                    <Label>Branch</Label>
                    <Select value={branch} onValueChange={(v: any) => setBranch(v)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">All Branches</SelectItem>
                        {branches.map(b => (
                          <SelectItem key={b} value={b}>{b}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {!isInzan && features?.ptPackages !== false && (
                  <div className="space-y-2">
                    <Label>Type</Label>
                    <Select value={packageType} onValueChange={(v: any) => v && setPackageType(v)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Private">Private</SelectItem>
                        <SelectItem value="Group">Group</SelectItem>
                        <SelectItem value="Other">Other</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {isInzan && <PackageBenefitsFormSection value={enhancements} onChange={setEnhancements} />}

                <div className="space-y-2">
                  <Label>Package Image (optional)</Label>
                  <div className="flex items-center gap-3">
                    {imageUrl ? (
                      <div className="relative h-16 w-16 rounded-lg overflow-hidden border">
                        <img src={imageUrl} alt="" className="h-full w-full object-cover" />
                        <button 
                          type="button"
                          className="absolute top-0.5 right-0.5 bg-black/60 rounded-full p-0.5 text-white" 
                          onClick={() => setImageUrl('')}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ) : (
                      <div className="h-16 w-16 rounded-lg border border-dashed flex items-center justify-center bg-muted/30">
                        <span className="text-[10px] text-muted-foreground text-center">No image</span>
                      </div>
                    )}
                    <input
                      type="file"
                      ref={addFileInputRef}
                      className="hidden"
                      accept="image/*"
                      onChange={handleFileSelect}
                    />
                    <Button 
                      type="button"
                      size="sm" 
                      variant="outline" 
                      className="gap-1.5"
                      onClick={() => addFileInputRef.current?.click()}
                      disabled={uploading}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {uploading ? 'Uploading...' : 'Upload Image'}
                    </Button>
                  </div>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setIsAddOpen(false)} disabled={isSubmitting}>Cancel</Button>
                <Button onClick={handleAdd} disabled={isSubmitting}>
                  {isSubmitting ? 'Saving...' : 'Save Package'}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          )}
        </div>
      </div>

      {showGuide && (
        <Card className="border border-primary/20 bg-primary/5 p-4 rounded-2xl">
          <div className="flex items-start gap-3">
            <Layers className="h-5 w-5 text-primary shrink-0 mt-0.5" />
            <div className="space-y-2 text-sm">
              <h4 className="font-semibold text-foreground">{isInzan ? 'Package Configuration & Inzan Operations Guide' : 'Package Configuration Guide'}</h4>
              <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
                <li><strong className="text-foreground">Categories:</strong> Segment packages cleanly across POS tabs (Gym Memberships, PT, Drop-in, Classes, Nutrition). This prevents cross-service booking confusion.</li>
                {isInzan && (
                  <>
                <li><strong className="text-foreground">Primary vs Secondary Hierarchy:</strong> Primary packages represent core memberships, while Secondary packages represent add-ons or supplementary services.</li>
                <li><strong className="text-foreground">Benefits & Entitlements:</strong> Configure complimentary PT sessions, freeze allowances (total days + min/max per request), guest invitations, class trials, and off-peak check-in windows.</li>
                <li><strong className="text-foreground">Target Attribution & Hold Status:</strong> Assign revenue targets to Sales, PT, Class Instructors, or Nutrition teams, and place seasonal packages On Hold without archiving them.</li>
                  </>
                )}
              </ul>
            </div>
          </div>
        </Card>
      )}

      {/* Search & Sort Toolbar (Inzan) */}
      {isInzan && (
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-muted/20 border border-border/60 p-3 rounded-2xl">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search packages by name, category, Primary/Secondary, or price..."
              value={searchQuery}
              onFocus={() => clearHeaderSearch()}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 h-9 bg-background rounded-xl text-sm"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-background border rounded-xl p-1">
              {(['ALL', 'Primary', 'Secondary'] as const).map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTypeFilter(tf)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    typeFilter === tf
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {tf === 'ALL' ? 'All Types' : tf}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1 bg-background border rounded-xl p-1">
              {([
                { id: 'ALL', label: 'All Statuses', title: 'Show all packages' },
                { id: 'Active', label: 'Active', title: 'Available for new sales & renewals' },
                { id: 'Hold', label: 'On Hold', title: 'Temporarily paused from new sales — 1-click reactivate anytime' },
              ] as const).map((sf) => (
                <button
                  key={sf.id}
                  type="button"
                  title={sf.title}
                  onClick={() => setStatusFilter(sf.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    statusFilter === sf.id
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {sf.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                className="h-9 rounded-xl border border-input bg-background px-3 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <option value="default">Sort: Default Order</option>
                <option value="price-asc">Price: Low to High</option>
                <option value="price-desc">Price: High to Low</option>
                <option value="type">Type: Primary → Secondary</option>
                <option value="duration-desc">Duration: Longest First</option>
                <option value="name-asc">Name: A → Z</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {/* Category Filter Pills */}
      <div className="flex flex-wrap items-center gap-2 pt-1 pb-1">
        <Button
          size="sm"
          variant={selectedCategory === 'ALL' ? 'default' : 'outline'}
          className="h-8 text-xs rounded-full"
          onClick={() => setSelectedCategory('ALL')}
        >
          All Categories ({packages.length})
        </Button>
        {effectiveCategories.map(cat => {
          const count = packages.filter(p => matchesPackageCategory(p.category || (p.type === 'Private' ? 'Personal Training (PT)' : 'Gym Memberships'), cat)).length;
          return (
            <Button
              key={cat}
              size="sm"
              variant={selectedCategory === cat ? 'default' : 'outline'}
              className="h-8 text-xs rounded-full gap-1.5"
              onClick={() => setSelectedCategory(cat)}
            >
              <span>{cat}</span>
              <span className="text-[10px] opacity-75 font-semibold">({count})</span>
            </Button>
          );
        })}
      </div>

      {/* Bulk Hold / Activate Bar */}
      {canEditPackage && (() => {
        const selectableVisible = filteredPackages.filter((p) => !isArchived(p));
        const selectedVisibleCount = selectableVisible.filter((p) => selectedPackageIds.has(p.id)).length;
        const allVisibleSelected = selectableVisible.length > 0 && selectedVisibleCount === selectableVisible.length;
        if (selectedPackageIds.size === 0 && selectableVisible.length === 0) return null;
        return (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/40 px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs gap-1.5"
                onClick={() => {
                  setSelectedPackageIds((prev) => {
                    const next = new Set(prev);
                    if (allVisibleSelected) {
                      for (const p of selectableVisible) next.delete(p.id);
                    } else {
                      for (const p of selectableVisible) next.add(p.id);
                    }
                    return next;
                  });
                }}
              >
                <CheckSquare className="h-3.5 w-3.5" />
                {allVisibleSelected ? 'Deselect All Visible' : `Select All Visible (${selectableVisible.length})`}
              </Button>
              {selectedPackageIds.size > 0 && (
                <span className="text-xs font-semibold text-foreground">
                  {selectedPackageIds.size} selected
                </span>
              )}
            </div>
            {selectedPackageIds.size > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isSubmitting}
                  onClick={() => handleBulkSetHold(true)}
                  className="h-8 text-xs gap-1.5 text-amber-600 border-amber-500/40 hover:bg-amber-500/10"
                >
                  <PauseCircle className="h-3.5 w-3.5" />
                  Put Selected On Hold
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isSubmitting}
                  onClick={() => handleBulkSetHold(false)}
                  className="h-8 text-xs gap-1.5 text-emerald-600 border-emerald-500/40 hover:bg-emerald-500/10"
                >
                  <PlayCircle className="h-3.5 w-3.5" />
                  Activate Selected
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isSubmitting}
                  onClick={() => setSelectedPackageIds(new Set())}
                  className="h-8 text-xs"
                >
                  Clear
                </Button>
              </div>
            )}
          </div>
        );
      })()}

      {/* Mobile & Compact Card View (< md) */}
      <div className="md:hidden space-y-2.5">
        {filteredPackages.map(pkg => {
          const archived = isArchived(pkg);
          const onHold = isOnHold(pkg);
          const pkgCat = pkg.category || (pkg.type === 'Private' ? 'Personal Training (PT)' : 'Gym Memberships');
          const hierarchy = pkg.hierarchy || 'Primary';
          const targetTeam = pkg.targetTeam || 'Sales';
          return (
            <Card key={pkg.id} className={`overflow-hidden ${archived ? 'opacity-60 bg-muted/30' : onHold ? 'bg-amber-500/5 border-amber-500/30' : ''}`}>
              <CardContent className="p-3.5 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {canEditPackage && !archived && (
                      <input
                        type="checkbox"
                        checked={selectedPackageIds.has(pkg.id)}
                        onChange={() => togglePackageSelected(pkg.id)}
                        aria-label={`Select package ${pkg.name}`}
                        className="mt-1 h-4 w-4 accent-primary rounded border-border cursor-pointer shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-sm text-foreground">{pkg.name}</span>
                      {archived ? (
                        <span
                          title="Permanently retired from catalog while preserving historical member/payment records"
                          className="inline-flex items-center rounded-full bg-rose-500/10 border border-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-600"
                        >
                          Archived
                        </span>
                      ) : onHold ? (
                        <span
                          title="Temporarily paused from new sales — 1-click reactivate anytime"
                          className="inline-flex items-center rounded-full bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-600"
                        >
                          On Hold
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-600">Active</span>
                      )}
                    </div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      Branch: {pkg.branch} {isInzan ? `• Target: ${targetTeam}` : ''}
                    </div>
                  </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-base font-extrabold text-emerald-600 dark:text-emerald-400">
                      {pkg.price.toLocaleString()} LE
                    </div>
                    {(pkg.memberPrice || pkg.withPtPrice) && (
                      <div className="text-[10px] font-semibold text-primary">
                        {pkg.memberPrice ? `Member: ${pkg.memberPrice.toLocaleString()} LE` : `With PT: ${pkg.withPtPrice?.toLocaleString()} LE`}
                      </div>
                    )}
                    <div className="text-[11px] text-muted-foreground font-medium">
                      {pkg.sessions === 0 ? '∞ Unlimited' : `${pkg.sessions} sessions`} • {pkg.expiryDays}d
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/50">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getCategoryBadgeClass(pkgCat)}`}>
                      <Tag className="h-2.5 w-2.5" />
                      {pkgCat}
                    </span>
                    {isInzan && (
                      <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                        hierarchy === 'Primary'
                          ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20'
                          : 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20'
                      }`}>
                        {hierarchy}
                      </span>
                    )}
                    {isInzan && renderBenefitsBadges(pkg)}
                  </div>
                  <div className="flex items-center gap-1 ml-auto">
                    {!archived && canEditPackage && (
                      <>
                        {isInzan && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className={`h-8 w-8 ${onHold ? 'text-emerald-600' : 'text-amber-600'}`}
                            onClick={() => handleToggleHold(pkg)}
                            title={onHold ? 'Activate package' : 'Put package On Hold'}
                            disabled={isSubmitting}
                          >
                            {onHold ? <PlayCircle className="h-4 w-4" /> : <PauseCircle className="h-4 w-4" />}
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => openEdit(pkg)} title="Edit package" disabled={isSubmitting}>
                          <Edit className="h-4 w-4" />
                        </Button>
                      </>
                    )}
                    {canDeletePackage && (archived ? (
                      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => handleRestore(pkg.id)} title="Restore package" disabled={isSubmitting}>
                        <RotateCcw className="h-4 w-4" />
                      </Button>
                    ) : (
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => handleDelete(pkg.id)} title="Archive package" disabled={isSubmitting}>
                        <Archive className="h-4 w-4" />
                      </Button>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
        {filteredPackages.length === 0 && (
          <Card>
            <CardContent className="text-center text-muted-foreground py-8 text-sm">
              No packages found in this category.
            </CardContent>
          </Card>
        )}
      </div>

      {/* Tablet (iPad 10") & Desktop Smart Composite Table (>= md) */}
      <Card className="hidden md:block overflow-hidden">
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10 pl-4">
                  {canEditPackage && (
                  <input
                    type="checkbox"
                    aria-label="Select all visible packages"
                    checked={
                      filteredPackages.some((p) => !isArchived(p)) &&
                      filteredPackages.filter((p) => !isArchived(p)).every((p) => selectedPackageIds.has(p.id))
                    }
                    onChange={(e) => {
                      const selectable = filteredPackages.filter((p) => !isArchived(p));
                      setSelectedPackageIds((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) {
                          for (const p of selectable) next.add(p.id);
                        } else {
                          for (const p of selectable) next.delete(p.id);
                        }
                        return next;
                      });
                    }}
                    className="h-4 w-4 accent-primary rounded border-border cursor-pointer"
                  />
                  )}
                </TableHead>
                <TableHead>Package & Details</TableHead>
                <TableHead>Price & Validity</TableHead>
                <TableHead>{isInzan ? 'Category & Tier' : 'Category'}</TableHead>
                {isInzan && <TableHead>Benefits & Access</TableHead>}
                <TableHead className="text-right pr-4 w-[110px]">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredPackages.map(pkg => {
                const archived = isArchived(pkg);
                const onHold = isOnHold(pkg);
                const pkgCat = pkg.category || (pkg.type === 'Private' ? 'Personal Training (PT)' : 'Gym Memberships');
                const hierarchy = pkg.hierarchy || 'Primary';
                const targetTeam = pkg.targetTeam || 'Sales';
                return (
                  <TableRow
                    key={pkg.id}
                    onClick={(e) => {
                      const target = e.target as HTMLElement;
                      if (target.closest('button, a, input, select, [role="button"]')) return;
                      if (canEditPackage && !archived) openEdit(pkg);
                    }}
                    className={`${archived ? 'opacity-60 bg-muted/30' : onHold ? 'bg-amber-500/5' : canEditPackage ? 'cursor-pointer' : ''} group hover:bg-muted/40 transition-colors`}
                  >
                    <TableCell className="pl-4 py-3 w-10">
                      {canEditPackage && !archived && (
                        <input
                          type="checkbox"
                          checked={selectedPackageIds.has(pkg.id)}
                          onChange={() => togglePackageSelected(pkg.id)}
                          aria-label={`Select package ${pkg.name}`}
                          className="h-4 w-4 accent-primary rounded border-border cursor-pointer"
                        />
                      )}
                    </TableCell>
                    <TableCell className="py-3 font-medium">
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-foreground">{pkg.name}</span>
                          <span
                            className="inline-flex items-center rounded-md bg-violet-500/10 border border-violet-500/20 px-1.5 py-0.5 text-[10px] font-bold text-violet-600 dark:text-violet-400"
                            title="Package Version — existing members retain the snapshot version from their purchase date"
                          >
                            v{pkg.version || 1}
                          </span>
                          {isInzan && (
                            archived ? (
                              <span
                                title="Permanently retired from catalog while preserving historical member/payment records"
                                className="inline-flex items-center rounded-full bg-rose-500/10 border border-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-600"
                              >
                                Archived
                              </span>
                            ) : onHold ? (
                              <span
                                title="Temporarily paused from new sales — 1-click reactivate anytime"
                                className="inline-flex items-center rounded-full bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-600"
                              >
                                On Hold
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-full bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-600">
                                Active
                              </span>
                            )
                          )}
                        </div>
                        {pkg.benefitSubtitle && (
                          <div className="text-xs text-muted-foreground font-medium">
                            {pkg.benefitSubtitle}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
                          <span>Branch: <strong className="font-medium text-foreground/80">{pkg.branch}</strong></span>
                          {isInzan && (
                            <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                              <Target className="h-2.5 w-2.5" />
                              Target: {targetTeam}
                              {pkg.targetAmount !== undefined && pkg.targetAmount > 0 && pkg.targetAmount !== pkg.price ? ` (${Number(pkg.targetAmount).toLocaleString()} LE)` : ''}
                            </span>
                          )}
                          {isInzan && pkg.createdAt && (
                            <span className="hidden xl:inline-flex items-center gap-1 text-[11px] text-muted-foreground/80">
                              <Calendar className="h-2.5 w-2.5" />
                              {new Date(pkg.createdAt).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="py-3 whitespace-nowrap">
                      <div className="flex flex-col gap-0.5">
                        <span className="font-extrabold text-sm sm:text-base text-emerald-600 dark:text-emerald-400">
                          {pkg.price.toLocaleString()} LE
                        </span>
                        {(pkg.memberPrice || pkg.withPtPrice) && (
                          <span className="text-[10px] font-semibold text-primary">
                            {pkg.memberPrice ? `Member: ${pkg.memberPrice.toLocaleString()} LE` : `With PT: ${pkg.withPtPrice?.toLocaleString()} LE`}
                          </span>
                        )}
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          {pkg.sessions === 0 ? (
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">∞ Unlimited</span>
                          ) : (
                            <span className="font-medium text-foreground/80">{pkg.sessions} sessions</span>
                          )}
                          <span>•</span>
                          <span>{pkg.expiryDays} days</span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="py-3">
                      <div className="flex flex-col items-start gap-1">
                        <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getCategoryBadgeClass(pkgCat)}`}>
                          <Tag className="h-3 w-3 shrink-0" />
                          <span className="truncate max-w-[160px]">{pkgCat}</span>
                        </span>
                        {isInzan && (
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                              hierarchy === 'Primary'
                                ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20'
                                : 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20'
                            }`}
                          >
                            {hierarchy}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    {isInzan && (
                      <TableCell className="py-3">
                        {renderBenefitsBadges(pkg)}
                      </TableCell>
                    )}
                    <TableCell className="text-right pr-4 py-3 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-0.5">
                        {!archived && canEditPackage && (
                          <>
                            {isInzan && (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleToggleHold(pkg)}
                                title={onHold ? 'Activate package' : 'Put package On Hold'}
                                disabled={isSubmitting}
                                className={`h-8 w-8 ${onHold ? 'text-emerald-600' : 'text-amber-600'}`}
                              >
                                {onHold ? <PlayCircle className="h-4 w-4" /> : <PauseCircle className="h-4 w-4" />}
                              </Button>
                            )}
                            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => openEdit(pkg)} title="Edit package" disabled={isSubmitting}>
                              <Edit className="h-4 w-4" />
                            </Button>
                          </>
                        )}
                        {canDeletePackage && (archived ? (
                          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => handleRestore(pkg.id)} title="Restore package" disabled={isSubmitting}>
                            <RotateCcw className="h-4 w-4" />
                          </Button>
                        ) : (
                          <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => handleDelete(pkg.id)} title="Archive package" disabled={isSubmitting}>
                            <Archive className="h-4 w-4" />
                          </Button>
                        ))}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
              {filteredPackages.length === 0 && (
                <TableRow>
                  <TableCell colSpan={isInzan ? 6 : 5} className="text-center text-muted-foreground py-8">
                    No packages found in this category.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <PackageCategoryManagerDialog
        open={isCatManagerOpen}
        onOpenChange={setIsCatManagerOpen}
      />

      <Dialog open={isEditOpen} onOpenChange={(open) => { setIsEditOpen(open); if (!open) resetForm(); }}>
        <DialogContent className="w-[95vw] sm:max-w-xl md:max-w-3xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-8">
          <DialogHeader>
            <DialogTitle className="text-xl md:text-2xl font-bold">Edit Package</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 px-3.5 py-2.5 text-xs text-violet-700 dark:text-violet-300 space-y-1">
              <div className="font-bold flex items-center justify-between">
                <span>🛡️ Legacy Protection &amp; Package Versioning Active (Current: v{editingPackage?.version || 1})</span>
                {editingPackage?.versionHistory && editingPackage.versionHistory.length > 1 && (
                  <span className="text-[10px] font-mono bg-violet-500/20 px-2 py-0.5 rounded">
                    {editingPackage.versionHistory.length} recorded versions
                  </span>
                )}
              </div>
              <p className="text-[11px] opacity-90">
                Keep the standard package name unchanged (e.g., <strong>&quot;{editingPackage?.name || name}&quot;</strong>). Modifying benefits, sessions, or rules below automatically publishes <strong>v{(editingPackage?.version || 1) + 1}</strong> for future buyers while existing members strictly retain their original contract benefits snapshot.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Package Name (Standard Display Name)</Label>
                <Input value={name} onChange={e => setName(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Category</Label>
                <Select value={category} onValueChange={(v: any) => v && setCategory(v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {effectiveCategories.map(cat => (
                      <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Benefits Subtitle / Wave Details (Optional)</Label>
              <Input
                value={benefitSubtitle}
                onChange={e => setBenefitSubtitle(e.target.value)}
                placeholder="e.g. Includes 2 Free PT, 30d Freeze & 3 Guest Invites"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Sessions</Label>
                <div className="flex items-center gap-2 mb-1">
                  <input
                    type="checkbox"
                    id="unlimited-edit"
                    checked={unlimitedSessions}
                    onChange={e => { setUnlimitedSessions(e.target.checked); if (e.target.checked) setSessions(''); }}
                    className="h-4 w-4 rounded border-gray-300"
                  />
                  <label htmlFor="unlimited-edit" className="text-sm text-muted-foreground cursor-pointer select-none">∞ Unlimited (time-governed)</label>
                </div>
                <Input type="number" value={sessions} disabled={unlimitedSessions} placeholder={unlimitedSessions ? 'Unlimited' : ''} onChange={e => setSessions(e.target.value ? Number(e.target.value) : '')} />
              </div>
              <div className="space-y-2">
                <Label>Price (LE)</Label>
                <Input type="number" value={price} onChange={e => setPrice(e.target.value ? Number(e.target.value) : '')} />
              </div>
            </div>
            {isInzan && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Member Rate (LE, Optional)</Label>
                  <Input type="number" placeholder="e.g. 2750" value={memberPrice} onChange={e => setMemberPrice(e.target.value ? Number(e.target.value) : '')} />
                </div>
                <div className="space-y-2">
                  <Label>With PT Rate (LE, Optional)</Label>
                  <Input type="number" placeholder="e.g. 2750 for Nutrition" value={withPtPrice} onChange={e => setWithPtPrice(e.target.value ? Number(e.target.value) : '')} />
                </div>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Expiry (Days)</Label>
                <Input type="number" value={expiryDays} onChange={e => setExpiryDays(e.target.value ? Number(e.target.value) : '')} />
              </div>
              <div className="space-y-2">
                <Label>Branch</Label>
                <Select value={branch} onValueChange={(v: any) => setBranch(v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All Branches (Global)</SelectItem>
                    {branches.map(b => (
                      <SelectItem key={b} value={b}>{b}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {!isInzan && features?.ptPackages !== false && (
              <div className="space-y-2">
                <Label>Type</Label>
                <Select value={packageType} onValueChange={(v: any) => v && setPackageType(v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Private">Private</SelectItem>
                    <SelectItem value="Group">Group</SelectItem>
                    <SelectItem value="Other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            {isInzan && <PackageBenefitsFormSection value={enhancements} onChange={setEnhancements} />}

            <div className="space-y-2">
              <Label>Package Image (optional)</Label>
              <div className="flex items-center gap-3">
                {imageUrl ? (
                  <div className="relative h-16 w-16 rounded-lg overflow-hidden border">
                    <img src={imageUrl} alt="" className="h-full w-full object-cover" />
                    <button 
                      type="button"
                      className="absolute top-0.5 right-0.5 bg-black/60 rounded-full p-0.5 text-white" 
                      onClick={() => setImageUrl('')}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ) : (
                  <div className="h-16 w-16 rounded-lg border border-dashed flex items-center justify-center bg-muted/30">
                    <span className="text-[10px] text-muted-foreground text-center">No image</span>
                  </div>
                )}
                <input
                  type="file"
                  ref={editFileInputRef}
                  className="hidden"
                  accept="image/*"
                  onChange={handleFileSelect}
                />
                <Button 
                  type="button"
                  size="sm" 
                  variant="outline" 
                  className="gap-1.5"
                  onClick={() => editFileInputRef.current?.click()}
                  disabled={uploading}
                >
                  <Upload className="h-3.5 w-3.5" />
                  {uploading ? 'Uploading...' : 'Upload Image'}
                </Button>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsEditOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button onClick={handleEdit} disabled={isSubmitting}>
              {isSubmitting ? 'Updating...' : 'Update Package'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog 
        isOpen={isConfirmDeleteOpen}
        onOpenChange={setIsConfirmDeleteOpen}
        title="Archive Package"
        description={
          <div className="space-y-3">
            <p>Archiving hides the package from new sales. Existing members keep their entitlements.</p>
            <div className="space-y-1">
              <Label>Reason (optional)</Label>
              <Input value={archiveReason} onChange={e => setArchiveReason(e.target.value)} placeholder="e.g. Seasonal offer ended" />
            </div>
          </div>
        }
        onConfirm={confirmDelete}
        variant="destructive"
        confirmText={isSubmitting ? "Archiving..." : "Archive"}
      />

      <ImageCropperDialog
        isOpen={isCropOpen}
        onClose={() => {
          setIsCropOpen(false);
          setCropSrc('');
          if (addFileInputRef.current) addFileInputRef.current.value = '';
          if (editFileInputRef.current) editFileInputRef.current.value = '';
        }}
        imageSrc={cropSrc}
        aspectRatio={1}
        onCropComplete={handleCroppedImageUpload}
      />
    </div>
  );
}


import React, { useState, useDeferredValue, useRef } from 'react';
import { useAppData, useAppNavigationActions, useAppSelection, useHeaderSearch } from './context';
import { useLanguage } from './contexts/LanguageContext';
import {
  ASSIGNABLE_ROLES,
  isAssignableSalesUser,
  resolveClientSalesRep,
  toCanonical,
  getInzanMemberCodeMeta,
  getPreferredMemberCode,
  getMemberCodeSearchVariants,
  isShortMemberIdSearchTerm,
  INZAN_MEMBER_CODE_GROUPS,
  getSafeDisplayLeadId,
  isRawDatabaseDocId,
  InzanMemberCodePrefix,
} from './constants';
import { matchMemberAccountInfo, rankClientsForPicker } from './utils/memberSearch';
import { convertArabicNumerals } from './utils/phoneUtils';
import { getMembershipDaysLeft } from './utils/membershipDaysLeft';
import { cairoCurrentMonthKey, formatCairoNoteDate, formatNoteMeta, monthBounds } from './utils/noteMeta';
import { rankPackagesForSearch } from './utils/packageSearch';
import {
  MEMBER_CATEGORIES,
  MemberCategory,
  getMemberCategory as resolveCanonicalMemberCategory,
  normalizeMemberCategory,
} from './utils/memberCategories';
import { useOperationId } from './hooks/useOperationId';
import { ActionProgressBar } from './components/ui/ActionProgressBar';
import CascadingPackageSelector from './components/CascadingPackageSelector';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FileText, Trash2, ChevronLeft, ChevronRight, CheckCircle, AlertTriangle, Gift, Phone, Calendar, Download, Plus, Minus, Search, ArrowUpDown, QrCode, RefreshCw, User, Users, UserPlus, Copy, MessageSquare, Activity, X, Maximize2, Minimize2, TrendingUp, RotateCcw, ArrowLeft, History, KeyRound, Sparkles, Ban, Filter } from 'lucide-react';
import SimpleSaleWizardModal from './components/simple/SimpleSaleWizardModal';
import { SplitTenderBuilder } from './components/SplitTenderBuilder';
import { buildPaymentTenderPayload } from './utils/paymentTenders';
import { splitInstallmentsEvenly } from './utils/installmentSplitter';
import {
  buildAvailableCoachesList,
  buildSgfInstructorsList,
  shouldRestrictClientCoachToSgf,
} from './utils/coachDirectory';
import { isUnifiedSinglePosMode, resolveEffectiveUiMode } from './utils/uiMode';
import {
  normalizeStrikeClientPackages,
  pickBestStrikeActivePackage,
  deriveStrikeClientStatus,
} from './utils/strikeActivePackage';
import {
  PosOptionalExtrasDrawer,
  DadProofStepCard,
  DadProofPaymentSummaryAndMethods,
  formatCleanSalesRepLabel,
  formatActiveDiscountBadge,
} from './components/PosOptionalExtrasDrawer';
import {
  resolveInzanPackagePrice,
  inferRecommendedAccountPrefix,
  filterPackagesForAccountType,
  getAccountTypeFilterLabel,
  isPrimaryGymMembershipPackage,
  getUpgradableAccountPrefix,
} from './utils/inzanPricingEngine';
import { predictNextMemberId, type MemberCodePrefix } from './utils/memberIdPredictor';
import { Client, InteractionType, InteractionOutcome, ClientPackage, PaymentTenderLeg } from './types';
import { format, parseISO, isValid, isAfter, isBefore, addDays, subDays, differenceInDays } from 'date-fns';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { QRCodeSVG } from 'qrcode.react';
import { toast } from 'sonner';
import { ConfirmDialog } from './components/ConfirmDialog';
const ImportData = React.lazy(() => import('./ImportData'));
const ImportHistory = React.lazy(() => import('./ImportHistory'));
import { WhatsAppDialog } from './components/WhatsAppDialog';
import {
  buildMemberProfileHref,
  buildMemberProfileSectionHref,
  handleInteractiveRowClick,
  handleSpaAnchorClick,
  openHrefInNewTab,
} from './utils/memberLink';
import { MessageCircle, Tag } from 'lucide-react';
const RenewalPipeline = React.lazy(() => import('./components/RenewalPipeline'));
const ResyncAssignments = React.lazy(() => import('./components/ResyncAssignments'));
const ResyncPayments = React.lazy(() => import('./components/ResyncPayments'));
import { writeBatch, doc, collection, addDoc, getDoc, getDocs, query, where, limit } from 'firebase/firestore';
import { db, getTenantId } from './firebase';
import { cleanData } from './utils';
import {
  blacklistClientsD1,
  fetchClientsPageD1,
  fetchDashboardSummaryD1,
  isD1AdapterActive,
  prefetchClientBundleD1,
  type DashboardSummaryD1,
} from './lib/d1FirestoreAdapter';
import { BLACKLIST_REP_ID, BLACKLIST_REP_NAME, isClientBlacklisted } from './utils/blacklist';
import { BlacklistRestoreButton } from './components/sales/BlacklistRestoreControls';
import { BlacklistQuickButton, BulkBlacklistButton } from './components/BlacklistActionTools';
import { SourceWithReferrerLink } from './components/SourceWithReferrerLink';
import { downloadFile } from './utils/download';
import { resolvePaymentCategory } from './utils/paymentCategories';
import { matchesPhoneSearch, normalizeEgyptPhone } from './utils/phoneUtils';
import { scoreNameMatch } from './utils/fuzzyNameSearch';
import { resolveUserDisplay } from './utils/resolveUserDisplay';
import {
  calculatePricing,
  DiscountType,
  DiscountReason,
  formatCurrencyAmount,
  resolveUpgradePreviousPaymentSummary,
  resolveSelectedUpgradeCredit,
  type UpgradeCreditMode,
} from './utils/pricing';
import PricingDiscountControls, { PricingControlsState, DEFAULT_PRICING_STATE, validateDiscountJustification, validatePartialOrDiscountChoice } from './components/PricingDiscountControls';
import { useCorporateCompanies, CorporateDealsManagerModal } from './components/CorporateDealsManager';
import { NationalIdVerificationControl, CorporateDealSelector } from './components/NationalIdVerificationControl';
import { PhotoComplianceHub } from './components/PhotoComplianceHub';
import {
  validateEgyptPhone,
  validateMemberName,
  validateMemberNationalIdAndScan,
  getMemberNationalIdScanUrl,
} from './utils/validationRules';
import { Building2 } from 'lucide-react';
const InzanMemberShow = React.lazy(() =>
  import('./components/InzanMemberShow').then((m) => ({ default: m.InzanMemberShow }))
);
import { AdjustPackageDatesDialog, canOverridePackageDates } from './components/AdjustPackageDatesDialog';
import { addAuditLog } from './services/auditService';
import { resolveCoachAssignmentInfo, notifyCoachClientAssigned } from './services/transactionService';
import { openClickToCallModal } from './services/clickToCallService';
import { creditPoints } from './services/pointsService';
import { ClientAuditLogs } from './components/ClientAuditLogs';
import {
  canReassignMemberSalesRep,
  isFrontDeskUser,
  isSalesManagerUser,
  isStrictlyScopedSalesRep,
  isClientOwnedBySalesRep,
} from './utils/permissions';
import { validateMembershipEligibility, validateFreezeDurationLimits, isAcademyOrExemptPackage } from './utils/membershipRules';
import { validateNormalFreezeRequest, isSecondaryPackageLike } from './utils/inzanNote2Helpers';
import { isTenantInzan } from './utils/inzanOrg';
import { normalizeBranchName } from './utils/memberCategories';
import { getEffectivePackageHierarchy, getEffectivePackageCategory } from './utils/membershipRules';
import { createMemberReferralWithProfile } from './services/guestReferralService';
import { MemberAttendanceHistoryTab } from './components/MemberAttendanceHistoryTab';
import { MemberGuestInvitationsTab } from './components/member/MemberGuestInvitationsTab';
const MemberReferralsDirectory = React.lazy(() =>
  import('./components/MemberReferralsDirectory').then((m) => ({ default: m.MemberReferralsDirectory }))
);
import { buildReferralRelationships } from './utils/referralLinkHelpers';
import { MemberDocumentUploader } from './components/member/MemberDocumentUploader';
import { MemberBenefitsWallet } from './components/member/MemberBenefitsWallet';
import { MemberPhotoCapture } from './components/member/MemberPhotoCapture';
import MemberBodyTracker from './member/MemberBodyTracker';
import {
  buildWhatsAppPaymentReceiptUrl,
  buildWhatsAppPackageContractMessage,
  buildWhatsAppRenewalReminderUrl,
  notifyPaymentWithWhatsAppReceipt,
  openWhatsAppUrl,
} from './utils/whatsappTemplates';
import { PhoneInput } from './components/ui/PhoneInput';
import { safeFormatDate as utilsSafeFormatDate, toValidDate, safeIsoDate, safeAddDays } from './utils/dateUtils';
import { computeMemberGlobalStatus, resolveLatestMemberNote } from './utils/memberLifecycle';
import { checkPhoneSimilarityForCandidate, maskEgyptianPhone } from './utils/phoneSimilarity';
import { DuplicateMemberBanner } from './components/DuplicateMemberBanner';
import { isDuplicateGateSatisfied, logDuplicateOverrideAudit } from './components/DuplicateEntryWarning';
import type { DuplicateMatchItem } from './utils/duplicateEntryValidation';
import { isSgfAcademyPackageName } from './utils/sgfScope';

const safeFormatDate = (dateStr: any, formatStr: string, fallback: string = '—') => utilsSafeFormatDate(dateStr, formatStr, fallback);

export const getSafeCleanMemberId = (val: any): string | null => {
  if (!val) return null;
  if (typeof val === 'object') return null;
  const s = String(val).trim();
  if (!s || s.includes('[object Object]') || s === '{}' || s === 'null' || s === 'undefined' || /^code\s*\(/i.test(s)) {
    return null;
  }
  if (isRawDatabaseDocId(s)) return null;
  return s;
};

// Migrate legacy packageType to new packages array format
const migratePackageData = (client: Client, systemPackages: any[]): Partial<Client> => {
  if (client.packages && client.packages.length > 0) return {}; // Already migrated
  if (!client.packageType || client.packageType === 'Unknown') return {}; // No legacy data

  const sysPkg = systemPackages.find(p => p.name === client.packageType);
  const startDate = safeIsoDate(client.startDate, true);
  const endDate = sysPkg ? safeIsoDate(safeAddDays(startDate, sysPkg.expiryDays), true) : (client.membershipExpiry ? safeIsoDate(client.membershipExpiry, true) : safeIsoDate(safeAddDays(new Date(), 30), true));

  return {
    packages: [{
      id: Math.random().toString(36).substring(7),
      packageName: client.packageType,
      startDate,
      endDate,
      sessionsTotal: typeof client.sessionsRemaining === 'number' ? client.sessionsRemaining : sysPkg?.sessions || 0,
      sessionsRemaining: typeof client.sessionsRemaining === 'number' ? client.sessionsRemaining : sysPkg?.sessions || 0,
      status: client.status === 'Expired' ? 'Expired' : client.status === 'Nearly Expired' ? 'Active' : 'Active' as const,
    }],
  };
};

export const getMemberCategory = (client: Client): MemberCategory => {
  return resolveCanonicalMemberCategory(client);
};

export interface ClientsProps {
  isSimpleMode?: boolean;
  onOpenLockerForMember?: (clientId: string) => void;
}

function Clients({ isSimpleMode: propSimpleMode, onOpenLockerForMember }: ClientsProps = {}) {
  const { t } = useLanguage();
  const { currentUser, previewRole, users, coaches, payments, clients, allClients, addClient, updateClient, deleteClient, deleteMultipleClients, addComment, addInteraction, canViewGlobalDashboard, canDeleteRecords, recalculateAllPackages, isManagerOrSama, branches, branding, processPaymentTransaction, fetchClientDetails, createClientAccount, resetClientPortalPassword, features, attendances, loadingClients, fetchExpiredMembers, loadingExpired, expiredLoaded, can, packages, setClientLookupQuery } = useAppData();
  const isStrictSalesRep = isStrictlyScopedSalesRep(currentUser, previewRole);
  const { activeClientId } = useAppSelection();
  const { setActiveClientId } = useAppNavigationActions();
  const { searchQuery, setSearchQuery, searchScope, setSearchScope, clearHeaderSearch } = useHeaderSearch();

  const userByIdMap = React.useMemo(() => new Map(users.map(u => [u.id, u])), [users]);
  const assignableSalesReps = React.useMemo(
    () => users.filter(u => isAssignableSalesUser(u)),
    [users]
  );

  const availableCoaches = React.useMemo(() => {
    const isInzanForCoaches = isTenantInzan() || getTenantId().toLowerCase().includes('inzan');
    return buildAvailableCoachesList(coaches || [], users || [], isInzanForCoaches);
  }, [coaches, users]);

  const sgfInstructors = React.useMemo(() => {
    const isInzanForCoaches = isTenantInzan() || getTenantId().toLowerCase().includes('inzan');
    return isInzanForCoaches
      ? buildSgfInstructorsList(coaches || [], users || [], currentUser)
      : [];
  }, [coaches, users, currentUser]);

  const isPtPackageSelection = React.useCallback((pkgName: string, categoryFilter?: string) => {
    if (categoryFilter === 'Personal Training') return true;
    if (!pkgName) return false;
    if (resolvePaymentCategory(pkgName) === 'PT' || pkgName.toLowerCase().includes('pt')) return true;
    const matchedPkg = packages.find(p => p.name === pkgName);
    if (!matchedPkg) return false;
    return (
      getEffectivePackageCategory(matchedPkg) === 'Personal Training' ||
      matchedPkg.type === 'Private' ||
      String(matchedPkg.category || '').toLowerCase().includes('pt') ||
      String(matchedPkg.category || '').toLowerCase().includes('personal training')
    );
  }, [packages]);
  const visiblePackages = React.useMemo(() => {
    return packages.filter(p => {
      const cleanName = (p.name || '').trim();
      if (!cleanName || cleanName.toLowerCase() === 'package code') return false;
      if (/^\d+$/.test(cleanName) && !p.category) return false;
      const statusLower = String(p.status || '').toLowerCase().trim();
      const active =
        statusLower !== 'inactive' &&
        statusLower !== 'hold' &&
        p.isActive !== false &&
        p.is_active !== false &&
        !p.archivedAt;
      return active && (features?.ptPackages !== false || p.type !== 'Private');
    });
  }, [packages, features]);
  const dedupedVisiblePackages = React.useMemo(() => {
    const seen = new Set<string>();
    return visiblePackages.filter(p => {
      const k = (p.name || '').trim();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [visiblePackages]);
  const [fetchedFallbackClient, setFetchedFallbackClient] = useState<Client | null>(null);
  const [showMemberTools, setShowMemberTools] = useState(false);

  const rawActiveClient = React.useMemo(() => {
    if (!activeClientId) return null;
    const pool = allClients && allClients.length > 0 ? allClients : clients;
    const rawTarget = String(activeClientId).trim();
    const cleanTarget = rawTarget.replace(/^#/, '');
    const cleanTargetLower = cleanTarget.toLowerCase();
    const rgTarget = rawTarget.replace(/^redgits-/, '');
    const findPrioritized = (list: Client[]) =>
      list.find(c => c.id === rawTarget) ||
      list.find(
        c =>
          !(c as any).mergedInto &&
          String((c as any).status || '').toLowerCase().trim() !== 'merged' &&
          String(c.memberId || '').replace(/^#/, '').trim().toLowerCase() === cleanTargetLower
      ) ||
      list.find(c => String(c.memberId || '').replace(/^#/, '').trim().toLowerCase() === cleanTargetLower) ||
      list.find(c => String((c as any).redgitsId || '').trim() === rgTarget);
    const found = findPrioritized(pool) || findPrioritized(clients);
    if (found) {
      if (isStrictSalesRep && currentUser && !isClientOwnedBySalesRep(found, currentUser)) {
        return null;
      }
      if (fetchedFallbackClient && fetchedFallbackClient.id === found.id) {
        return fetchedFallbackClient;
      }
      return found;
    }
    if (
      fetchedFallbackClient &&
      (fetchedFallbackClient.id === rawTarget ||
        String(fetchedFallbackClient.memberId || '').replace(/^#/, '').trim() === cleanTarget ||
        String((fetchedFallbackClient as any).redgitsId || '').trim() === rgTarget)
    ) {
      if (isStrictSalesRep && currentUser && !isClientOwnedBySalesRep(fetchedFallbackClient, currentUser)) {
        return null;
      }
      return fetchedFallbackClient;
    }
    return null;
  }, [activeClientId, allClients, clients, fetchedFallbackClient, isStrictSalesRep, currentUser]);

  React.useEffect(() => {
    if (!activeClientId) {
      setFetchedFallbackClient(null);
      return;
    }
    const pool = allClients && allClients.length > 0 ? allClients : clients;
    const rawTarget = String(activeClientId).trim();
    const cleanTarget = rawTarget.replace(/^#/, '');
    const cleanTargetLower = cleanTarget.toLowerCase();
    const rgTarget = rawTarget.replace(/^redgits-/, '');
    const inMemoryMatch =
      pool.find(c => c.id === rawTarget) ||
      pool.find(
        c =>
          !(c as any).mergedInto &&
          String((c as any).status || '').toLowerCase().trim() !== 'merged' &&
          String(c.memberId || '').replace(/^#/, '').trim().toLowerCase() === cleanTargetLower
      ) ||
      pool.find(c => String((c as any).redgitsId || '').trim() === rgTarget);
    const resolvedHydrateId = inMemoryMatch ? ((inMemoryMatch as any).mergedInto || inMemoryMatch.id) : null;
    if (inMemoryMatch && resolvedHydrateId) {
      const targetMem = pool.find(c => c.id === resolvedHydrateId) || inMemoryMatch;
      if (!isD1AdapterActive() || (targetMem as any)._fullHydrated) return;
      let cancelled = false;
      getDoc(doc(db, 'clients', resolvedHydrateId))
        .then((snap) => {
          if (!cancelled && snap.exists()) {
            setFetchedFallbackClient({ ...(snap.data() as any), id: snap.id, _fullHydrated: true } as Client);
          }
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }

    let cancelled = false;
    (async () => {
      try {
        // 1. Direct document ID lookup
        const directSnap = await getDoc(doc(db, 'clients', rawTarget));
        if (!cancelled && directSnap.exists()) {
          setFetchedFallbackClient({ id: directSnap.id, ...(directSnap.data() as any) } as Client);
          return;
        }
        // 2. If numeric or prefixed memberId, try redgits-{id} or indexed memberId / barcode lookup
        if (/^\d+$/.test(cleanTarget)) {
          const rgSnap = await getDoc(doc(db, 'clients', `redgits-${cleanTarget}`));
          if (!cancelled && rgSnap.exists()) {
            const d = rgSnap.data() as any;
            if (String(d.memberId || '') === cleanTarget || String(d.redgitsId || '') === cleanTarget) {
              setFetchedFallbackClient({ id: rgSnap.id, ...d } as Client);
              return;
            }
          }
        }
        const variants = getMemberCodeSearchVariants(cleanTarget);
        const qSnap = await getDocs(
          query(collection(db, 'clients'), where('memberId', 'in', variants.length > 0 ? variants : [cleanTarget]), limit(1))
        );
        if (!cancelled && !qSnap.empty) {
          const d = qSnap.docs[0]!;
          setFetchedFallbackClient({ id: d.id, ...(d.data() as any) } as Client);
          return;
        }
        if (variants.length > 0) {
          const bcSnap = await getDocs(query(collection(db, 'clients'), where('barcode', 'in', variants), limit(1)));
          if (!cancelled && !bcSnap.empty) {
            const d = bcSnap.docs[0]!;
            setFetchedFallbackClient({ id: d.id, ...(d.data() as any) } as Client);
          }
        }
      } catch (err) {
        console.error('Fallback activeClient lookup failed:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeClientId, allClients, clients]);
  const activeClient = React.useMemo(() => {
    if (!rawActiveClient) return null;
    const mergedIntoId = (rawActiveClient as any).mergedInto;
    if (mergedIntoId) {
      if (fetchedFallbackClient && fetchedFallbackClient.id === mergedIntoId) {
        return fetchedFallbackClient;
      }
      return (allClients || clients).find(c => c.id === mergedIntoId) || clients.find(c => c.id === mergedIntoId) || rawActiveClient;
    }
    return rawActiveClient;
  }, [rawActiveClient, allClients, clients]);

  const findMemberById = React.useCallback(
    (id: string | null | undefined): Client | undefined => {
      if (!id) return undefined;
      if (activeClient && activeClient.id === id) return activeClient;
      if (fetchedFallbackClient && fetchedFallbackClient.id === id) return fetchedFallbackClient;
      return (
        (allClients || []).find((c) => c.id === id) ||
        clients.find((c) => c.id === id)
      );
    },
    [activeClient, fetchedFallbackClient, allClients, clients]
  );

  const refreshFallbackClientIfNeeded = React.useCallback(
    async (clientId: string) => {
      if (fetchedFallbackClient?.id !== clientId) return;
      try {
        const snap = await getDoc(doc(db, 'clients', clientId));
        if (snap.exists()) {
          setFetchedFallbackClient({ ...snap.data(), id: snap.id } as Client);
        }
      } catch {
        // Non-fatal fallback refresh
      }
    },
    [fetchedFallbackClient]
  );

  // Sales reps and managers may download member contracts.
  const canDownloadContract = ['rep', 'manager', 'admin', 'super_admin', 'crm_admin'].includes(currentUser?.role || '');

  const handleDownloadContract = () => {
    if (!activeClient) return;
    const clientPayments = payments.filter(p => p.clientId === activeClient.id && !p.deleted_at && (!p.status || p.status === 'paid'));
    const latestPayment = clientPayments.length > 0
      ? [...clientPayments].sort((a, b) => (toValidDate(b.date)?.getTime() || 0) - (toValidDate(a.date)?.getTime() || 0))[0]
      : null;
    void import('./utils/pdfGenerator').then(({ generateClientContract }) =>
      generateClientContract(activeClient, { payment: latestPayment || undefined, printedBy: currentUser?.name })
    );
  };

  const handleUpdateSessionsRemaining = async (change: number) => {
    if (!activeClient) return;
    
    let newSessions = activeClient.sessionsRemaining;
    if (typeof newSessions === 'number') {
      newSessions = Math.max(0, newSessions + change);
    } else {
      const currentNum = parseInt(newSessions as any) || 0;
      newSessions = Math.max(0, currentNum + change);
    }

    const updates: any = {
      sessionsRemaining: newSessions
    };

    if (activeClient.packages && activeClient.packages.length > 0) {
      const packagesCopy = [...activeClient.packages];
      const activePkgIdx = packagesCopy.findIndex(p => p.status === 'Active');
      if (activePkgIdx !== -1) {
        const activePkg = packagesCopy[activePkgIdx];
        if (activePkg) {
          let pkgSessions = activePkg.sessionsRemaining;
          if (typeof pkgSessions === 'number') {
            pkgSessions = Math.max(0, pkgSessions + change);
          } else {
            const currentNum = parseInt(pkgSessions as any) || 0;
            pkgSessions = Math.max(0, currentNum + change);
          }
          packagesCopy[activePkgIdx] = {
            ...activePkg,
            sessionsRemaining: pkgSessions
          } as ClientPackage;
          updates.packages = packagesCopy;
        }
      }
    }

    await updateClient(activeClient.id, updates);
  };

  const updateClientPackages = (newPkgs: ClientPackage[]) => {
    if (!activeClient) return;
    const isInzanNow = isTenantInzan() || getTenantId().toLowerCase().includes('inzan');

    const effectivePkgs = isInzanNow ? newPkgs : normalizeStrikeClientPackages(newPkgs);
    const activePkg = isInzanNow
      ? (effectivePkgs.find(p => p.status === 'Active') ||
          effectivePkgs.find(p => p.status === 'Hold') ||
          effectivePkgs[0])
      : pickBestStrikeActivePackage(effectivePkgs);

    const updates: any = {
      packages: effectivePkgs,
      sessionsRemaining: activePkg ? (activePkg.sessionsRemaining !== undefined ? activePkg.sessionsRemaining : 'unlimited') : 0,
    };

    if (!isInzanNow) {
      updates.status = deriveStrikeClientStatus(activePkg);
    }

    if (activePkg) {
      updates.packageType = activePkg.packageName || '';
      if (activePkg.startDate) updates.startDate = activePkg.startDate;
      updates.membershipExpiry = activePkg.endDate || '';
    } else {
      updates.packageType = '';
      updates.startDate = '';
      updates.membershipExpiry = '';
    }

    updateClient(activeClient.id, updates);
  };
  const [activeTab, setActiveTab] = useState('all');
  // Inzan-only: lifecycle view (leads + members), package date lock and delete confirmation
  const isInzanTenant = isTenantInzan() || getTenantId().toLowerCase().includes('inzan');
  const simpleModeEnabled = features?.simpleModeSwitcher ?? isInzanTenant;
  const exactSearchEnabled = features?.exactMemberSearch ?? isInzanTenant;
  const monthFilterEnabled = features?.monthFilterMembers ?? isInzanTenant;
  const blacklistApprovalEnabled = features?.blacklistApprovalGate ?? isInzanTenant;
  const showBenefitsTab = features?.packageBenefitsEngine !== undefined ? features.packageBenefitsEngine : isInzanTenant;
  const showInBodyTab = features?.nutrition !== undefined ? features.nutrition : isInzanTenant;
  const showPointsTab = features?.pointsSystem !== false;
  const [simpleWizardOpen, setSimpleWizardOpen] = useState(false);
  const [simpleWizardClient, setSimpleWizardClient] = useState<Client | null>(null);
  const [forceFullTableInSimple, setForceFullTableInSimple] = useState(false);
  const resolvedSimpleMode = React.useMemo(() => {
    if (isUnifiedSinglePosMode(isInzanTenant)) return false;
    if (!simpleModeEnabled) return false;
    if (typeof propSimpleMode === 'boolean') return propSimpleMode;
    try {
      const saved = currentUser?.id ? localStorage.getItem(`inzan_ui_mode_${currentUser.id}`) : null;
      if (!isInzanTenant) {
        const isAdminOrMgr = ['super_admin', 'crm_admin', 'admin', 'manager'].includes(currentUser?.role || '');
        if (!isAdminOrMgr) return true;
        return saved === 'simple';
      }
      return resolveEffectiveUiMode(currentUser, saved) === 'simple';
    } catch {
      return isInzanTenant ? resolveEffectiveUiMode(currentUser, null) === 'simple' : false;
    }
  }, [simpleModeEnabled, isInzanTenant, propSimpleMode, currentUser]);
  const canAdjustPackageDates = canOverridePackageDates(currentUser);
  const [pkgDeleteIdx, setPkgDeleteIdx] = useState<number | null>(null);
  const [dateAdjustIdx, setDateAdjustIdx] = useState<number | null>(null);
  const [selectedClientIds, setSelectedClientIds] = useState<string[]>([]);
  const [isBulkPackageDialogOpen, setIsBulkPackageDialogOpen] = useState(false);
  const [bulkSelectedPackageName, setBulkSelectedPackageName] = useState('');
  const [bulkSelectedCoachId, setBulkSelectedCoachId] = useState('');
  const [isBulkAssigningCoach, setIsBulkAssigningCoach] = useState(false);
  
  // Lazy Loading Details State
  const [activeClientDetails, setActiveClientDetails] = useState<{clientId: string, comments: any[], interactions: any[]} | null>(null);
  const [isDetailsLoading, setIsDetailsLoading] = useState(false);

  const loadClientDetails = async (clientId: string) => {
    setIsDetailsLoading(true);
    const details = await fetchClientDetails(clientId);
    setActiveClientDetails({ clientId, ...details });
    setIsDetailsLoading(false);
  };
  const [isActivatingPortal, setIsActivatingPortal] = useState<string | null>(null);
  const [isResettingPortalPassword, setIsResettingPortalPassword] = useState<string | null>(null);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isBulkDeleteDialogOpen, setIsBulkDeleteDialogOpen] = useState(false);
  const [clientToDelete, setClientToDelete] = useState<string | null>(null);
  const [whatsAppClient, setWhatsAppClient] = useState<Client | null>(null);

  const [isEditing, setIsEditing] = useState(false);
  const [memberProfileTab, setMemberProfileTab] = useState<string>('overview');
  const [showQuickReferralForm, setShowQuickReferralForm] = useState(false);
  const [quickReferralName, setQuickReferralName] = useState('');
  const [quickReferralPhone, setQuickReferralPhone] = useState('');
  const [quickReferralNotes, setQuickReferralNotes] = useState('');
  const [isSubmittingQuickReferral, setIsSubmittingQuickReferral] = useState(false);
  const [isSubmittingMemberAction, setIsSubmittingMemberAction] = useState(false);
  const [memberActionLabel, setMemberActionLabel] = useState('Saving changes…');
  const isSubmittingMemberActionRef = useRef(false);
  const [transferPkgIdx, setTransferPkgIdx] = useState<number | null>(null);
  const [transferRecipientQuery, setTransferRecipientQuery] = useState('');
  const [isTransferringClientPkg, setIsTransferringClientPkg] = useState(false);
  const [pkgSelectSearch, setPkgSelectSearch] = useState('');
  const [bulkPkgSearch, setBulkPkgSearch] = useState('');
  const [memberFeedbackDraft, setMemberFeedbackDraft] = useState('');
  const [isSavingFeedback, setIsSavingFeedback] = useState(false);
  const [packagesSectionView, setPackagesSectionView] = useState<'all' | 'packages-referrals' | 'guest-invitations'>('all');

  React.useEffect(() => {
    if (activeClientId) {
      loadClientDetails(activeClientId);
      setIsEditing(false);
      setMemberProfileTab('overview');
      setShowQuickReferralForm(false);
      setTransferPkgIdx(null);
      setPkgSelectSearch('');
      const client = (allClients || clients).find(c => c.id === activeClientId) || clients.find(c => c.id === activeClientId);
      if (client) {
        setMemberFeedbackDraft(
          String((client as any).memberFeedback || (client as any).stickyNote || (client as any).receptionNote || (client as any).notes || '')
        );
        const migrationData = migratePackageData(client, packages);
        if (Object.keys(migrationData).length > 0) {
          updateClient(client.id, migrationData);
        }
      }
    }
    // Only reset profile tab/editing state and fetch subcollections when switching to a different member
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeClientId]);

  const [isNewMemberOpen, setIsNewMemberOpen] = useState(false);
  const [isRecalculateConfirmOpen, setIsRecalculateConfirmOpen] = useState(false);
  const [isRecalculating, setIsRecalculating] = useState(false);
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberPhone, setNewMemberPhone] = useState('');
  const [newMemberBranch, setNewMemberBranch] = useState<any>('');
  const [newMemberAssignedTo, setNewMemberAssignedTo] = useState<string>('');
  const [newMemberLinked, setNewMemberLinked] = useState(false);
  const [newMemberGender, setNewMemberGender] = useState<'Male' | 'Female' | 'Other' | 'Prefer not to say'>('Male');
  const [newMemberCategory, setNewMemberCategory] = useState<MemberCategory>('Adults');
  const [newMemberCodePrefix, setNewMemberCodePrefix] = useState<'' | 'Q' | 'O' | 'C' | 'P'>('');
  const [overrideAccountPkgFilter, setOverrideAccountPkgFilter] = useState(false);

  const enrollCandidatePackages = React.useMemo(() => {
    if (!isInzanTenant || !newMemberCodePrefix || overrideAccountPkgFilter) {
      return dedupedVisiblePackages;
    }
    return filterPackagesForAccountType(dedupedVisiblePackages, newMemberCodePrefix);
  }, [isInzanTenant, newMemberCodePrefix, overrideAccountPkgFilter, dedupedVisiblePackages]);

  const matchingFamilyByPhone = React.useMemo(() => {
    const norm = normalizeEgyptPhone(newMemberPhone || '');
    if (!norm || norm.length < 10) return [] as Client[];
    const pool = (allClients && allClients.length > 0 ? allClients : clients) || [];
    return pool.filter((c) => {
      if (c.isDeleted || c.status === 'Merged' || (c as any).mergedInto) return false;
      const cNorm = (c as any).normalized_phone || (c.phone ? normalizeEgyptPhone(c.phone) : '');
      return cNorm === norm;
    });
  }, [newMemberPhone, allClients, clients]);

  const exactSameNamePhoneMatch = React.useMemo(() => {
    const trimmed = newMemberName.trim().toLowerCase();
    if (!trimmed || matchingFamilyByPhone.length === 0) return null;
    return matchingFamilyByPhone.find((c) => (c.name || '').trim().toLowerCase() === trimmed) || null;
  }, [newMemberName, matchingFamilyByPhone]);

  React.useEffect(() => {
    if (!isNewMemberOpen) return;
    if (matchingFamilyByPhone.length > 0 && !exactSameNamePhoneMatch) {
      setNewMemberLinked(true);
    }
  }, [isNewMemberOpen, matchingFamilyByPhone.length, exactSameNamePhoneMatch]);
  const [newMemberReferredBy, setNewMemberReferredBy] = useState('');
  const [referredByDropdownOpen, setReferredByDropdownOpen] = useState(false);
  // Walk-in enrollment states
  const [enrollInPackage, setEnrollInPackage] = useState(false);
  const [enrollPackageName, setEnrollPackageName] = useState('');
  const [enrollStartDate, setEnrollStartDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [enrollAmount, setEnrollAmount] = useState('');
  const [enrollPaymentMethod, setEnrollPaymentMethod] = useState('Cash');
  const [enrollInstapayRef, setEnrollInstapayRef] = useState('');
  const [enrollTenders, setEnrollTenders] = useState<PaymentTenderLeg[]>([{ method: 'Cash', amount: 0 }]);
  const [enrollInstallmentCount, setEnrollInstallmentCount] = useState(2);
  const [enrollFirstDueDate, setEnrollFirstDueDate] = useState(() => format(addDays(new Date(), 30), 'yyyy-MM-dd'));
  const [enrollCoachName, setEnrollCoachName] = useState('');
  const [enrollReceiptSerial, setEnrollReceiptSerial] = useState('');
  const [enrollNotes, setEnrollNotes] = useState('');
  const [newMemberDupMatches, setNewMemberDupMatches] = useState<DuplicateMatchItem[]>([]);
  const [newMemberSharedPhoneConfirmed, setNewMemberSharedPhoneConfirmed] = useState(false);
  const [newMemberSharedPhoneReason, setNewMemberSharedPhoneReason] = useState('');
  const [enrollPricing, setEnrollPricing] = useState<PricingControlsState>(DEFAULT_PRICING_STATE);
  const [newMemberNationalId, setNewMemberNationalId] = useState('');
  const [newMemberIdScanUrl, setNewMemberIdScanUrl] = useState('');
  const [newMemberCorporateId, setNewMemberCorporateId] = useState('');
  const [predictedMemberId, setPredictedMemberId] = useState('');
  const { companies: corporateCompanies } = useCorporateCompanies();

  React.useEffect(() => {
    if (!isNewMemberOpen) {
      setPredictedMemberId('');
      return;
    }
    const selPkg = enrollPackageName
      ? dedupedVisiblePackages.find((p) => p.name === enrollPackageName)
      : null;
    const effectivePrefix = (
      selPkg && isPrimaryGymMembershipPackage(selPkg) && newMemberCodePrefix !== 'P'
        ? ''
        : newMemberCodePrefix || (selPkg ? inferRecommendedAccountPrefix(selPkg) : '') || ''
    ) as MemberCodePrefix;

    let cancelled = false;
    void predictNextMemberId(effectivePrefix, allClients && allClients.length > 0 ? allClients : clients).then(
      (id) => {
        if (!cancelled) setPredictedMemberId(id);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [isNewMemberOpen, enrollPackageName, newMemberCodePrefix, dedupedVisiblePackages, allClients, clients]);
  const [isCorporateManagerOpen, setIsCorporateManagerOpen] = useState(false);
  const [filterCorporate, setFilterCorporate] = useState('All');
  const canApplyDiscount = can('payments.apply_discount') || isManagerOrSama || (isInzanTenant && (currentUser?.role === 'admin' || currentUser?.role === 'manager' || currentUser?.role === 'super_admin'));

  const [upgradeDialogClientId, setUpgradeDialogClientId] = useState<string | null>(null);
  const [upgradePkgName, setUpgradePkgName] = useState('');
  const [upgradeStartDate, setUpgradeStartDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [upgradePaymentMethod, setUpgradePaymentMethod] = useState('Cash');
  const [upgradeInstapayRef, setUpgradeInstapayRef] = useState('');
  const [upgradeTenders, setUpgradeTenders] = useState<PaymentTenderLeg[]>([{ method: 'Cash', amount: 0 }]);
  const [upgradeInstallmentCount, setUpgradeInstallmentCount] = useState(2);
  const [upgradeFirstDueDate, setUpgradeFirstDueDate] = useState(() => format(addDays(new Date(), 30), 'yyyy-MM-dd'));
  const [upgradeNotes, setUpgradeNotes] = useState('');
  const [upgradeSalesRep, setUpgradeSalesRep] = useState('unassigned');
  const [upgradePricing, setUpgradePricing] = useState<PricingControlsState>(DEFAULT_PRICING_STATE);
  const [upgradeNationalId, setUpgradeNationalId] = useState('');
  const [upgradeIdScanUrl, setUpgradeIdScanUrl] = useState('');
  const [upgradeCorporateId, setUpgradeCorporateId] = useState('');
  const [upgradeCreditMode, setUpgradeCreditMode] = useState<UpgradeCreditMode>('full_paid');
  const [upgradeCustomCredit, setUpgradeCustomCredit] = useState('');
  const [upgradeCoachName, setUpgradeCoachName] = useState('');

  const [renewDialogClientId, setRenewDialogClientId] = useState<string | null>(null);
  const [renewPkgName, setRenewPkgName] = useState('');
  const [renewStartDate, setRenewStartDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [renewPaymentMethod, setRenewPaymentMethod] = useState('Cash');
  const [renewInstapayRef, setRenewInstapayRef] = useState('');
  const [renewSalesRep, setRenewSalesRep] = useState('unassigned');
  const [renewCoachName, setRenewCoachName] = useState('');
  const [renewPricing, setRenewPricing] = useState<PricingControlsState>(DEFAULT_PRICING_STATE);
  const [renewNationalId, setRenewNationalId] = useState('');
  const [renewIdScanUrl, setRenewIdScanUrl] = useState('');
  const [renewCorporateId, setRenewCorporateId] = useState('');
  const [renewTenders, setRenewTenders] = useState<PaymentTenderLeg[]>([{ method: 'Cash', amount: 0 }]);
  const [renewInstallmentCount, setRenewInstallmentCount] = useState(2);
  const [renewFirstDueDate, setRenewFirstDueDate] = useState(() => format(addDays(new Date(), 30), 'yyyy-MM-dd'));
  const [renewNotes, setRenewNotes] = useState('');

  // Add Package & Record Payment dialog for existing members
  const [addPackageDialogClientId, setAddPackageDialogClientId] = useState<string | null>(null);
  const [addPackageName, setAddPackageName] = useState('');
  const [addPackageStartDate, setAddPackageStartDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [addPackageAmount, setAddPackageAmount] = useState('');
  const [addPackageMethod, setAddPackageMethod] = useState('Cash');
  const [addPackageInstapayRef, setAddPackageInstapayRef] = useState('');
  const [addPackageTenders, setAddPackageTenders] = useState<PaymentTenderLeg[]>([{ method: 'Cash', amount: 0 }]);
  const [addPackageInstallmentCount, setAddPackageInstallmentCount] = useState(2);
  const [addPackageFirstDueDate, setAddPackageFirstDueDate] = useState(() => format(addDays(new Date(), 30), 'yyyy-MM-dd'));
  const [addPackageSalesRep, setAddPackageSalesRep] = useState('unassigned');
  const [addPackageCoachName, setAddPackageCoachName] = useState('');
  const [addPackageNotes, setAddPackageNotes] = useState('');
  const [addPackageRecordPayment, setAddPackageRecordPayment] = useState(true);
  const [addPackagePricing, setAddPackagePricing] = useState<PricingControlsState>(DEFAULT_PRICING_STATE);
  const [addPackageNationalId, setAddPackageNationalId] = useState('');
  const [addPackageIdScanUrl, setAddPackageIdScanUrl] = useState('');
  const [addPackageCorporateId, setAddPackageCorporateId] = useState('');

  // Stable operation ids for payment flows (reset when each dialog opens)
  const { operationId: newMemberOperationId, resetOperationId: resetNewMemberOperationId } = useOperationId();
  const { operationId: upgradeOperationId, resetOperationId: resetUpgradeOperationId } = useOperationId();
  const { operationId: renewOperationId, resetOperationId: resetRenewOperationId } = useOperationId();
  const { operationId: addPackageOperationId, resetOperationId: resetAddPackageOperationId } = useOperationId();

  React.useEffect(() => { if (isNewMemberOpen) resetNewMemberOperationId(); }, [isNewMemberOpen, resetNewMemberOperationId]);
  React.useEffect(() => {
    if (upgradeDialogClientId) {
      resetUpgradeOperationId();
      setUpgradeCreditMode('full_paid');
      setUpgradeCustomCredit('');
      const target = findMemberById(upgradeDialogClientId);
      const existingCoach = String(
        target?.assignedCoachName || (target as any)?.trainerName || ''
      ).trim();
      setUpgradeCoachName(existingCoach);
    }
  }, [upgradeDialogClientId, resetUpgradeOperationId]);
  const findMatchingPackage = (rawName?: string | null) => {
    const clean = String(rawName || '').trim().toLowerCase();
    if (!clean) return undefined;
    const normClean = clean.replace(/[^a-z0-9]+/gi, ' ').trim();
    const direct =
      packages.find((p) => p.name === rawName) ||
      packages.find((p) => String(p.name || '').trim().toLowerCase() === clean) ||
      packages.find((p) => String((p as any).legacyName || '').trim().toLowerCase() === clean) ||
      packages.find(
        (p) =>
          Array.isArray((p as any).searchAliases) &&
          (p as any).searchAliases.some((a: any) => String(a || '').trim().toLowerCase() === clean)
      ) ||
      (normClean
        ? packages.find((p) => String(p.name || '').toLowerCase().replace(/[^a-z0-9]+/gi, ' ').trim() === normClean)
        : undefined);
    if (direct) return direct;
    const ranked = rankPackagesForSearch(packages, String(rawName || ''), 1)[0];
    return ranked && ranked.score >= 700 ? ranked.pkg : undefined;
  };

  React.useEffect(() => {
    if (renewDialogClientId) {
      resetRenewOperationId();
      const matchedPkg = findMatchingPackage(renewPkgName);
      if (matchedPkg && matchedPkg.name !== renewPkgName) {
        setRenewPkgName(matchedPkg.name);
      }
      setRenewPricing(DEFAULT_PRICING_STATE);
      setRenewTenders([{ method: 'Cash', amount: Number(matchedPkg?.price || 0) }]);
      setRenewInstallmentCount(2);
      setRenewFirstDueDate(format(addDays(new Date(), 30), 'yyyy-MM-dd'));
      setRenewNotes('');
      const target = findMemberById(renewDialogClientId);
      const activeSgfPkgCoach = (target?.packages || []).find(
        (cp) =>
          cp.status === 'Active' &&
          isSgfAcademyPackageName(cp.packageName, (cp as any).packageCategory || (cp as any).category) &&
          ((cp as any).coachName || cp.trainerName)
      );
      const seededCoach = String(
        (activeSgfPkgCoach as any)?.coachName ||
          activeSgfPkgCoach?.trainerName ||
          target?.assignedCoachName ||
          (target as any)?.trainerName ||
          ''
      ).trim();
      const pkgIsSgf =
        isInzanTenant && Boolean(matchedPkg && isSgfAcademyPackageName(matchedPkg.name, matchedPkg.category));
      const pool = pkgIsSgf ? sgfInstructors : availableCoaches;
      const validMatch = pool.find(
        (c) => c.name.toLowerCase() === seededCoach.toLowerCase() || c.id === seededCoach
      );
      setRenewCoachName(validMatch ? validMatch.name : '');
    }
  }, [renewDialogClientId, resetRenewOperationId]);

  React.useEffect(() => {
    if (!renewDialogClientId || !renewPkgName) return;
    const matchedPkg = findMatchingPackage(renewPkgName);
    if (!matchedPkg) return;
    if (matchedPkg.name !== renewPkgName) {
      setRenewPkgName(matchedPkg.name);
    }
    if (renewTenders.length <= 1 && (!renewTenders[0]?.amount || renewTenders[0].amount === 0) && matchedPkg.price > 0) {
      const renewClient = renewDialogClientId ? findMemberById(renewDialogClientId) : null;
      const resolved = isInzanTenant
        ? resolveInzanPackagePrice(matchedPkg, renewClient)
        : { effectivePrice: matchedPkg.price };
      setRenewTenders([{ method: renewTenders[0]?.method || 'Cash', amount: resolved.effectivePrice }]);
    }
  }, [renewDialogClientId, renewPkgName, packages]);
  React.useEffect(() => {
    if (addPackageDialogClientId) {
      resetAddPackageOperationId();
      setAddPackageTenders([{ method: 'Cash', amount: 0 }]);
      setAddPackageInstallmentCount(2);
    }
  }, [addPackageDialogClientId, resetAddPackageOperationId]);

  const applyCorporateDealToPricing = (
    comp: { id: string; name: string; code: string; discountType: 'percentage' | 'amount'; discountValue: number } | null,
    setPricing: React.Dispatch<React.SetStateAction<PricingControlsState>>
  ) => {
    if (!comp) {
      setPricing((prev) => ({
        ...prev,
        discountType: 'none',
        discountValue: '',
        discountReason: 'Standard',
        discountExplanation: '',
        corporateCompanyId: '',
        corporateCompanyName: '',
      }));
      return;
    }
    setPricing((prev) => ({
      ...prev,
      discountType: comp.discountValue > 0 ? comp.discountType : 'none',
      discountValue: comp.discountValue > 0 ? String(comp.discountValue) : '',
      discountReason: 'Corporate',
      discountExplanation: `Corporate Account Deal: ${comp.code} (${comp.name})`,
      corporateCompanyId: comp.id,
      corporateCompanyName: comp.code || comp.name,
    }));
  };

  const findMemberByIdRef = useRef(findMemberById);
  findMemberByIdRef.current = findMemberById;
  const usersRef = useRef(users);
  usersRef.current = users;
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;
  const corporateCompaniesRef = useRef(corporateCompanies);
  corporateCompaniesRef.current = corporateCompanies;

  React.useEffect(() => {
    if (!renewDialogClientId) return;
    const c = findMemberByIdRef.current(renewDialogClientId);
    const resolvedRep = resolveClientSalesRep(c, usersRef.current, currentUserRef.current);
    setRenewSalesRep(resolvedRep.repId);
    setRenewNationalId(c?.nationalId || '');
    setRenewIdScanUrl(getMemberNationalIdScanUrl(c));
    const cCorpId = c?.corporateCompanyId || '';
    setRenewCorporateId(cCorpId);
    if (cCorpId) {
      const comp = corporateCompaniesRef.current.find(co => co.id === cCorpId) || null;
      if (comp) applyCorporateDealToPricing(comp, setRenewPricing);
    }
  }, [renewDialogClientId, fetchedFallbackClient?.id]);

  React.useEffect(() => {
    if (!upgradeDialogClientId) return;
    const c = findMemberByIdRef.current(upgradeDialogClientId);
    const resolvedRep = resolveClientSalesRep(c, usersRef.current, currentUserRef.current);
    setUpgradeSalesRep(resolvedRep.repId);
    setUpgradeNationalId(c?.nationalId || '');
    setUpgradeIdScanUrl(getMemberNationalIdScanUrl(c));
    const cCorpId = c?.corporateCompanyId || '';
    setUpgradeCorporateId(cCorpId);
    if (cCorpId) {
      const comp = corporateCompaniesRef.current.find(co => co.id === cCorpId) || null;
      if (comp) applyCorporateDealToPricing(comp, setUpgradePricing);
    }
  }, [upgradeDialogClientId, fetchedFallbackClient?.id]);

  React.useEffect(() => {
    if (!addPackageDialogClientId) return;
    const c = findMemberByIdRef.current(addPackageDialogClientId);
    const resolvedRep = resolveClientSalesRep(c, usersRef.current, currentUserRef.current);
    setAddPackageSalesRep(resolvedRep.repId);
    const existingCoach = c?.assignedCoachName || (c as any)?.trainerName || (c as any)?.coach || c?.staffAssignments?.coach?.staffName || '';
    if (existingCoach && existingCoach !== 'unassigned') {
      setAddPackageCoachName(existingCoach);
    } else {
      setAddPackageCoachName('');
    }
    setAddPackageNationalId(c?.nationalId || '');
    setAddPackageIdScanUrl(getMemberNationalIdScanUrl(c));
    const cCorpId = c?.corporateCompanyId || '';
    setAddPackageCorporateId(cCorpId);
    if (cCorpId) {
      const comp = corporateCompaniesRef.current.find(co => co.id === cCorpId) || null;
      if (comp) applyCorporateDealToPricing(comp, setAddPackagePricing);
    }
  }, [addPackageDialogClientId, fetchedFallbackClient?.id]);

  const [searchTerm, setSearchTerm] = useState('');
  const [idSearchTerm, setIdSearchTerm] = useState('');
  const [searchMode, setSearchMode] = useState<'general' | 'id'>('general');
  const [partialIdMatch, setPartialIdMatch] = useState(false);
  const effectivePartialMatch = !exactSearchEnabled || partialIdMatch;
  const [fullPageView, setFullPageView] = useState(false);
  const [filterBranch, setFilterBranch] = useState('All');
  const [filterRep, setFilterRep] = useState('all');
  const [sortBy, setSortBy] = useState('newest');
  const [filterDiscount, setFilterDiscount] = useState('All');
  const [filterGender, setFilterGender] = useState('All');
  const [inbodyFilter, setInbodyFilter] = useState<'all' | 'has_scan' | 'no_scan'>('all');
  const [filterCategory, setFilterCategory] = useState('All');
  const [filterCoach, setFilterCoach] = useState('All');
  // Advanced criteria search (RedGITS-style): month + date range + lead from + source
  const [filterMonth, setFilterMonth] = useState(() => (monthFilterEnabled ? cairoCurrentMonthKey() : ''));
  const [filterFromDate, setFilterFromDate] = useState(() => (monthFilterEnabled ? monthBounds(cairoCurrentMonthKey())?.from || '' : ''));
  const [filterToDate, setFilterToDate] = useState(() => (monthFilterEnabled ? monthBounds(cairoCurrentMonthKey())?.to || '' : ''));
  React.useEffect(() => {
    if (!monthFilterEnabled) {
      setFilterMonth('');
      setFilterFromDate('');
      setFilterToDate('');
    }
  }, [monthFilterEnabled]);
  const [filterLeadFrom, setFilterLeadFrom] = useState('All');
  const [filterSource, setFilterSource] = useState('All');
  const [filterDateField, setFilterDateField] = useState<'joined' | 'expiry'>('joined');
  const [showMoreMemberFilters, setShowMoreMemberFilters] = useState(false);

  // Interaction Logging State
  const [interactionType, setInteractionType] = useState<InteractionType>('Call');
  const [interactionOutcome, setInteractionOutcome] = useState<InteractionOutcome>('Interested');
  const [interactionNotes, setInteractionNotes] = useState('');
  const [nextFollowUpDate, setNextFollowUpDate] = useState('');
  const [newComment, setNewComment] = useState('');

  // Member Details Sub-Tabs States
  const [freezePackageId, setFreezePackageId] = useState<string>('');
  const [freezeType, setFreezeType] = useState<'Normal' | 'Back Freeze' | 'Medical'>('Normal');
  const [freezeStartDate, setFreezeStartDate] = useState<string>(format(new Date(), 'yyyy-MM-dd'));
  const [freezeEndDate, setFreezeEndDate] = useState<string>('');
  const [freezeReason, setFreezeReason] = useState<string>('');
  const [newDocName, setNewDocName] = useState<string>('');
  const [newDocUrl, setNewDocUrl] = useState<string>('');
  const [transferPackageId, setTransferPackageId] = useState<string>('');
  const [transferRecipientId, setTransferRecipientId] = useState<string>('');
  const [transferFee, setTransferFee] = useState<string>('');
  const [accountRecipientId, setAccountRecipientId] = useState<string>('');

  const deferredSearchTerm = useDeferredValue(searchTerm);
  const deferredIdSearchTerm = useDeferredValue(idSearchTerm);
  const deferredGlobalSearchQuery = useDeferredValue(searchQuery);
  const deferredFilterBranch = useDeferredValue(filterBranch);

  // Debounce timers for member name/phone updates
  const debounceTimers = useRef<Record<string, any>>({});
  const debouncedUpdate = (clientId: string, updates: any, delayMs = 500) => {
    const key = `${clientId}-${Object.keys(updates)[0]}`;
    if (debounceTimers.current[key]) {
      clearTimeout(debounceTimers.current[key]);
    }
    debounceTimers.current[key] = setTimeout(() => {
      updateClient(clientId, updates);
      delete debounceTimers.current[key];
    }, delayMs);
  };
  const deferredFilterRep = useDeferredValue(filterRep);
  const deferredActiveTab = useDeferredValue(activeTab);
  const deferredSortBy = useDeferredValue(sortBy);
  const deferredFilterDiscount = useDeferredValue(filterDiscount);
  const deferredFilterGender = useDeferredValue(filterGender);
  const deferredFilterCategory = useDeferredValue(filterCategory);
  const deferredFilterCoach = useDeferredValue(filterCoach);
  const deferredFilterCorporate = useDeferredValue(filterCorporate);
  const idSearchUserEditedRef = React.useRef(false);
  const searchUserEditedRef = React.useRef(false);

  // Absorb a top header multi-match search into Clients local bottom search bar, then clear the top header bar
  React.useEffect(() => {
    const incoming = (searchQuery || '').trim();
    if (!incoming) return;
    if (searchScope === 'id') {
      idSearchUserEditedRef.current = false;
      setIdSearchTerm(incoming);
      setSearchTerm('');
      setSearchMode('id');
    } else {
      searchUserEditedRef.current = false;
      setSearchTerm(incoming);
      setIdSearchTerm('');
    }
    setClientLookupQuery?.(incoming);
    clearHeaderSearch();
  }, [searchQuery, searchScope, setClientLookupQuery, clearHeaderSearch]);

  React.useEffect(() => {
    if (!idSearchUserEditedRef.current) return;
    const timer = window.setTimeout(() => {
      idSearchUserEditedRef.current = false;
      if (!searchTerm.trim()) {
        if (setClientLookupQuery) {
          setClientLookupQuery(idSearchTerm);
        } else {
          setSearchScope(idSearchTerm.trim() ? 'id' : 'default');
          setSearchQuery(idSearchTerm);
        }
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [idSearchTerm, searchTerm, setClientLookupQuery, setSearchQuery, setSearchScope]);

  React.useEffect(() => {
    if (!searchUserEditedRef.current) return;
    const timer = window.setTimeout(() => {
      searchUserEditedRef.current = false;
      if (setClientLookupQuery) {
        setClientLookupQuery(searchTerm);
      } else {
        setSearchScope(searchTerm.trim() ? (isInzanTenant ? 'account' : 'default') : 'default');
        setSearchQuery(searchTerm);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchTerm, setClientLookupQuery, setSearchQuery, setSearchScope, isInzanTenant]);

  React.useEffect(() => {
    setFullPageView(false);
  }, [activeClientId]);

  React.useEffect(() => {
    if (activeTab === 'referrals' || (activeTab === 'expired' && !isD1AdapterActive())) {
      fetchExpiredMembers();
    }
  }, [activeTab, fetchExpiredMembers]);

  const buildPackageWithCorporateDeal = (basePkg: any, corporateId?: string) => {
    if (!basePkg || !corporateId) return basePkg;
    const comp = corporateCompanies.find((c) => c.id === corporateId);
    if (!comp) return basePkg;
    const extraDaysTotal = (Number(comp.extraMonths || 0) * 30) + Number(comp.extraDays || 0);
    const baseFreeze = Number(basePkg.freezeAllowanceDays ?? basePkg.benefits?.freezeAllowanceDays ?? 0);
    const baseFreePt = Number(basePkg.freePtSessions ?? basePkg.benefits?.freePtSessions ?? 0);
    const baseInvites = Number(basePkg.guestInvitations ?? basePkg.benefits?.guestInvitations ?? 0);

    return {
      ...basePkg,
      expiryDays: (Number(basePkg.expiryDays) || 30) + extraDaysTotal,
      freezeAllowanceDays: baseFreeze + Number(comp.extraFreezeDays || 0),
      freePtSessions: baseFreePt + Number(comp.extraFreePtSessions || 0),
      guestInvitations: baseInvites + Number(comp.extraInvitations || 0),
      benefits: {
        ...(basePkg.benefits || {}),
        freezeAllowanceDays: baseFreeze + Number(comp.extraFreezeDays || 0),
        freePtSessions: baseFreePt + Number(comp.extraFreePtSessions || 0),
        guestInvitations: baseInvites + Number(comp.extraInvitations || 0),
      },
    };
  };

  const handleAddMember = async () => {
    if (isSubmittingMemberActionRef.current) return;
    const nameCheck = validateMemberName(newMemberName);
    if (!nameCheck.valid) {
      alert(nameCheck.error || 'Please enter a valid member name (at least 2 characters).');
      return;
    }
    const phoneCheck = validateEgyptPhone(newMemberPhone);
    if (!phoneCheck.valid) {
      alert(phoneCheck.error || 'Please enter a valid 11-digit Egyptian mobile number.');
      return;
    }
    if (
      !isDuplicateGateSatisfied({
        matches: newMemberDupMatches,
        overrideMode: 'shared_number',
        overrideReason: newMemberSharedPhoneReason,
        sharedNumberConfirmed: newMemberSharedPhoneConfirmed,
      })
    ) {
      alert('A member already exists with this phone number. Tick "Shared number" and enter a reason (e.g. sibling/family) to save anyway.');
      return;
    }

    if (isInzanTenant) {
      const idCheck = validateMemberNationalIdAndScan(null, newMemberNationalId, newMemberIdScanUrl, {
        requireScan: false,
        requireNationalId: false,
      });
      if (!idCheck.valid) {
        alert(idCheck.error);
        return;
      }
    }
    
    if (!isInzanTenant && (newMemberCategory?.toLowerCase().includes('kids') || newMemberCategory?.toLowerCase().includes('junior')) && newMemberBranch && !['maxim', 'mivida', 'playa'].includes(normalizeBranchName(newMemberBranch))) {
      alert('Kids and Junior members must be assigned to Maxim, Mivida, or Playa branch.');
      return;
    }

    if (enrollInPackage) {
      if (!enrollPackageName) {
        alert('Please select a package or uncheck "Enroll in Package & Record Payment".');
        return;
      }
      const sgfPkgCheck = packages.find((p) => p.name === enrollPackageName);
      if (isInzanTenant && isSgfAcademyPackageName(enrollPackageName, sgfPkgCheck?.category) && !enrollCoachName.trim()) {
        alert('Instructor is required for every SGF enrollment.');
        return;
      }
      const badEnrollIpn = enrollTenders.find((l) => l.method === 'Instapay' && l.instapayRef && !/^\d{12}$/.test(l.instapayRef));
      if (badEnrollIpn || (enrollPaymentMethod === 'Instapay' && enrollInstapayRef && !/^\d{12}$/.test(enrollInstapayRef))) {
        alert('Please enter a valid 12-digit Instapay reference number.');
        return;
      }
      const discCheck = validateDiscountJustification(enrollPricing);
      if (!discCheck.valid) {
        alert(discCheck.error);
        return;
      }
      const enrollPkgMatch = packages.find(p => p.name === enrollPackageName);
      const enrollGross = enrollAmount ? parseFloat(enrollAmount) : (enrollPkgMatch ? enrollPkgMatch.price : 0);
      const enrollPreCalc = calculatePricing({
        grossAmount: enrollGross,
        discountType: enrollPricing.discountType,
        discountValue: enrollPricing.discountValue ? Number(enrollPricing.discountValue) : undefined,
        amountPaid: enrollPricing.amountPaid ? Number(enrollPricing.amountPaid) : undefined,
        discountReasonText: enrollPricing.discountReasonText || enrollPricing.discountExplanation,
      });
      if (enrollTenders.length >= 2) {
        const splitSum = enrollTenders.filter((l) => Number(l.amount) > 0).reduce((s, l) => s + Number(l.amount || 0), 0);
        if (Math.abs(splitSum - enrollPreCalc.amountPaid) > 0.5) {
          alert(`Split payment methods total (${splitSum.toLocaleString()} LE) must equal Paid Amount (${enrollPreCalc.amountPaid.toLocaleString()} LE).`);
          return;
        }
      }
      const partialChoice = validatePartialOrDiscountChoice(enrollPricing, enrollPreCalc);
      if (!partialChoice.valid) {
        alert(partialChoice.error);
        return;
      }
    }

    isSubmittingMemberActionRef.current = true;
    setMemberActionLabel('Creating member profile & syncing…');
    setIsSubmittingMemberAction(true);
    try {
      const selectedCorp = corporateCompanies.find(c => c.id === newMemberCorporateId) || null;
      const initialDocs = newMemberIdScanUrl
        ? [{ id: `doc-${Date.now()}`, name: 'National ID Scan', url: newMemberIdScanUrl, uploadDate: new Date().toISOString() }]
        : [];
      const enrollPkgObj = enrollPackageName ? packages.find(p => p.name === enrollPackageName) : null;
      const effectivePrefix = (
        enrollPkgObj && isPrimaryGymMembershipPackage(enrollPkgObj) && newMemberCodePrefix !== 'P'
          ? ''
          : (newMemberCodePrefix || (enrollPkgObj ? inferRecommendedAccountPrefix(enrollPkgObj) : null) || '')
      ) as '' | 'Q' | 'O' | 'C' | 'P';
      const targetClientId = await addClient({
        id: Math.random().toString(36).substr(2, 9),
        name: nameCheck.normalized || newMemberName.trim(),
        phone: phoneCheck.normalized || newMemberPhone.trim(),
        status: 'Active',
        branch: newMemberBranch || undefined,
        stage: 'Converted',
        comments: [],
        interactions: [],
        assignedTo: newMemberAssignedTo !== 'unassigned' && newMemberAssignedTo ? newMemberAssignedTo : (currentUser?.role === 'rep' ? currentUser.id : undefined),
        startDate: new Date().toISOString(),
        linkedAccount: newMemberLinked || undefined,
        gender: newMemberGender,
        ...(newMemberSharedPhoneConfirmed && newMemberSharedPhoneReason.trim()
          ? {
              sharedPhone: true,
              sharedPhoneReason: newMemberSharedPhoneReason.trim(),
            }
          : {}),
        memberCategory: effectivePrefix === 'O' && newMemberCategory === 'Adults' ? 'Junior Only' : newMemberCategory,
        ...(effectivePrefix ? { memberCodePrefix: effectivePrefix } : {}),
        ...(effectivePrefix === 'O' ? { isUnder16: true } : {}),
        referredBy: newMemberReferredBy.trim() || undefined,
        referredByName: newMemberReferredBy.trim() || undefined,
        nationalId: newMemberNationalId ? newMemberNationalId.trim() : undefined,
        nationalIdPhotoUrl: newMemberIdScanUrl || undefined,
        documents: initialDocs.length > 0 ? initialDocs : undefined,
        corporateCompanyId: selectedCorp?.id || undefined,
        corporateCompanyName: selectedCorp ? (selectedCorp.code || selectedCorp.name) : undefined,
      });

      if (newMemberReferredBy.trim()) {
        const refRaw = newMemberReferredBy.trim();
        const refQuery = refRaw.toLowerCase().replace(/^#/, '');
        const referralPool = [...(allClients || []), ...clients];
        const referringMember = referralPool.find(c => 
          c.id === refRaw || 
          (c.memberId && String(c.memberId).toLowerCase() === refQuery) ||
          (c.name && c.name.toLowerCase() === refRaw.toLowerCase()) ||
          (c.phone && c.phone === refRaw) ||
          (c.name && c.memberId && `${c.name} (#${c.memberId})`.toLowerCase() === refRaw.toLowerCase())
        ) || rankClientsForPicker(referralPool, refRaw, 1)[0]?.client;
        if (referringMember) {
          creditPoints(
            referringMember.id,
            100,
            'referral',
            `Referral loyalty bonus: referred new member ${nameCheck.normalized || newMemberName.trim()}`,
            currentUser?.id || 'system'
          ).catch(err => console.warn('Referral reward failed:', err));
        }
      }

      if (enrollInPackage && targetClientId) {
        const rawPkg = packages.find(p => p.name === enrollPackageName);
        const pkg = buildPackageWithCorporateDeal(rawPkg, newMemberCorporateId);
        const grossAmount = enrollAmount ? parseFloat(enrollAmount) : (rawPkg ? rawPkg.price : 0);
        const enrollPricingResult = calculatePricing({
          grossAmount,
          discountType: enrollPricing.discountType,
          discountValue: enrollPricing.discountValue ? Number(enrollPricing.discountValue) : undefined,
          amountPaid: enrollPricing.amountPaid ? Number(enrollPricing.amountPaid) : undefined,
          discountReasonText: enrollPricing.discountReasonText || enrollPricing.discountExplanation,
        });
        if (!enrollPricingResult.valid) {
          throw new Error(enrollPricingResult.error || 'Invalid pricing');
        }
        const repId = newMemberAssignedTo !== 'unassigned' && newMemberAssignedTo ? newMemberAssignedTo : (currentUser?.id || '');
        const repName = users.find(u => u.id === repId)?.name || '';

        const enrollPkgForCoach = packages.find((p) => p.name === enrollPackageName);
        const isEnrollSgfPkg =
          isInzanTenant && isSgfAcademyPackageName(enrollPackageName, enrollPkgForCoach?.category);
        const enrollCoachPool = isEnrollSgfPkg ? sgfInstructors : availableCoaches;
        const selectedEnrollCoach = enrollCoachPool.find(
          c => c.name.toLowerCase() === (enrollCoachName || '').toLowerCase() || c.id === enrollCoachName
        );
        const cleanEnrollCoachName =
          enrollCoachName && enrollCoachName !== 'unassigned'
            ? (selectedEnrollCoach?.name || enrollCoachName)
            : undefined;

        const effectiveEnrollLegs: PaymentTenderLeg[] =
          enrollTenders.length >= 2
            ? enrollTenders.filter((l) => Number(l.amount) > 0)
            : [
                {
                  method: (enrollTenders[0]?.method || enrollPaymentMethod || 'Cash') as any,
                  amount: enrollPricingResult.amountPaid,
                  instapayRef: enrollTenders[0]?.instapayRef || enrollInstapayRef || undefined,
                },
              ];
        const enrollTenderPayload = buildPaymentTenderPayload(
          effectiveEnrollLegs,
          (effectiveEnrollLegs[0]?.method || enrollPaymentMethod || 'Cash') as any,
          enrollPricingResult.amountPaid,
          enrollInstapayRef
        );
        const enrollGeneratedInstallments =
          enrollPricingResult.remainingBalance > 0.5
            ? splitInstallmentsEvenly(
                enrollPricingResult.remainingBalance,
                enrollInstallmentCount,
                enrollFirstDueDate,
                30
              ).map((inst) => ({
                id: `inst_${inst.index}_${Date.now()}`,
                amount: inst.amount,
                dueDate: inst.dueDate,
                status: 'pending' as const,
              }))
            : undefined;

        await processPaymentTransaction({
          clientId: targetClientId,
          clientName: nameCheck.normalized || newMemberName.trim(),
          clientBranch: newMemberBranch,
          clientStatus: 'Active',
          amount: enrollPricingResult.netAmount,
          originalAmount: grossAmount,
          amount_paid: enrollPricingResult.amountPaid,
          method: enrollTenderPayload.method,
          secondaryMethod: enrollTenderPayload.secondaryMethod,
          primaryTenderAmount: enrollTenderPayload.primaryTenderAmount,
          secondaryTenderAmount: enrollTenderPayload.secondaryTenderAmount,
          paymentTenders: enrollTenderPayload.paymentTenders,
          instapayRef: enrollTenderPayload.instapayRef,
          installments: enrollGeneratedInstallments,
          packageType: enrollPackageName,
          packageCategory: resolvePaymentCategory(enrollPackageName),
          coachId: selectedEnrollCoach?.id,
          coachName: cleanEnrollCoachName,
          ...(isEnrollSgfPkg && cleanEnrollCoachName
            ? { instructorName: cleanEnrollCoachName, academyScope: 'sgf' as const }
            : {}),
          notes: `${enrollNotes || ''}${enrollTenderPayload.splitNoteSuffix || ''}`.trim() || undefined,
          receiptSerial: enrollReceiptSerial.trim() || undefined,
          sales_rep_id: repId,
          salesName: repName,
          recordedBy: currentUser?.id || '',
          recordedByName: currentUser?.name || '',
          paymentDate: safeIsoDate(enrollStartDate, true),
          startDate: safeIsoDate(enrollStartDate, true),
          systemPackage: pkg,
          isUpgradePayment: false,
          isRenewal: false,
          discountType: enrollPricing.discountType === 'none' ? undefined : enrollPricing.discountType,
          discountValue: enrollPricing.discountType === 'none' ? undefined : Number(enrollPricing.discountValue),
          discountedAmount: enrollPricingResult.netAmount,
          discountReason: enrollPricing.discountReason !== 'Standard' ? enrollPricing.discountReason : undefined,
          discountReasonText: enrollPricing.discountType !== 'none' ? (enrollPricing.discountReasonText || enrollPricing.discountExplanation) : undefined,
          discountExplanation: enrollPricing.discountType !== 'none' ? (enrollPricing.discountExplanation || enrollPricing.discountReasonText) : undefined,
          corporateCompanyId: selectedCorp?.id || undefined,
          corporateCompanyName: selectedCorp ? (selectedCorp.code || selectedCorp.name) : undefined,
          operationId: newMemberOperationId,
        });

        notifyPaymentWithWhatsAppReceipt({
          title: `Enrolled ${nameCheck.normalized || newMemberName.trim()}`,
          description: `${enrollPackageName} • ${enrollPricingResult.amountPaid.toLocaleString()} LE collected`,
          clubName: branding?.companyName || (isInzanTenant ? 'Inzan Athletics' : 'Strike Boxing Club'),
          client: {
            id: targetClientId,
            name: nameCheck.normalized || newMemberName.trim(),
            phone: phoneCheck.normalized || newMemberPhone.trim(),
            status: 'Active',
          },
          payment: {
            id: newMemberOperationId,
            clientId: targetClientId,
            client_name: nameCheck.normalized || newMemberName.trim(),
            amount: enrollPricingResult.netAmount,
            amount_paid: enrollPricingResult.amountPaid,
            discountedAmount: enrollPricingResult.netAmount,
            method: enrollTenderPayload.method,
            paymentTenders: enrollTenderPayload.paymentTenders,
            packageType: enrollPackageName,
            date: safeIsoDate(enrollStartDate, true),
            created_at: new Date().toISOString(),
          },
        });
      }

      if (newMemberDupMatches.length > 0 && (newMemberSharedPhoneConfirmed || newMemberDupMatches.some((m) => m.severity === 'warn'))) {
        await logDuplicateOverrideAudit({
          entityType: 'member',
          entityId: targetClientId,
          staffId: currentUser?.id,
          staffName: currentUser?.name || currentUser?.email,
          reason: newMemberSharedPhoneReason.trim() || 'email_duplicate_warning_acknowledged',
          matches: newMemberDupMatches,
        });
      }
      setNewMemberSharedPhoneConfirmed(false);
      setNewMemberSharedPhoneReason('');
      setNewMemberDupMatches([]);
      setIsNewMemberOpen(false);
      setNewMemberName('');
      setNewMemberPhone('');
      setNewMemberBranch('');
      setNewMemberAssignedTo('');
      setNewMemberLinked(false);
      setNewMemberGender('Male');
      setNewMemberCategory('Adults');
      setNewMemberCodePrefix('');
      setNewMemberReferredBy('');
      setNewMemberNationalId('');
      setNewMemberIdScanUrl('');
      setNewMemberCorporateId('');
      setEnrollInPackage(false);
      setEnrollPackageName('');
      setEnrollStartDate(format(new Date(), 'yyyy-MM-dd'));
      setEnrollAmount('');
      setEnrollPaymentMethod('Cash');
      setEnrollInstapayRef('');
      setEnrollTenders([{ method: 'Cash', amount: 0 }]);
      setEnrollInstallmentCount(2);
      setEnrollCoachName('');
      setEnrollReceiptSerial('');
      setEnrollNotes('');
      setEnrollPricing(DEFAULT_PRICING_STATE);
    } catch (err: any) {
      console.error('Error creating member with package:', err);
      alert(err?.message || 'Failed to create member profile.');
    } finally {
      isSubmittingMemberActionRef.current = false;
      setIsSubmittingMemberAction(false);
    }
  };

  const handleAddInteraction = async (clientId: string) => {
    const newIA = {
      type: interactionType,
      outcome: interactionOutcome,
      notes: interactionNotes,
      date: new Date().toISOString(),
      nextFollowUp: nextFollowUpDate || undefined,
      author: currentUser?.name || 'Admin'
    };
    
    await addInteraction(clientId, newIA);

    if (activeClientDetails?.clientId === clientId) {
      setActiveClientDetails(prev => prev ? {
        ...prev,
        interactions: [{ ...newIA, id: 'temp-'+Date.now() }, ...prev.interactions]
      } : null);
    }

    setInteractionNotes('');
    setNextFollowUpDate('');
  };

  const handleUpgradePackage = async () => {
    if (isSubmittingMemberActionRef.current) return;
    if (!upgradeDialogClientId || !upgradePkgName) return;
    const client = findMemberById(upgradeDialogClientId);
    if (!client) {
      toast.error('Member record is still loading — please close and reopen this dialog.');
      return;
    }
    const pkg = packages.find(p => p.name === upgradePkgName);
    if (!pkg) return;

    const pkgNameLower = pkg.name.toLowerCase();
    const isKidsPackage = pkgNameLower.includes('kids') || pkgNameLower.includes('junior') || pkgNameLower.includes('welcome session') || pkgNameLower.includes('golden package') || pkgNameLower.includes('fighter team') || pkgNameLower.includes('extra ') || client.memberCategory?.toLowerCase().includes('kids') || client.memberCategory?.toLowerCase().includes('junior');
    if (!isInzanTenant && isKidsPackage && client.branch && !['maxim', 'mivida', 'playa'].includes(normalizeBranchName(client.branch))) {
      alert("Kids and Junior packages/memberships can only be booked at Maxim, Mivida, or Playa branches.");
      return;
    }
    
    const upgradeClientPayments = payments.filter(
      (p) => p.clientId === client.id && !p.deleted_at && (!p.status || p.status === 'paid')
    );
    const upgradeSummary = resolveUpgradePreviousPaymentSummary({
      clientPackages: client.packages,
      clientPackageType: client.packageType,
      clientPayments: upgradeClientPayments,
      systemPackages: packages,
      upgradeDateStr: upgradeStartDate,
    });
    const prevActive = upgradeSummary.currentPkg;
    const upgradeCredit = resolveSelectedUpgradeCredit(
      upgradeSummary,
      upgradeCreditMode,
      upgradeCustomCredit
    );
    const resolvedGross = isInzanTenant
      ? resolveInzanPackagePrice(pkg, client).effectivePrice
      : pkg.price;
    const grossAmount = resolvedGross;

    const resolvedClientRep = resolveClientSalesRep(client, users, currentUser);
    const isRepLocked = isInzanTenant && resolvedClientRep.hasAssignedRep;
    const canReassign = isInzanTenant ? canReassignMemberSalesRep(currentUser) : true;

    const repId = (isRepLocked && !canReassign)
      ? resolvedClientRep.repId
      : (upgradeSalesRep !== 'unassigned' ? upgradeSalesRep : (resolvedClientRep.hasAssignedRep ? resolvedClientRep.repId : (currentUser?.id || '')));
    const repName =
      users.find(u => u.id === repId)?.name ||
      (repId === resolvedClientRep.repId ? resolvedClientRep.repName : '') ||
      '';

    const badUpgradeIpn = upgradeTenders.find((l) => l.method === 'Instapay' && l.instapayRef && !/^\d{12}$/.test(l.instapayRef));
    if (badUpgradeIpn || (upgradePaymentMethod === 'Instapay' && upgradeInstapayRef && !/^\d{12}$/.test(upgradeInstapayRef))) {
      alert('Please enter a valid 12-digit Instapay reference number.');
      return;
    }

    const isUpgradeSgfPkg = isInzanTenant && isSgfAcademyPackageName(pkg.name, pkg.category);
    const upgradeCoachPool = isUpgradeSgfPkg ? sgfInstructors : availableCoaches;
    const selectedUpgradeCoach = upgradeCoachPool.find(
      (c) =>
        c.name.toLowerCase() === (upgradeCoachName || '').toLowerCase() ||
        c.id === upgradeCoachName
    );
    const cleanUpgradeCoachName =
      upgradeCoachName && upgradeCoachName !== 'unassigned' && selectedUpgradeCoach
        ? selectedUpgradeCoach.name
        : undefined;
    if (isUpgradeSgfPkg && !cleanUpgradeCoachName) {
      alert('Please select an SGF Instructor for this SGF package upgrade.');
      return;
    }

    if (isInzanTenant) {
      const idCheck = validateMemberNationalIdAndScan(client, upgradeNationalId, upgradeIdScanUrl, {
        requireScan: false,
        requireNationalId: false,
      });
      if (!idCheck.valid) {
        alert(idCheck.error);
        return;
      }
    }

    const discCheck = validateDiscountJustification(upgradePricing);
    if (!discCheck.valid) {
      alert(discCheck.error);
      return;
    }
    const upgradePreCalc = calculatePricing({
      grossAmount,
      upgradeCredit,
      discountType: upgradePricing.discountType,
      discountValue: upgradePricing.discountValue ? Number(upgradePricing.discountValue) : undefined,
      amountPaid: upgradePricing.amountPaid ? Number(upgradePricing.amountPaid) : undefined,
      discountReasonText: upgradePricing.discountReasonText || upgradePricing.discountExplanation,
    });
    if (upgradeTenders.length >= 2) {
      const splitSum = upgradeTenders.filter((l) => Number(l.amount) > 0).reduce((s, l) => s + Number(l.amount || 0), 0);
      if (Math.abs(splitSum - upgradePreCalc.amountPaid) > 0.5) {
        alert(`Split payment methods total (${splitSum.toLocaleString()} LE) must equal Paid Amount (${upgradePreCalc.amountPaid.toLocaleString()} LE).`);
        return;
      }
    }
    const upgradePartialCheck = validatePartialOrDiscountChoice(upgradePricing, upgradePreCalc);
    if (!upgradePartialCheck.valid) {
      alert(upgradePartialCheck.error);
      return;
    }

    isSubmittingMemberActionRef.current = true;
    setMemberActionLabel(`Upgrading ${client.name} to ${pkg.name}…`);
    setIsSubmittingMemberAction(true);
    try {
      const selectedCorp = corporateCompanies.find(c => c.id === upgradeCorporateId) || null;
      const effectivePkg = buildPackageWithCorporateDeal(pkg, upgradeCorporateId);
      const clientMetaUpdates: any = {};
      if (upgradeNationalId.trim() !== String(client.nationalId || '').trim()) {
        clientMetaUpdates.nationalId = upgradeNationalId.trim();
      }
      if (upgradeIdScanUrl && upgradeIdScanUrl !== client.nationalIdPhotoUrl) {
        clientMetaUpdates.nationalIdPhotoUrl = upgradeIdScanUrl;
      }
      if (selectedCorp) {
        clientMetaUpdates.corporateCompanyId = selectedCorp.id;
        clientMetaUpdates.corporateCompanyName = selectedCorp.code || selectedCorp.name;
      }
      if (Object.keys(clientMetaUpdates).length > 0) {
        await updateClient(client.id, clientMetaUpdates);
      }

      const upgradePricingResult = calculatePricing({
        grossAmount,
        upgradeCredit,
        discountType: upgradePricing.discountType,
        discountValue: upgradePricing.discountValue ? Number(upgradePricing.discountValue) : undefined,
        amountPaid: upgradePricing.amountPaid ? Number(upgradePricing.amountPaid) : undefined,
        discountReasonText: upgradePricing.discountReasonText || upgradePricing.discountExplanation,
      });
      if (!upgradePricingResult.valid) {
        throw new Error(upgradePricingResult.error || 'Invalid pricing');
      }

      const effectiveUpgradeLegs: PaymentTenderLeg[] =
        upgradeTenders.length >= 2
          ? upgradeTenders.filter((l) => Number(l.amount) > 0)
          : [
              {
                method: (upgradeTenders[0]?.method || upgradePaymentMethod || 'Cash') as any,
                amount: upgradePricingResult.amountPaid,
                instapayRef: upgradeTenders[0]?.instapayRef || upgradeInstapayRef || undefined,
              },
            ];
      const upgradeTenderPayload = buildPaymentTenderPayload(
        effectiveUpgradeLegs,
        (effectiveUpgradeLegs[0]?.method || upgradePaymentMethod || 'Cash') as any,
        upgradePricingResult.amountPaid,
        upgradeInstapayRef
      );
      const upgradeGeneratedInstallments =
        upgradePricingResult.remainingBalance > 0.5
          ? splitInstallmentsEvenly(
              upgradePricingResult.remainingBalance,
              upgradeInstallmentCount,
              upgradeFirstDueDate,
              30
            ).map((inst) => ({
              id: `inst_${inst.index}_${Date.now()}`,
              amount: inst.amount,
              dueDate: inst.dueDate,
              status: 'pending' as const,
            }))
          : undefined;

      await processPaymentTransaction({
        clientId: client.id,
        clientName: client.name,
        clientBranch: client.branch,
        clientStatus: client.status,
        clientPackages: client.packages,
        amount: upgradePricingResult.netAmount,
        originalAmount: grossAmount,
        amount_paid: upgradePricingResult.amountPaid,
        method: upgradeTenderPayload.method,
        secondaryMethod: upgradeTenderPayload.secondaryMethod,
        primaryTenderAmount: upgradeTenderPayload.primaryTenderAmount,
        secondaryTenderAmount: upgradeTenderPayload.secondaryTenderAmount,
        paymentTenders: upgradeTenderPayload.paymentTenders,
        instapayRef: upgradeTenderPayload.instapayRef,
        installments: upgradeGeneratedInstallments,
        notes: `${upgradeNotes || ''}${upgradeTenderPayload.splitNoteSuffix || ''}`.trim() || undefined,
        packageType: pkg.name,
        packageCategory: resolvePaymentCategory(pkg.name),
        coachId: selectedUpgradeCoach?.id,
        coachName: cleanUpgradeCoachName,
        ...(isUpgradeSgfPkg && cleanUpgradeCoachName
          ? { instructorName: cleanUpgradeCoachName, academyScope: 'sgf' as const }
          : {}),
        sales_rep_id: repId,
        salesName: repName,
        recordedBy: currentUser?.id || '',
        recordedByName: currentUser?.name || '',
        paymentDate: safeIsoDate(upgradeStartDate, true),
        startDate: safeIsoDate(upgradeStartDate, true),
        systemPackage: effectivePkg,
        previousPackageName: upgradeSummary.currentPackageName || prevActive?.packageName || client.packageType,
        isUpgradePayment: true,
        upgradeCredit,
        discountType: upgradePricing.discountType === 'none' ? undefined : upgradePricing.discountType,
        discountValue: upgradePricing.discountType === 'none' ? undefined : Number(upgradePricing.discountValue),
        discountedAmount: upgradePricingResult.netAmount,
        discountReason: upgradePricing.discountReason !== 'Standard' ? upgradePricing.discountReason : undefined,
        discountReasonText: upgradePricing.discountType !== 'none' ? (upgradePricing.discountReasonText || upgradePricing.discountExplanation) : undefined,
        discountExplanation: upgradePricing.discountType !== 'none' ? (upgradePricing.discountExplanation || upgradePricing.discountReasonText) : undefined,
        corporateCompanyId: selectedCorp?.id || undefined,
        corporateCompanyName: selectedCorp ? (selectedCorp.code || selectedCorp.name) : undefined,
        operationId: upgradeOperationId,
      });

      if (isInzanTenant) {
        await addDoc(collection(db, 'upgrades'), {
          clientId: client.id,
          clientName: client.name,
          memberId: client.memberId || '',
          fromPackage: upgradeSummary.currentPackageName || prevActive?.packageName || client.packageType || 'Previous Package',
          toPackage: pkg.name,
          oldPrice: upgradeCredit,
          previousAmountPaid: upgradeSummary.actualAmountPaid,
          upgradeCreditMode,
          newPrice: grossAmount,
          priceDifference: upgradePricingResult.netAmount,
          amountPaid: upgradePricingResult.amountPaid,
          method: upgradeTenderPayload.method,
          secondaryMethod: upgradeTenderPayload.secondaryMethod,
          paymentTenders: upgradeTenderPayload.paymentTenders,
          cashAmount: upgradeTenderPayload.cashAmount,
          cardAmount: upgradeTenderPayload.cardAmount,
          instapayAmount: upgradeTenderPayload.instapayAmount,
          branch: client.branch || '',
          salesName: repName || currentUser?.name || 'Staff',
          createdBy: currentUser?.name || 'Staff',
          date: new Date().toISOString(),
        });
      }
      await refreshFallbackClientIfNeeded(client.id);
      notifyPaymentWithWhatsAppReceipt({
        title: `Upgraded ${client.name} to ${pkg.name}`,
        description: `Collected: ${upgradePricingResult.amountPaid.toLocaleString()} LE`,
        clubName: branding?.companyName || (isInzanTenant ? 'Inzan Athletics' : 'Strike Boxing Club'),
        client,
        payment: {
          id: upgradeOperationId,
          clientId: client.id,
          client_name: client.name,
          amount: upgradePricingResult.netAmount,
          amount_paid: upgradePricingResult.amountPaid,
          discountedAmount: upgradePricingResult.netAmount,
          method: upgradeTenderPayload.method,
          paymentTenders: upgradeTenderPayload.paymentTenders,
          packageType: pkg.name,
          date: safeIsoDate(upgradeStartDate, true),
          created_at: new Date().toISOString(),
        },
      });
    } catch (error) {
      console.error("Error during upgrade transaction:", error);
      alert(error instanceof Error ? error.message : "Failed to process upgrade. Please try again.");
    } finally {
      setUpgradeDialogClientId(null);
      setUpgradeCreditMode('full_paid');
      setUpgradeCustomCredit('');
      setUpgradePkgName('');
      setUpgradeStartDate(format(new Date(), 'yyyy-MM-dd'));
      setUpgradePaymentMethod('Cash');
      setUpgradeInstapayRef('');
      setUpgradeTenders([{ method: 'Cash', amount: 0 }]);
      setUpgradeInstallmentCount(2);
      setUpgradeNotes('');
      setUpgradeSalesRep('unassigned');
      setUpgradePricing(DEFAULT_PRICING_STATE);
      isSubmittingMemberActionRef.current = false;
      setIsSubmittingMemberAction(false);
    }
  };

  const handleRenewPackage = async () => {
    if (isSubmittingMemberActionRef.current) return;
    if (!renewDialogClientId || !renewPkgName) return;
    const client = findMemberById(renewDialogClientId);
    if (!client) {
      toast.error('Member record is still loading — please close and reopen this dialog.');
      return;
    }
    const pkg = findMatchingPackage(renewPkgName);
    if (!pkg) {
      toast.error('Please select a package to renew.');
      return;
    }

    const pkgNameLower = pkg.name.toLowerCase();
    const isKidsPackage = pkgNameLower.includes('kids') || pkgNameLower.includes('junior') || pkgNameLower.includes('welcome session') || pkgNameLower.includes('golden package') || pkgNameLower.includes('fighter team') || pkgNameLower.includes('extra ') || client.memberCategory?.toLowerCase().includes('kids') || client.memberCategory?.toLowerCase().includes('junior');
    if (!isInzanTenant && isKidsPackage && client.branch && !['maxim', 'mivida', 'playa'].includes(normalizeBranchName(client.branch))) {
      alert("Kids and Junior packages/memberships can only be booked at Maxim, Mivida, or Playa branches.");
      return;
    }
    
    const resolvedGross = isInzanTenant
      ? resolveInzanPackagePrice(pkg, client).effectivePrice
      : pkg.price;
    const grossAmount = resolvedGross;

    const resolvedClientRep = resolveClientSalesRep(client, users, currentUser);
    const isRepLocked = isInzanTenant && resolvedClientRep.hasAssignedRep;
    const canReassign = isInzanTenant ? canReassignMemberSalesRep(currentUser) : true;

    const repId = (isRepLocked && !canReassign)
      ? resolvedClientRep.repId
      : (renewSalesRep !== 'unassigned' ? renewSalesRep : (resolvedClientRep.hasAssignedRep ? resolvedClientRep.repId : (currentUser?.id || '')));
    const repName =
      users.find(u => u.id === repId)?.name ||
      (repId === resolvedClientRep.repId ? resolvedClientRep.repName : '') ||
      '';

    if (renewTenders.length >= 2) {
      for (const leg of renewTenders) {
        if (leg.method === 'Instapay' && leg.instapayRef && !/^\d{12}$/.test(leg.instapayRef)) {
          alert('Please enter a valid 12-digit Instapay reference number.');
          return;
        }
      }
    } else if (renewPaymentMethod === 'Instapay' && renewInstapayRef && !/^\d{12}$/.test(renewInstapayRef)) {
      alert('Please enter a valid 12-digit Instapay reference number.');
      return;
    }

    const isRenewSgfPkg = isInzanTenant && isSgfAcademyPackageName(pkg.name, pkg.category);
    const renewCoachPool = isRenewSgfPkg ? sgfInstructors : availableCoaches;
    const selectedRenewCoach = renewCoachPool.find(
      (c) =>
        c.name.toLowerCase() === (renewCoachName || '').toLowerCase() ||
        c.id === renewCoachName
    );
    const cleanRenewCoachName =
      renewCoachName && renewCoachName !== 'unassigned' && selectedRenewCoach
        ? selectedRenewCoach.name
        : undefined;
    if (isRenewSgfPkg && !cleanRenewCoachName) {
      alert('Please select an SGF Instructor for this SGF renewal.');
      return;
    }

    if (isInzanTenant) {
      const idCheck = validateMemberNationalIdAndScan(client, renewNationalId, renewIdScanUrl, {
        requireScan: false,
        requireNationalId: false,
      });
      if (!idCheck.valid) {
        alert(idCheck.error);
        return;
      }
    }

    const discCheck = validateDiscountJustification(renewPricing);
    if (!discCheck.valid) {
      alert(discCheck.error);
      return;
    }
    const renewPreCalc = calculatePricing({
      grossAmount,
      discountType: renewPricing.discountType,
      discountValue: renewPricing.discountValue ? Number(renewPricing.discountValue) : undefined,
      amountPaid: renewPricing.amountPaid ? Number(renewPricing.amountPaid) : undefined,
      discountReasonText: renewPricing.discountReasonText || renewPricing.discountExplanation,
    });
    const renewPartialCheck = validatePartialOrDiscountChoice(renewPricing, renewPreCalc);
    if (!renewPartialCheck.valid) {
      alert(renewPartialCheck.error);
      return;
    }

    isSubmittingMemberActionRef.current = true;
    setMemberActionLabel(`Renewing ${client.name} with ${pkg.name}…`);
    setIsSubmittingMemberAction(true);
    try {
      const selectedCorp = corporateCompanies.find(c => c.id === renewCorporateId) || null;
      const effectivePkg = buildPackageWithCorporateDeal(pkg, renewCorporateId);
      const clientMetaUpdates: any = {};
      if (renewNationalId.trim() !== String(client.nationalId || '').trim()) {
        clientMetaUpdates.nationalId = renewNationalId.trim();
      }
      if (renewIdScanUrl && renewIdScanUrl !== client.nationalIdPhotoUrl) {
        clientMetaUpdates.nationalIdPhotoUrl = renewIdScanUrl;
      }
      if (selectedCorp) {
        clientMetaUpdates.corporateCompanyId = selectedCorp.id;
        clientMetaUpdates.corporateCompanyName = selectedCorp.code || selectedCorp.name;
      }
      if (Object.keys(clientMetaUpdates).length > 0) {
        await updateClient(client.id, clientMetaUpdates);
      }

      const renewPricingResult = calculatePricing({
        grossAmount,
        discountType: renewPricing.discountType,
        discountValue: renewPricing.discountValue ? Number(renewPricing.discountValue) : undefined,
        amountPaid: renewPricing.amountPaid ? Number(renewPricing.amountPaid) : undefined,
        discountReasonText: renewPricing.discountReasonText || renewPricing.discountExplanation,
      });
      if (!renewPricingResult.valid) {
        throw new Error(renewPricingResult.error || 'Invalid pricing');
      }

      const effectiveRenewLegs: PaymentTenderLeg[] =
        renewTenders.length >= 2
          ? renewTenders.filter((l) => Number(l.amount) > 0)
          : [
              {
                method: (renewTenders[0]?.method || renewPaymentMethod || 'Cash') as any,
                amount: renewPricingResult.amountPaid,
                instapayRef: renewTenders[0]?.instapayRef || renewInstapayRef || undefined,
              },
            ];

      if (renewTenders.length >= 2) {
        const splitSum = effectiveRenewLegs.reduce((s, l) => s + Number(l.amount || 0), 0);
        if (Math.abs(splitSum - renewPricingResult.amountPaid) > 0.5) {
          throw new Error(
            `Split payment methods total (${splitSum.toLocaleString()} LE) must equal Paid Amount (${renewPricingResult.amountPaid.toLocaleString()} LE).`
          );
        }
      }

      const renewTenderPayload = buildPaymentTenderPayload(
        effectiveRenewLegs,
        (effectiveRenewLegs[0]?.method || renewPaymentMethod || 'Cash') as any,
        renewPricingResult.amountPaid,
        renewInstapayRef
      );

      const renewGeneratedInstallments =
        renewPricingResult.remainingBalance > 0.5
          ? splitInstallmentsEvenly(
              renewPricingResult.remainingBalance,
              renewInstallmentCount,
              renewFirstDueDate,
              30
            ).map((inst) => ({
              id: `inst_${inst.index}_${Date.now()}`,
              amount: inst.amount,
              dueDate: inst.dueDate,
              status: 'pending' as const,
            }))
          : undefined;

      await processPaymentTransaction({
        clientId: client.id,
        clientName: client.name,
        clientBranch: client.branch,
        clientStatus: client.status,
        clientPackages: client.packages,
        amount: renewPricingResult.netAmount,
        originalAmount: grossAmount,
        amount_paid: renewPricingResult.amountPaid,
        method: renewTenderPayload.method,
        secondaryMethod: renewTenderPayload.secondaryMethod,
        primaryTenderAmount: renewTenderPayload.primaryTenderAmount,
        secondaryTenderAmount: renewTenderPayload.secondaryTenderAmount,
        paymentTenders: renewTenderPayload.paymentTenders,
        instapayRef: renewTenderPayload.instapayRef,
        installments: renewGeneratedInstallments,
        packageType: pkg.name,
        packageCategory: resolvePaymentCategory(pkg.name),
        coachId: selectedRenewCoach?.id,
        coachName: cleanRenewCoachName,
        ...(isRenewSgfPkg && cleanRenewCoachName
          ? { instructorName: cleanRenewCoachName, academyScope: 'sgf' as const }
          : {}),
        notes: `${renewNotes || ''}${renewTenderPayload.splitNoteSuffix || ''}`.trim() || undefined,
        sales_rep_id: repId,
        salesName: repName,
        recordedBy: currentUser?.id || '',
        recordedByName: currentUser?.name || '',
        paymentDate: safeIsoDate(renewStartDate, true),
        startDate: safeIsoDate(renewStartDate, true),
        systemPackage: effectivePkg,
        previousPackageName: pkg.name,
        isRenewal: true,
        isUpgradePayment: false,
        discountType: renewPricing.discountType === 'none' ? undefined : renewPricing.discountType,
        discountValue: renewPricing.discountType === 'none' ? undefined : Number(renewPricing.discountValue),
        discountedAmount: renewPricingResult.netAmount,
        discountReason: renewPricing.discountReason !== 'Standard' ? renewPricing.discountReason : undefined,
        discountReasonText: renewPricing.discountType !== 'none' ? (renewPricing.discountReasonText || renewPricing.discountExplanation) : undefined,
        discountExplanation: renewPricing.discountType !== 'none' ? (renewPricing.discountExplanation || renewPricing.discountReasonText) : undefined,
        corporateCompanyId: selectedCorp?.id || undefined,
        corporateCompanyName: selectedCorp ? (selectedCorp.code || selectedCorp.name) : undefined,
        operationId: renewOperationId,
      });
      await refreshFallbackClientIfNeeded(client.id);
      notifyPaymentWithWhatsAppReceipt({
        title: `Renewed ${pkg.name} for ${client.name}`,
        description: `${renewPricingResult.amountPaid.toLocaleString()} LE collected`,
        clubName: branding?.companyName || (isInzanTenant ? 'Inzan Athletics' : 'Strike Boxing Club'),
        client,
        payment: {
          id: renewOperationId,
          clientId: client.id,
          client_name: client.name,
          amount: renewPricingResult.netAmount,
          amount_paid: renewPricingResult.amountPaid,
          discountedAmount: renewPricingResult.netAmount,
          method: renewTenderPayload.method,
          paymentTenders: renewTenderPayload.paymentTenders,
          packageType: pkg.name,
          date: safeIsoDate(renewStartDate, true),
          created_at: new Date().toISOString(),
        },
      });
    } catch (error) {
      console.error("Error during renewal transaction:", error);
      alert(error instanceof Error ? error.message : "Failed to process renewal. Please try again.");
    } finally {
      setRenewDialogClientId(null);
      setRenewPkgName('');
      setRenewStartDate(format(new Date(), 'yyyy-MM-dd'));
      setRenewPaymentMethod('Cash');
      setRenewInstapayRef('');
      setRenewTenders([{ method: 'Cash', amount: 0 }]);
      setRenewInstallmentCount(2);
      setRenewNotes('');
      setRenewSalesRep('unassigned');
      setRenewCoachName('');
      setRenewPricing(DEFAULT_PRICING_STATE);
      isSubmittingMemberActionRef.current = false;
      setIsSubmittingMemberAction(false);
    }
  };

  const handleAddPackageToMember = async () => {
    if (isSubmittingMemberActionRef.current) return;
    if (!addPackageDialogClientId || !addPackageName) return;
    const client = findMemberById(addPackageDialogClientId);
    if (!client) {
      toast.error('Member record is still loading — please close and reopen this dialog.');
      return;
    }
    const pkg = packages.find(p => p.name === addPackageName);
    if (!pkg) return;

    const pkgNameLower = pkg.name.toLowerCase();
    const isKidsPackage = pkgNameLower.includes('kids') || pkgNameLower.includes('junior') || pkgNameLower.includes('welcome session') || pkgNameLower.includes('golden package') || pkgNameLower.includes('fighter team') || pkgNameLower.includes('extra ') || client.memberCategory?.toLowerCase().includes('kids') || client.memberCategory?.toLowerCase().includes('junior');
    if (!isInzanTenant && isKidsPackage && client.branch && !['maxim', 'mivida', 'playa'].includes(normalizeBranchName(client.branch))) {
      alert("Kids and Junior packages/memberships can only be booked at Maxim, Mivida, or Playa branches.");
      return;
    }

    const allowSecondaryPackages = features?.secondaryPackages !== undefined ? features.secondaryPackages : isInzanTenant;
    if (allowSecondaryPackages) {
      const eligibility = validateMembershipEligibility(client, pkg);
      if (!eligibility.allowed) {
        alert(`Primary Membership Required:\n${eligibility.reason}`);
        return;
      }
    }

    const resolvedClientRep = resolveClientSalesRep(client, users, currentUser);
    const isRepLocked = (features?.repLocking !== undefined ? features.repLocking : isInzanTenant) && resolvedClientRep.hasAssignedRep;
    const canReassign = (features?.repLocking !== undefined ? features.repLocking : isInzanTenant) ? canReassignMemberSalesRep(currentUser) : true;

    const repId = (isRepLocked && !canReassign)
      ? resolvedClientRep.repId
      : (addPackageSalesRep !== 'unassigned' ? addPackageSalesRep : (resolvedClientRep.hasAssignedRep ? resolvedClientRep.repId : (currentUser?.id || '')));
    const repName =
      users.find(u => u.id === repId)?.name ||
      (repId === resolvedClientRep.repId ? resolvedClientRep.repName : '') ||
      '';
    const grossAmount = addPackageAmount ? parseFloat(addPackageAmount) : pkg.price;

    const isStackableSessionPkg =
      Number(pkg.sessions || 0) > 0 ||
      pkg.hierarchy === 'Secondary' ||
      pkg.type === 'Private' ||
      isAcademyOrExemptPackage(pkg);

    // Check if client already has an active package of this type -> treat as renewal ONLY for non-stackable primary memberships
    const isAlreadyActive =
      !isStackableSessionPkg &&
      (client.packages || []).some(p => p.status === 'Active' && p.packageName === pkg.name);
    const isAddSgfPkg = isInzanTenant && isSgfAcademyPackageName(pkg.name, pkg.category);
    const addCoachPool = isAddSgfPkg ? sgfInstructors : availableCoaches;
    const selectedAddCoach = addCoachPool.find(
      c => c.name.toLowerCase() === (addPackageCoachName || '').toLowerCase() || c.id === addPackageCoachName
    );
    const cleanAddCoachName =
      addPackageCoachName && addPackageCoachName !== 'unassigned' && selectedAddCoach
        ? selectedAddCoach.name
        : undefined;
    if (isAddSgfPkg && !cleanAddCoachName) {
      alert('Please select an SGF Instructor for this SGF package.');
      return;
    }

    if (isInzanTenant) {
      const idCheck = validateMemberNationalIdAndScan(client, addPackageNationalId, addPackageIdScanUrl, {
        requireScan: false,
        requireNationalId: false,
      });
      if (!idCheck.valid) {
        alert(idCheck.error);
        return;
      }
    }

    if (addPackageRecordPayment) {
      const discCheck = validateDiscountJustification(addPackagePricing);
      if (!discCheck.valid) {
        alert(discCheck.error);
        return;
      }
      const addPreCalc = calculatePricing({
        grossAmount,
        discountType: addPackagePricing.discountType,
        discountValue: addPackagePricing.discountValue ? Number(addPackagePricing.discountValue) : undefined,
        amountPaid: addPackagePricing.amountPaid ? Number(addPackagePricing.amountPaid) : undefined,
        discountReasonText: addPackagePricing.discountReasonText || addPackagePricing.discountExplanation,
      });
      const addPartialCheck = validatePartialOrDiscountChoice(addPackagePricing, addPreCalc);
      if (!addPartialCheck.valid) {
        alert(addPartialCheck.error);
        return;
      }
    }

    isSubmittingMemberActionRef.current = true;
    setMemberActionLabel(`Adding ${pkg.name} to ${client.name}…`);
    setIsSubmittingMemberAction(true);
    try {
      const selectedCorp = corporateCompanies.find(c => c.id === addPackageCorporateId) || null;
      const effectivePkg = buildPackageWithCorporateDeal(pkg, addPackageCorporateId);
      const clientMetaUpdates: any = {};
      if (addPackageNationalId.trim() !== String(client.nationalId || '').trim()) {
        clientMetaUpdates.nationalId = addPackageNationalId.trim();
      }
      if (addPackageIdScanUrl && addPackageIdScanUrl !== client.nationalIdPhotoUrl) {
        clientMetaUpdates.nationalIdPhotoUrl = addPackageIdScanUrl;
      }
      if (selectedCorp) {
        clientMetaUpdates.corporateCompanyId = selectedCorp.id;
        clientMetaUpdates.corporateCompanyName = selectedCorp.code || selectedCorp.name;
      }
      if (Object.keys(clientMetaUpdates).length > 0) {
        await updateClient(client.id, clientMetaUpdates);
      }

      if (addPackageRecordPayment) {
        const addPackagePricingResult = calculatePricing({
          grossAmount,
          discountType: addPackagePricing.discountType,
          discountValue: addPackagePricing.discountValue ? Number(addPackagePricing.discountValue) : undefined,
          amountPaid: addPackagePricing.amountPaid ? Number(addPackagePricing.amountPaid) : undefined,
          discountReasonText: addPackagePricing.discountReasonText || addPackagePricing.discountExplanation,
        });
        if (!addPackagePricingResult.valid) {
          throw new Error(addPackagePricingResult.error || 'Invalid pricing');
        }

        const effectiveAddLegs: PaymentTenderLeg[] =
          addPackageTenders.length >= 2
            ? addPackageTenders.filter((l) => Number(l.amount) > 0)
            : [
                {
                  method: (addPackageTenders[0]?.method || addPackageMethod || 'Cash') as any,
                  amount: addPackagePricingResult.amountPaid,
                  instapayRef: addPackageTenders[0]?.instapayRef || addPackageInstapayRef || undefined,
                },
              ];

        if (addPackageTenders.length >= 2) {
          const splitSum = effectiveAddLegs.reduce((s, l) => s + Number(l.amount || 0), 0);
          if (Math.abs(splitSum - addPackagePricingResult.amountPaid) > 0.5) {
            throw new Error(
              `Split payment methods total (${splitSum.toLocaleString()} LE) must equal Amount Paid (${addPackagePricingResult.amountPaid.toLocaleString()} LE).`
            );
          }
        }

        const tenderPayload = buildPaymentTenderPayload(
          effectiveAddLegs,
          (effectiveAddLegs[0]?.method || addPackageMethod || 'Cash') as any,
          addPackagePricingResult.amountPaid,
          addPackageInstapayRef
        );

        const generatedInstallments =
          addPackagePricingResult.remainingBalance > 0.5
            ? splitInstallmentsEvenly(
                addPackagePricingResult.remainingBalance,
                addPackageInstallmentCount,
                addPackageFirstDueDate,
                30
              ).map((inst) => ({
                id: `inst_${inst.index}_${Date.now()}`,
                amount: inst.amount,
                dueDate: inst.dueDate,
                status: 'pending' as const,
              }))
            : undefined;

        await processPaymentTransaction({
          clientId: client.id,
          clientName: client.name,
          clientBranch: client.branch,
          clientStatus: client.status,
          clientPackages: client.packages,
          amount: addPackagePricingResult.netAmount,
          originalAmount: grossAmount,
          amount_paid: addPackagePricingResult.amountPaid,
          method: tenderPayload.method,
          secondaryMethod: tenderPayload.secondaryMethod,
          primaryTenderAmount: tenderPayload.primaryTenderAmount,
          secondaryTenderAmount: tenderPayload.secondaryTenderAmount,
          paymentTenders: tenderPayload.paymentTenders,
          instapayRef: tenderPayload.instapayRef,
          installments: generatedInstallments,
          packageType: pkg.name,
          packageCategory: resolvePaymentCategory(pkg.name),
          coachId: selectedAddCoach?.id,
          coachName: cleanAddCoachName,
          ...(isAddSgfPkg && cleanAddCoachName
            ? { instructorName: cleanAddCoachName, academyScope: 'sgf' as const }
            : {}),
          notes: `${addPackageNotes || ''}${tenderPayload.splitNoteSuffix || ''}`.trim() || undefined,
          sales_rep_id: repId,
          salesName: repName,
          recordedBy: currentUser?.id || '',
          recordedByName: currentUser?.name || '',
          paymentDate: safeIsoDate(addPackageStartDate, true),
          startDate: safeIsoDate(addPackageStartDate, true),
          systemPackage: effectivePkg,
          previousPackageName: isAlreadyActive ? pkg.name : undefined,
          isRenewal: isAlreadyActive,
          isUpgradePayment: false,
          discountType: addPackagePricing.discountType === 'none' ? undefined : addPackagePricing.discountType,
          discountValue: addPackagePricing.discountType === 'none' ? undefined : Number(addPackagePricing.discountValue),
          discountedAmount: addPackagePricingResult.netAmount,
          discountReason: addPackagePricing.discountReason !== 'Standard' ? addPackagePricing.discountReason : undefined,
          discountReasonText: addPackagePricing.discountType !== 'none' ? (addPackagePricing.discountReasonText || addPackagePricing.discountExplanation) : undefined,
          discountExplanation: addPackagePricing.discountType !== 'none' ? (addPackagePricing.discountExplanation || addPackagePricing.discountReasonText) : undefined,
          corporateCompanyId: selectedCorp?.id || undefined,
          corporateCompanyName: selectedCorp ? (selectedCorp.code || selectedCorp.name) : undefined,
          operationId: addPackageOperationId,
        });

        notifyPaymentWithWhatsAppReceipt({
          title: `Added ${pkg.name} for ${client.name}`,
          description: `${addPackagePricingResult.amountPaid.toLocaleString()} LE collected`,
          clubName: branding?.companyName || (isInzanTenant ? 'Inzan Athletics' : 'Strike Boxing Club'),
          client,
          payment: {
            id: addPackageOperationId,
            clientId: client.id,
            client_name: client.name,
            amount: addPackagePricingResult.netAmount,
            amount_paid: addPackagePricingResult.amountPaid,
            discountedAmount: addPackagePricingResult.netAmount,
            method: tenderPayload.method,
            paymentTenders: tenderPayload.paymentTenders,
            packageType: pkg.name,
            date: safeIsoDate(addPackageStartDate, true),
            created_at: new Date().toISOString(),
          },
        });
      } else {
        // Complimentary / non-payment package addition
        const startDateObj = toValidDate(addPackageStartDate) || new Date();
        const endDateObj = safeAddDays(startDateObj, pkg.expiryDays);
        const nowIso = new Date().toISOString();
        const isSecondaryPkg = allowSecondaryPackages && (pkg.hierarchy === 'Secondary' || pkg.type === 'Private' || String(pkg.category || '').toLowerCase().includes('pt'));
        const resolvedCoachInfo = cleanAddCoachName
          ? await resolveCoachAssignmentInfo(cleanAddCoachName, selectedAddCoach?.id)
          : null;
        const effectiveCoachId = resolvedCoachInfo?.effectiveCoachId || selectedAddCoach?.id || cleanAddCoachName;
        const effectiveCoachName = resolvedCoachInfo?.coachName || cleanAddCoachName;
        const newPkg: ClientPackage = {
          id: Math.random().toString(36).substr(2, 9),
          packageName: pkg.name,
          startDate: startDateObj.toISOString(),
          endDate: endDateObj.toISOString(),
          sessionsTotal: pkg.sessions,
          sessionsRemaining: pkg.sessions,
          status: 'Active',
          salesRepId: repId || undefined,
          salesRepName: repName || undefined,
          trainerName: effectiveCoachName || undefined,
          coachName: effectiveCoachName || undefined,
          coachId: effectiveCoachId || undefined,
          createdAt: nowIso,
          createdBy: currentUser?.name || currentUser?.email || 'Staff',
          createdByName: currentUser?.name || currentUser?.email || 'Staff',
          hierarchy: isSecondaryPkg ? 'Secondary' : 'Primary',
        } as any;
        await updateClient(client.id, {
          ...(isSecondaryPkg ? { secondaryPackageType: pkg.name } : { packageType: pkg.name, membershipExpiry: endDateObj.toISOString() }),
          ...(effectiveCoachName ? {
            assignedCoachId: effectiveCoachId,
            assignedCoachName: effectiveCoachName,
            trainerName: effectiveCoachName,
            coach: effectiveCoachName,
            staffAssignments: {
              ...(client.staffAssignments || {}),
              coach: {
                staffId: effectiveCoachId || effectiveCoachName,
                staffName: effectiveCoachName,
              },
            },
          } : {}),
          packages: [...(client.packages || []), newPkg]
        } as any);
        if (effectiveCoachName) {
          await notifyCoachClientAssigned({
            coachId: effectiveCoachId,
            coachUserId: resolvedCoachInfo?.coachUserId || selectedAddCoach?.userId,
            coachDocId: resolvedCoachInfo?.coachDocId || selectedAddCoach?.coachDocId,
            coachCustomId: resolvedCoachInfo?.coachCustomId || selectedAddCoach?.coachId,
            coachName: effectiveCoachName,
            clientId: client.id,
            clientName: client.name,
            memberId: client.memberId,
            packageName: pkg.name,
            sessionsTotal: pkg.sessions,
            branch: client.branch,
            assignedBy: currentUser?.name || 'Staff',
          });
        }
        await addAuditLog('CREATE', 'PACKAGE_RECORD', client.id, `Added ${isSecondaryPkg ? 'Secondary' : 'Primary'} package "${pkg.name}"${effectiveCoachName ? ` (Coach: ${effectiveCoachName})` : ''} by ${currentUser?.name || 'Staff'}`, currentUser?.name);
        await addComment(client.id, `Package "${pkg.name}" added (complimentary/unpaid)${effectiveCoachName ? ` • Assigned Coach: ${effectiveCoachName}` : ''} by ${currentUser?.name || 'Staff'}.`, currentUser?.name);
      }
      if (cleanAddCoachName) {
        toast.success(`Assigned Coach ${cleanAddCoachName} notified and ${client.name} added to their clients.`);
      } else {
        toast.success(`Added "${pkg.name}" for ${client.name}.`);
      }
      await refreshFallbackClientIfNeeded(client.id);
    } catch (error: any) {
      console.error("Error adding package:", error);
      alert(error?.message || "Failed to add package.");
    } finally {
      setAddPackageDialogClientId(null);
      setAddPackageName('');
      setAddPackageStartDate(format(new Date(), 'yyyy-MM-dd'));
      setAddPackageAmount('');
      setAddPackageMethod('Cash');
      setAddPackageInstapayRef('');
      setAddPackageSalesRep('unassigned');
      setAddPackageCoachName('');
      setAddPackageNotes('');
      setAddPackageRecordPayment(true);
      setAddPackagePricing(DEFAULT_PRICING_STATE);
      isSubmittingMemberActionRef.current = false;
      setIsSubmittingMemberAction(false);
    }
  };

  const handleRedeemPoints = async (pointsCost: number, actionType: 'juice' | 'group_session' | 'private_session') => {
    if (!activeClient) return;
    const currentPoints = activeClient.points || 0;
    if (currentPoints < pointsCost) {
      alert("Insufficient points balance.");
      return;
    }

    const newPoints = currentPoints - pointsCost;

    try {
      if (actionType === 'juice') {
        // Add completed order to juiceBarOrders
        await addDoc(collection(db, 'juiceBarOrders'), {
          clientId: activeClient.id,
          clientName: activeClient.name,
          items: [{ name: 'Points Reward Drink', quantity: 1, price: 0 }],
          totalAmount: 0,
          pickupTime: 'Now',
          status: 'Completed',
          orderedAt: new Date().toISOString()
        });
        await updateClient(activeClient.id, { points: newPoints });
      } else {
        // Add session to package
        const isGroup = actionType === 'group_session';
        const packagesCopy = [...(activeClient.packages || [])];
        const activePkgIdx = packagesCopy.findIndex(p => p.status === 'Active');
        if (activePkgIdx !== -1) {
          const activePkg = packagesCopy[activePkgIdx];
          if (activePkg) {
            const sessionsRemaining = activePkg.sessionsRemaining;
            const newSessionsLeft = typeof sessionsRemaining === 'number' ? sessionsRemaining + 1 : 1;
            packagesCopy[activePkgIdx] = {
              ...activePkg,
              sessionsRemaining: newSessionsLeft
            } as ClientPackage;
            await updateClient(activeClient.id, { 
              points: newPoints, 
              packages: packagesCopy,
              sessionsRemaining: newSessionsLeft
            });
          }
        } else {
          const sessionsRemaining = activeClient.sessionsRemaining;
          await updateClient(activeClient.id, { 
            points: newPoints, 
            sessionsRemaining: typeof sessionsRemaining === 'number' ? sessionsRemaining + 1 : 1
          });
        }
      }

      // Add audit log
      await addDoc(collection(db, 'auditLogs'), {
        action: 'UPDATE',
        entityType: 'client',
        entityId: activeClient.id,
        details: `Redeemed ${pointsCost} points for ${
          actionType === 'juice' ? 'a Juice Bar Drink' : actionType === 'group_session' ? '1 Group Session credit' : '1 Private Session credit'
        }. New balance: ${newPoints} pts.`,
        timestamp: new Date().toISOString(),
        userId: currentUser?.id || 'staff',
        userName: currentUser?.name || 'Staff'
      });

      alert("Points redeemed successfully!");
      loadClientDetails(activeClient.id);
    } catch (error) {
      console.error("Points redemption error:", error);
      alert("Failed to redeem points. Please try again.");
    }
  };

  const handleFreezePackage = async (overridePkgIdOrName?: string, overrideDays?: number) => {
    if (!activeClient) return;
    const rawC = activeClient as any;
    const todayIso = new Date().toISOString().slice(0, 10);

    const basePackages: ClientPackage[] =
      activeClient.packages && activeClient.packages.length > 0
        ? activeClient.packages.map((p, idx) => ({
            ...p,
            id: p.id || `pkg-${idx}`,
          }))
        : activeClient.packageType
          ? [
              {
                id: 'primary-0',
                packageName: activeClient.packageType,
                status: (activeClient.status === 'Hold' ? 'Hold' : 'Active') as any,
                startDate: activeClient.startDate || rawC.joinDate || todayIso,
                endDate: activeClient.membershipExpiry || '',
                sessionsRemaining: typeof activeClient.sessionsRemaining === 'number' ? activeClient.sessionsRemaining : 365,
                sessionsTotal: 365,
                freezeDaysUsed: Number(rawC.freezeDaysUsed || 0),
              } as ClientPackage,
            ]
          : [];

    if (basePackages.length === 0) {
      toast.error('This member has no active package to freeze.');
      return;
    }

    const targetSelector = overridePkgIdOrName || freezePackageId;
    let pkgIdx = targetSelector
      ? basePackages.findIndex(
          (p, idx) =>
            p.id === targetSelector ||
            p.packageName === targetSelector ||
            `pkg-${idx}` === targetSelector
        )
      : -1;
    if (pkgIdx === -1) {
      pkgIdx = basePackages.findIndex((p) => p.status === 'Active');
    }
    if (pkgIdx === -1) pkgIdx = 0;

    const pkg = basePackages[pkgIdx];
    if (!pkg) {
      toast.error('Selected package not found.');
      return;
    }

    const effStart = freezeStartDate || todayIso;
    const effEnd =
      overrideDays && overrideDays > 0
        ? new Date(new Date(effStart).getTime() + overrideDays * 86400000).toISOString().slice(0, 10)
        : freezeEndDate;

    if (!effStart || !effEnd) {
      toast.error('Please select freeze start and end dates (or pick a preset duration).');
      return;
    }

    const requestedFreezeDays = Math.max(
      1,
      Math.round((new Date(effEnd).getTime() - new Date(effStart).getTime()) / 86400000)
    );
    if (new Date(effEnd).getTime() <= new Date(effStart).getTime()) {
      toast.error('Freeze End Date must be after Freeze Start Date.');
      return;
    }

    try {
      const systemPkg = packages.find(
        (p) => (p.name || '').trim().toLowerCase() === (pkg.packageName || '').trim().toLowerCase()
      );
      const pb = (pkg as any).benefits || {};
      const cb = rawC.benefits || {};
      const isSecondary = isSecondaryPackageLike(
        pkg,
        systemPkg?.category,
        (systemPkg as any)?.hierarchyType || (systemPkg as any)?.hierarchy
      );
      const hasExplicitFreezeField =
        pb.freezeAllowanceDays !== undefined ||
        (pkg as any).freezeAllowanceDays !== undefined ||
        systemPkg?.freezeAllowanceDays !== undefined ||
        (systemPkg as any)?.benefits?.freezeAllowanceDays !== undefined;

      let allowanceDays = isSecondary
        ? Number(
            pb.freezeAllowanceDays ??
              (pkg as any).freezeAllowanceDays ??
              systemPkg?.freezeAllowanceDays ??
              (systemPkg as any)?.benefits?.freezeAllowanceDays ??
              0
          )
        : Number(
            pb.freezeAllowanceDays ??
              (pkg as any).freezeAllowanceDays ??
              cb.freezeAllowanceDays ??
              rawC.freezeAllowanceDays ??
              systemPkg?.freezeAllowanceDays ??
              (systemPkg as any)?.benefits?.freezeAllowanceDays ??
              0
          );
      if (!isSecondary && !hasExplicitFreezeField && allowanceDays === 0) {
        const lowerName = String(pkg.packageName || '').toLowerCase();
        if (/\b(12\s*month|year|annual|365)\b/i.test(lowerName) && !/\bhalf\b/i.test(lowerName)) {
          allowanceDays = 30;
        } else if (/\b(6\s*month|half|semester|180)\b/i.test(lowerName)) {
          allowanceDays = 15;
        } else if (/\b(3\s*month|quarter|90)\b/i.test(lowerName)) {
          allowanceDays = 7;
        }
      }

      const prevUsed = isSecondary
        ? Number(pkg.freezeDaysUsed ?? 0)
        : Number(pkg.freezeDaysUsed ?? rawC.freezeDaysUsed ?? cb.freezeDaysUsed ?? 0);
      const remainingFreezeDays = Math.max(0, allowanceDays - prevUsed);
      const normalizedFreezeType: 'Normal' | 'Back' | 'Medical' =
        freezeType === 'Medical' ? 'Medical' : freezeType === 'Back Freeze' ? 'Back' : 'Normal';
      const freezeCheck = validateNormalFreezeRequest(
        remainingFreezeDays,
        requestedFreezeDays,
        normalizedFreezeType
      );
      if (!freezeCheck.allowed) {
        toast.error(freezeCheck.error || 'Insufficient freeze allowance remaining on this package.');
        return;
      }

      const nextFreezeUsed = freezeType === 'Medical' ? prevUsed : prevUsed + requestedFreezeDays;
      const effTotalAllowance = Math.max(allowanceDays, nextFreezeUsed);
      const nextFreezeRem =
        freezeType === 'Medical' ? remainingFreezeDays : Math.max(0, remainingFreezeDays - requestedFreezeDays);

      const extendIsoByDays = (dateStr?: string) => {
        if (!dateStr) return '';
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return dateStr;
        return new Date(d.getTime() + requestedFreezeDays * 86400000).toISOString().slice(0, 10);
      };

      const preservedStartDate = pkg.startDate || activeClient.startDate || todayIso;
      const extendedPkgEndDate = extendIsoByDays(pkg.endDate || activeClient.membershipExpiry) || pkg.endDate || '';
      const extendedClientExpiry = extendIsoByDays(activeClient.membershipExpiry || pkg.endDate) || activeClient.membershipExpiry || '';
      const holdReasonStr = `${freezeType} Freeze (${requestedFreezeDays}d): ${freezeReason || 'Paused by staff'}`;

      const packagesCopy = [...basePackages];
      packagesCopy[pkgIdx] = {
        ...pkg,
        id: pkg.id || `pkg-${pkgIdx}`,
        status: 'Hold',
        isOnHold: true,
        holdReason: holdReasonStr,
        holdDate: new Date().toISOString(),
        freezeStartDate: effStart,
        freezeEndDate: effEnd,
        freezeDaysUsed: nextFreezeUsed,
        startDate: preservedStartDate,
        ...(extendedPkgEndDate ? { endDate: extendedPkgEndDate } : {}),
        benefits: {
          ...pb,
          freezeAllowanceDays: effTotalAllowance,
          freezeDaysUsed: nextFreezeUsed,
        },
      } as any;

      await updateClient(activeClient.id, {
        status: 'Hold',
        isFrozen: true,
        freezeStartDate: effStart,
        freezeEndDate: effEnd,
        freezeReason: holdReasonStr,
        freezeAllowanceDays: effTotalAllowance,
        freezeDaysUsed: nextFreezeUsed,
        freezeDaysRemaining: nextFreezeRem,
        freezeCoins: nextFreezeRem,
        ...(extendedClientExpiry ? { membershipExpiry: extendedClientExpiry } : {}),
        benefits: {
          ...cb,
          freezeAllowanceDays: effTotalAllowance,
          freezeDaysUsed: nextFreezeUsed,
        },
        packages: packagesCopy,
      } as any);

      await addDoc(collection(db, 'auditLogs'), {
        action: 'UPDATE',
        entityType: 'client',
        entityId: activeClient.id,
        details: `Placed package "${pkg.packageName}" on Hold (${freezeType} Freeze, ${requestedFreezeDays} days: ${effStart} → ${effEnd}). Expiry extended to ${extendedPkgEndDate || 'N/A'}. Remaining freeze allowance: ${nextFreezeRem}/${effTotalAllowance}d.`,
        timestamp: new Date().toISOString(),
        userId: currentUser?.id || 'staff',
        userName: currentUser?.name || 'Staff',
      });

      toast.success(`Package "${pkg.packageName}" frozen for ${requestedFreezeDays} days (${effStart} → ${effEnd})! Expiry extended.`);
      setFreezeReason('');
      setFreezeEndDate('');
      setFreezePackageId('');
      loadClientDetails(activeClient.id);
    } catch (error) {
      console.error('Package freeze error:', error);
      toast.error('Failed to freeze package.');
    }
  };

  const handleUnfreezePackage = async (pkgId?: string) => {
    if (!activeClient) return;
    const rawC = activeClient as any;
    const todayIso = new Date().toISOString().slice(0, 10);
    const nowIso = new Date().toISOString();

    const basePackages: ClientPackage[] =
      activeClient.packages && activeClient.packages.length > 0
        ? activeClient.packages.map((p, idx) => ({
            ...p,
            id: p.id || `pkg-${idx}`,
          }))
        : activeClient.packageType
          ? [
              {
                id: 'primary-0',
                packageName: activeClient.packageType,
                status: 'Hold',
                isOnHold: true,
                startDate: activeClient.startDate || todayIso,
                endDate: activeClient.membershipExpiry || '',
                sessionsRemaining: activeClient.sessionsRemaining ?? 'unlimited',
                sessionsTotal: 'unlimited',
              } as any,
            ]
          : [];

    let pkgIdx = pkgId
      ? basePackages.findIndex(
          (p, idx) => p.id === pkgId || p.packageName === pkgId || `pkg-${idx}` === pkgId
        )
      : -1;
    if (pkgIdx === -1) {
      pkgIdx = basePackages.findIndex((p) => p.status === 'Hold' || p.isOnHold);
    }
    if (pkgIdx === -1 && basePackages.length > 0) pkgIdx = 0;

    try {
      const pkg = basePackages[pkgIdx];
      const prevFreezeEnd = (pkg as any)?.freezeEndDate || rawC.freezeEndDate;
      const unusedDays =
        prevFreezeEnd && new Date(prevFreezeEnd).getTime() > Date.now()
          ? Math.max(0, Math.floor((new Date(prevFreezeEnd).getTime() - Date.now()) / 86400000))
          : 0;

      const prevUsed = Number(pkg?.freezeDaysUsed ?? rawC.freezeDaysUsed ?? rawC.benefits?.freezeDaysUsed ?? 0);
      const nextUsed = Math.max(0, prevUsed - unusedDays);
      const totalAllowance = Number(rawC.freezeAllowanceDays ?? rawC.benefits?.freezeAllowanceDays ?? 0);
      const prevRem = Number(rawC.freezeDaysRemaining ?? rawC.freezeCoins ?? Math.max(0, totalAllowance - prevUsed));
      const nextRem = totalAllowance > 0 ? Math.min(totalAllowance, prevRem + unusedDays) : prevRem + unusedDays;

      const subtractDaysFromIso = (dateStr?: string, dCount = 0) => {
        if (!dateStr || dCount <= 0) return dateStr || '';
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return dateStr;
        return new Date(d.getTime() - dCount * 86400000).toISOString().slice(0, 10);
      };

      const packagesCopy = [...basePackages];
      if (pkg) {
        const adjustedEnd =
          pkg.endDate && unusedDays > 0 ? subtractDaysFromIso(pkg.endDate, unusedDays) : pkg.endDate;
        packagesCopy[pkgIdx] = {
          ...pkg,
          status: 'Active',
          isOnHold: false,
          holdReason: '',
          holdDate: '',
          freezeEndDate: todayIso,
          freezeDaysUsed: nextUsed,
          ...(adjustedEnd ? { endDate: adjustedEnd } : {}),
          unfrozenAt: nowIso,
          unfrozenBy: currentUser?.name || 'Staff',
        } as any;
      }

      const nextClientExpiry =
        activeClient.membershipExpiry && unusedDays > 0
          ? subtractDaysFromIso(activeClient.membershipExpiry, unusedDays)
          : activeClient.membershipExpiry;

      await updateClient(activeClient.id, {
        status: 'Active',
        isFrozen: false,
        freezeEndDate: todayIso,
        freezeReason: '',
        freezeDaysUsed: nextUsed,
        freezeDaysRemaining: nextRem,
        freezeCoins: nextRem,
        ...(nextClientExpiry ? { membershipExpiry: nextClientExpiry } : {}),
        benefits: {
          ...(rawC.benefits || {}),
          freezeDaysUsed: nextUsed,
        },
        ...(packagesCopy.length > 0 ? { packages: packagesCopy } : {}),
      } as any);

      await addDoc(collection(db, 'auditLogs'), {
        action: 'UPDATE',
        entityType: 'client',
        entityId: activeClient.id,
        details: `Resumed/unfroze package "${pkg?.packageName || activeClient.packageType}". Status set back to Active.${unusedDays > 0 ? ` (${unusedDays} unused freeze days refunded)` : ''}`,
        timestamp: nowIso,
        userId: currentUser?.id || 'staff',
        userName: currentUser?.name || 'Staff',
      });

      toast.success(
        `Package "${pkg?.packageName || activeClient.packageType}" unfrozen! Status is now Active.${unusedDays > 0 ? ` (${unusedDays}d refunded)` : ''}`
      );
      loadClientDetails(activeClient.id);
    } catch (error) {
      console.error('Package unfreeze error:', error);
      toast.error('Failed to unfreeze package.');
    }
  };

  const handleAddDocument = async () => {
    if (!activeClient) return;
    if (!newDocName.trim() || !newDocUrl.trim()) {
      alert("Please enter document name and URL.");
      return;
    }

    try {
      const newDocObj = {
        id: Math.random().toString(36).substring(7),
        name: newDocName.trim(),
        url: newDocUrl.trim(),
        uploadDate: new Date().toISOString()
      };

      const updatedDocs = [...(activeClient.documents || []), newDocObj];
      await updateClient(activeClient.id, { documents: updatedDocs });

      // Log audit event
      await addDoc(collection(db, 'auditLogs'), {
        action: 'UPDATE',
        entityType: 'client',
        entityId: activeClient.id,
        details: `Added document: "${newDocName.trim()}".`,
        timestamp: new Date().toISOString(),
        userId: currentUser?.id || 'staff',
        userName: currentUser?.name || 'Staff'
      });

      alert("Document logged successfully.");
      setNewDocName('');
      setNewDocUrl('');
      loadClientDetails(activeClient.id);
    } catch (error) {
      console.error("Document upload error:", error);
      alert("Failed to save document.");
    }
  };

  const handleTransferPackage = async () => {
    if (!activeClient) return;
    if (!transferPackageId) {
      alert("Please select a package to transfer.");
      return;
    }
    if (!transferRecipientId) {
      alert("Please select a recipient member.");
      return;
    }

    const recipient = clients.find(c => c.id === transferRecipientId);
    if (!recipient) {
      alert("Recipient member not found.");
      return;
    }

    const sourcePkgs = [...(activeClient.packages || [])];
    const pkgIdx = sourcePkgs.findIndex(p => p.id === transferPackageId);
    if (pkgIdx === -1) {
      alert("Package not found.");
      return;
    }

    try {
      const transferPkg = sourcePkgs[pkgIdx];
      if (!transferPkg) {
        alert("Package not found.");
        return;
      }
      const updatedSourcePkgs = sourcePkgs.filter(p => p.id !== transferPackageId);
      const recipientPkgs = [...(recipient.packages || []), { ...transferPkg, status: 'Active' as const }];

      await updateClient(activeClient.id, { packages: updatedSourcePkgs });
      await updateClient(recipient.id, { packages: recipientPkgs, status: 'Active' });

      const parsedFee = transferFee ? Math.max(0, parseFloat(transferFee) || 0) : 0;

      await addDoc(collection(db, 'transfers'), {
        fromClientId: activeClient.id,
        fromClientName: activeClient.name,
        fromMemberId: activeClient.memberId || '',
        toClientId: recipient.id,
        toClientName: recipient.name,
        toMemberId: recipient.memberId || '',
        packageName: transferPkg.packageName,
        sessionsTransferred: transferPkg.sessionsRemaining ?? 0,
        transferFee: parsedFee,
        branch: activeClient.branch || recipient.branch || '',
        createdBy: currentUser?.name || 'Staff',
        date: new Date().toISOString(),
      });

      // Log audit events
      await addDoc(collection(db, 'auditLogs'), {
        action: 'UPDATE',
        entityType: 'client',
        entityId: activeClient.id,
        details: `Transferred package "${transferPkg.packageName}" to ${recipient.name} (ID: ${recipient.memberId || 'None'})${parsedFee > 0 ? ` • Transfer Fee: ${parsedFee} EGP` : ''}.`,
        timestamp: new Date().toISOString(),
        userId: currentUser?.id || 'staff',
        userName: currentUser?.name || 'Staff'
      });

      await addDoc(collection(db, 'auditLogs'), {
        action: 'UPDATE',
        entityType: 'client',
        entityId: recipient.id,
        details: `Received transferred package "${transferPkg.packageName}" from ${activeClient.name} (ID: ${activeClient.memberId || 'None'}).`,
        timestamp: new Date().toISOString(),
        userId: currentUser?.id || 'staff',
        userName: currentUser?.name || 'Staff'
      });

      alert(`Package successfully transferred to ${recipient.name}.`);
      setTransferPackageId('');
      setTransferRecipientId('');
      setTransferFee('');
      loadClientDetails(activeClient.id);
    } catch (error) {
      console.error("Package transfer error:", error);
      alert("Failed to transfer package.");
    }
  };

  const handleTransferAccount = async () => {
    if (!activeClient) return;
    if (!accountRecipientId) {
      alert("Please select a recipient member to merge/transfer account details.");
      return;
    }

    const recipient = clients.find(c => c.id === accountRecipientId);
    if (!recipient) {
      alert("Recipient member not found.");
      return;
    }

    if (window.confirm(`Are you sure you want to merge and transfer all remaining packages, points, and account balances from ${activeClient.name} to ${recipient.name}? This action cannot be undone.`)) {
      try {
        const sourcePkgs = activeClient.packages || [];
        const sourcePoints = activeClient.points || 0;
        const updatedSourcePkgs = sourcePkgs.map(p => ({ ...p, status: 'Cancelled' as const }));
        const recipientPkgs = [...(recipient.packages || []), ...sourcePkgs.map(p => ({ ...p, id: Math.random().toString(36).substring(7) }))];
        const recipientPoints = (recipient.points || 0) + sourcePoints;

        await updateClient(activeClient.id, { packages: updatedSourcePkgs, points: 0, status: 'Expired' });
        await updateClient(recipient.id, { packages: recipientPkgs, points: recipientPoints, status: 'Active' });

        // Log audit events
        await addDoc(collection(db, 'auditLogs'), {
          action: 'UPDATE',
          entityType: 'client',
          entityId: activeClient.id,
          details: `Transferred whole account packages and ${sourcePoints} points to ${recipient.name}. Account deactivated.`,
          timestamp: new Date().toISOString(),
          userId: currentUser?.id || 'staff',
          userName: currentUser?.name || 'Staff'
        });

        await addDoc(collection(db, 'auditLogs'), {
          action: 'UPDATE',
          entityType: 'client',
          entityId: recipient.id,
          details: `Merged/received packages and ${sourcePoints} points from ${activeClient.name} via account transfer.`,
          timestamp: new Date().toISOString(),
          userId: currentUser?.id || 'staff',
          userName: currentUser?.name || 'Staff'
        });

        alert(`Account merged and transferred successfully to ${recipient.name}.`);
        setAccountRecipientId('');
        setActiveClientId(null);
      } catch (error) {
        console.error("Account transfer error:", error);
        alert("Failed to transfer account.");
      }
    }
  };

  const handleAddComment = async (clientId: string) => {
    if (!newComment.trim()) return;
    const commentData = {
      id: 'temp-' + Date.now(),
      text: newComment,
      author: currentUser?.name || 'Admin',
      date: new Date().toISOString()
    };
    await addComment(clientId, newComment);
    
    if (activeClientDetails?.clientId === clientId) {
      setActiveClientDetails(prev => prev ? {
        ...prev,
        comments: [commentData, ...prev.comments]
      } : null);
    }
    
    setNewComment('');
  };
  const getQRCodeAsBlob = async (memberId: string): Promise<Blob> => {
    return new Promise((resolve, reject) => {
      const svg = document.querySelector(`[data-qr-id="${memberId}"]`);
      if (!svg) {
        reject(new Error('QR Code SVG not found'));
        return;
      }
      const svgData = new XMLSerializer().serializeToString(svg);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const img = new Image();
      img.onload = () => {
        canvas.width = img.width;
        canvas.height = img.height;
        ctx?.drawImage(img, 0, 0);
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Failed to create blob'));
        }, 'image/png');
      };
      img.src = 'data:image/svg+xml;base64,' + btoa(svgData);
    });
  };

  const downloadQRCode = async (memberId: string, name: string) => {
    try {
      const blob = await getQRCodeAsBlob(memberId);
      downloadFile(blob, `QR_${name.replace(/\s+/g, '_')}_${memberId}.png`);
    } catch (error) {
      console.error('Error downloading QR code:', error);
      alert('Failed to download QR code');
    }
  };

  const copyQRCodeToClipboard = async (memberId: string) => {
    try {
      const blob = await getQRCodeAsBlob(memberId);
      const item = new ClipboardItem({ 'image/png': blob });
      await navigator.clipboard.write([item]);
      alert('QR code copied to clipboard!');
    } catch (error) {
      console.error('Error copying QR code:', error);
      alert('Failed to copy QR code to clipboard');
    }
  };

  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 20;

  // Single-pass memoized classification over context.clients so typing in inputs/dialogs
  // never re-filters 7,724 records or invalidates filteredMembers.
  const {
    members,
    leadAccounts,
    activeMembers,
    nearlyExpired,
    expired,
    onHold,
    maleCount,
    femaleCount,
    otherGenderCount,
    upcomingBirthdays,
    birthdayClientIds,
  } = React.useMemo(() => {
    const nowDate = new Date();
    const minBday = subDays(nowDate, 1);
    const maxBday = addDays(nowDate, 7);
    const curYear = nowDate.getFullYear();

    const membersArr: Client[] = [];
    const leadsArr: Client[] = [];
    const activeArr: Client[] = [];
    const nearlyExpArr: Client[] = [];
    const expiredArr: Client[] = [];
    const onHoldArr: Client[] = [];
    const bdayArr: Client[] = [];
    const bdayIds = new Set<string>();
    let male = 0;
    let female = 0;
    let otherGender = 0;

    const clientPool = allClients && allClients.length > 0 ? allClients : clients;
    for (const c of clientPool) {
      const s = (c.status || '').toLowerCase().trim();
      if (s === 'merged' || (c as any).mergedInto) continue;
      const lifecycle = (c as any)._lifecycle || computeMemberGlobalStatus(c);
      const isLead = lifecycle.globalStatus === 'GUEST' || s === 'lead';
      if (isLead && !lifecycle.hasActiveOrUpcomingPackage && lifecycle.globalStatus !== 'EXPIRED') {
        if (isInzanTenant) {
          leadsArr.push(c);
          membersArr.push(c);
        }
      } else {
        membersArr.push(c);
        if (lifecycle.globalStatus === 'HOLD') onHoldArr.push(c);
        else if (lifecycle.globalStatus === 'EXPIRING_SOON' || s === 'nearly expired' || s === 'nearly_expired') nearlyExpArr.push(c);
        else if (lifecycle.globalStatus === 'ACTIVE') activeArr.push(c);
        else if (lifecycle.globalStatus === 'EXPIRED' && !lifecycle.hasActiveOrUpcomingPackage) expiredArr.push(c);
      }

      if (isInzanTenant || !isLead) {
        if (c.gender === 'Male') male++;
        else if (c.gender === 'Female') female++;
        else if (c.gender === 'Other' || c.gender === 'Prefer not to say') otherGender++;

        if (c.dateOfBirth) {
          const dob = parseISO(c.dateOfBirth);
          if (!isNaN(dob.getTime())) {
            const dobThisYear = new Date(curYear, dob.getMonth(), dob.getDate());
            if (isAfter(dobThisYear, minBday) && isBefore(dobThisYear, maxBday)) {
              bdayArr.push(c);
              bdayIds.add(c.id);
            }
          }
        }
      }
    }

    return {
      members: membersArr,
      leadAccounts: leadsArr,
      activeMembers: activeArr,
      nearlyExpired: nearlyExpArr,
      expired: expiredArr,
      onHold: onHoldArr,
      maleCount: male,
      femaleCount: female,
      otherGenderCount: otherGender,
      upcomingBirthdays: bdayArr,
      birthdayClientIds: bdayIds,
    };
  }, [allClients, clients, isInzanTenant]);

  const [serverExpiredPage, setServerExpiredPage] = useState<{
    docs: Client[];
    total: number;
    totalPages: number;
    loading: boolean;
  }>({ docs: [], total: 0, totalPages: 1, loading: false });
  const [d1TabTotals, setD1TabTotals] = useState<DashboardSummaryD1 | null>(null);

  React.useEffect(() => {
    if (!isD1AdapterActive() || !canViewGlobalDashboard) return;
    let active = true;
    fetchDashboardSummaryD1()
      .then((res) => {
        if (active && res) setD1TabTotals(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [canViewGlobalDashboard]);

  const hasComplexServerUnsupportedFilters =
    Boolean(deferredFilterRep && deferredFilterRep.toLowerCase() !== 'all') ||
    deferredFilterDiscount === 'with-discount' ||
    deferredFilterDiscount === 'no-discount' ||
    Boolean(deferredFilterCorporate && deferredFilterCorporate.toLowerCase() !== 'all') ||
    deferredSortBy !== 'newest';

  const isServerPageableTab =
    deferredActiveTab === 'expired' ||
    deferredActiveTab === 'leads' ||
    deferredActiveTab === 'hold' ||
    deferredActiveTab === 'active' ||
    deferredActiveTab === 'all';

  const usePagedExpiredD1 =
    isD1AdapterActive() &&
    canViewGlobalDashboard &&
    isServerPageableTab &&
    !hasComplexServerUnsupportedFilters &&
    (deferredActiveTab === 'expired'
      ? !expiredLoaded
      : deferredActiveTab === 'leads' || loadingClients || clients.length === 0);

  React.useEffect(() => {
    if (activeTab === 'expired' && isD1AdapterActive() && !expiredLoaded && hasComplexServerUnsupportedFilters && !loadingExpired) {
      fetchExpiredMembers?.();
    }
  }, [activeTab, expiredLoaded, hasComplexServerUnsupportedFilters, loadingExpired, fetchExpiredMembers]);

  React.useEffect(() => {
    if (!usePagedExpiredD1) return;
    let active = true;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const qStr = (deferredIdSearchTerm || deferredSearchTerm || deferredGlobalSearchQuery).trim();
    const serverStatus: 'all' | 'active' | 'expired' | 'hold' | 'leads' =
      deferredActiveTab === 'expired' ||
      deferredActiveTab === 'leads' ||
      deferredActiveTab === 'hold' ||
      deferredActiveTab === 'active'
        ? deferredActiveTab
        : 'all';

    setServerExpiredPage((prev) => ({ ...prev, loading: true }));
    void fetchClientsPageD1<Client>(
      {
        status: serverStatus,
        page: currentPage,
        pageSize: itemsPerPage,
        q: qStr || undefined,
        branch: deferredFilterBranch !== 'All' ? deferredFilterBranch : undefined,
        category: deferredFilterCategory !== 'All' ? deferredFilterCategory : undefined,
        gender: deferredFilterGender !== 'All' ? deferredFilterGender : undefined,
        coach: deferredFilterCoach !== 'All' ? deferredFilterCoach : undefined,
        salesRep: isStrictSalesRep && currentUser ? (currentUser.name || currentUser.id) : undefined,
      },
      controller?.signal
    )
      .then((res) => {
        if (!active) return;
        setServerExpiredPage({
          docs: res.docs,
          total: res.total,
          totalPages: res.totalPages,
          loading: false,
        });
      })
      .catch(() => {
        if (!active) return;
        setServerExpiredPage((prev) => ({ ...prev, loading: false }));
      });

    return () => {
      active = false;
      controller?.abort();
    };
  }, [
    usePagedExpiredD1,
    deferredActiveTab,
    currentPage,
    itemsPerPage,
    deferredSearchTerm,
    deferredIdSearchTerm,
    deferredGlobalSearchQuery,
    deferredFilterBranch,
    deferredFilterCategory,
    deferredFilterGender,
    inbodyFilter,
    deferredFilterCoach,
    filterFromDate,
    filterToDate,
    filterLeadFrom,
    filterSource,
    filterDateField,  ]);

  React.useEffect(() => {
    if ((activeTab === 'referrals' || (activeTab === 'expired' && !isD1AdapterActive())) && !expiredLoaded && !loadingExpired && fetchExpiredMembers) {
      fetchExpiredMembers();
    }
  }, [activeTab, expiredLoaded, loadingExpired, fetchExpiredMembers]);

  const referralRelationshipsCount = React.useMemo(
    () => buildReferralRelationships(allClients).length,
    [allClients]
  );

  const totalPaidByClientId = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const p of payments) {
      if (!p.clientId) continue;
      map.set(p.clientId, (map.get(p.clientId) || 0) + (Number(p.amount) || 0));
    }
    return map;
  }, [payments]);

  // ⚡ Bolt Performance Optimization:
  // Wrapped getFilteredMembers logic in a useMemo hook to prevent expensive
  const sharedPhoneCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of clients) {
      if (c.status === 'Merged' || (c as any).mergedInto) continue;
      const p9 = String(c.phone || '').replace(/[^0-9]/g, '').slice(-9);
      if (p9.length >= 8) {
        counts.set(p9, (counts.get(p9) || 0) + 1);
      }
    }
    return counts;
  }, [clients]);

  // O(n) filtering and sorting on large member arrays during unrelated re-renders.
  const isProfileOpen = Boolean(activeClientId);
  const { leadFromOptions, sourceOptions } = React.useMemo(() => {
    const lf = new Set<string>();
    const src = new Set<string>();
    for (const m of members as any[]) {
      const a = String(m?.leadSource || m?.source || '').trim();
      const b = String(m?.comeFrom || m?.come_from || '').trim();
      if (a) lf.add(a);
      if (b) src.add(b);
    }
    return { leadFromOptions: Array.from(lf).sort(), sourceOptions: Array.from(src).sort() };
  }, [members]);

  const filteredMembers = React.useMemo(() => {
    if (isProfileOpen) return [];
    const globalQueryTrim = deferredGlobalSearchQuery.trim();
    const localSearchTrim = deferredSearchTerm.trim();
    const localIdTrim = deferredIdSearchTerm.trim();
    const globalIsIdMode = !localSearchTrim && !localIdTrim && searchScope === 'id' && Boolean(globalQueryTrim);
    const globalIsAccountMode = !localSearchTrim && !localIdTrim && searchScope === 'account' && Boolean(globalQueryTrim);
    const effectiveGeneralSearch = globalIsIdMode ? '' : (localSearchTrim || globalQueryTrim);
    const effectiveIdSearch = (localIdTrim || (globalIsIdMode ? globalQueryTrim : (searchMode === 'id' ? effectiveGeneralSearch : ''))).trim();
    const hasAnySearch = Boolean(effectiveGeneralSearch || effectiveIdSearch);

    let base: Client[] = [];
    // When any search term is active, search across all member statuses (Active, Hold, Expired, Leads)
    // so valid Hold/Expired profiles like Hold phone matches are never hidden by the active tab.
    if (hasAnySearch) {
      base = members;
    } else {
      switch (deferredActiveTab) {
        case 'all':
          base = isInzanTenant
            ? [...activeMembers, ...onHold, ...nearlyExpired, ...leadAccounts]
            : [...activeMembers, ...onHold, ...nearlyExpired];
          break;
        case 'leads':
          base = leadAccounts;
          break;
        case 'active':
          base = [...activeMembers, ...nearlyExpired];
          break;
        case 'hold':
          base = onHold;
          break;
        case 'expired':
          base = expired;
          break;
        default:
          base = [...activeMembers, ...onHold, ...nearlyExpired];
          break;
      }
    }

    let filtered = base;

    const getIdMatchScore = (m: Client, idQuery: string): number => {
      const cleanId = idQuery.toLowerCase().replace(/^#/, '').trim();
      if (!cleanId) return 0;
      const compactId = cleanId.replace(/\s|-/g, '');
      const idx = (m as any)._searchIndex as
        | {
            mIdL: string;
            bCodeL: string;
            secBarcodesL: string[];
            allIdsLower: string[];
            allIdsCompact: string[];
          }
        | undefined;
      let mId: string;
      let bCode: string;
      let secBarcodes: string[];
      let allIds: string[];
      let allCompact: string[] | null = null;
      if (idx) {
        mId = idx.mIdL;
        bCode = idx.bCodeL;
        secBarcodes = idx.secBarcodesL;
        allIds = idx.allIdsLower;
        allCompact = idx.allIdsCompact;
      } else {
        mId = (m.memberId || '').toString().toLowerCase().trim();
        const accNum = ((m as any).accountNumber || '').toString().toLowerCase().trim();
        const redId = ((m as any).redgitsId || '').toString().toLowerCase().trim();
        const isLeadDoc = m.status === 'Lead' || !mId;
        const lId = isLeadDoc ? ((m as any).leadId || '').toString().toLowerCase().trim() : '';
        bCode = (m.barcode || '').toString().toLowerCase().trim();
        secBarcodes = [
          ...(Array.isArray(m.secondaryBarcodes) ? m.secondaryBarcodes.map(b => String(b).toLowerCase().trim()) : []),
          ...(Array.isArray((m as any).mergedMemberIds) ? (m as any).mergedMemberIds.map((b: unknown) => String(b).toLowerCase().trim()) : []),
        ].filter(Boolean);
        const pkgBarcodes = Array.isArray(m.packages) ? m.packages.map(p => String(p.barcode || '').toLowerCase().trim()).filter(Boolean) : [];
        allIds = [mId, accNum, redId, lId, bCode, ...secBarcodes, ...pkgBarcodes].filter(Boolean);
      }

      // Single prefix letter search (Q, C, P, O) matches only members with that memberId prefix
      if (/^[qcpo]$/.test(compactId)) {
        const prefixRe = new RegExp(`^${compactId}\\s*-?\\s*\\d+$`, 'i');
        if (mId && prefixRe.test(mId)) return 900;
        if (bCode && prefixRe.test(bCode)) return 850;
        if (secBarcodes.some(id => prefixRe.test(id))) return 750;
        return 0;
      }

      if (!effectivePartialMatch) {
        // Exact-only (default): "821" matches ID 821 only, never 1821 / 8210 / G821.
        const compacts = allCompact || allIds.map(id => id.replace(/\s|-/g, ''));
        for (let i = 0; i < allIds.length; i++) {
          if (allIds[i] === cleanId || compacts[i] === compactId) return 1000;
        }
        return 0;
      }

      if (allCompact) {
        for (let i = 0; i < allIds.length; i++) {
          if (allIds[i] === cleanId || allCompact[i] === compactId) return 1000;
        }
        for (let i = 0; i < allIds.length; i++) {
          if (allIds[i]!.startsWith(cleanId) || allCompact[i]!.startsWith(compactId)) return 500;
        }
        for (let i = 0; i < allIds.length; i++) {
          if (allIds[i]!.includes(cleanId)) return 250;
        }
        return 0;
      }

      if (allIds.some(id => id === cleanId || id.replace(/\s|-/g, '') === compactId)) return 1000;
      if (allIds.some(id => id.startsWith(cleanId) || id.replace(/\s|-/g, '').startsWith(compactId))) return 500;
      if (allIds.some(id => id.includes(cleanId))) return 250;
      return 0;
    };

    // Search (supports dedicated ID search, exact/prefix ID priority, fuzzy/phonetic member name, and phone)
    const searchScoreMap = new Map<string, number>();
    if (effectiveIdSearch) {
      filtered = filtered.filter(m => {
        const score = getIdMatchScore(m, effectiveIdSearch);
        if (score > 0) {
          searchScoreMap.set(m.id, score);
          return true;
        }
        return false;
      });
    }

    if (effectiveGeneralSearch && searchMode !== 'id') {
      if (globalIsAccountMode) {
        filtered = filtered.filter(m => {
          const res = matchMemberAccountInfo(m, effectiveGeneralSearch);
          if (res.matched) {
            searchScoreMap.set(m.id, (searchScoreMap.get(m.id) || 0) + res.score);
            return true;
          }
          return false;
        });
      } else {
        const term = effectiveGeneralSearch.toLowerCase().trim();
        const cleanId = term.replace(/^#/, '');
        const isShortNumericIdQuery = isShortMemberIdSearchTerm(cleanId);

        // Check if any member has an exact ID match for a short numeric or prefixed ID query (e.g., 3075, Q1648, C238, P21, O268)
        const hasExactIdMatch = isShortNumericIdQuery && filtered.some(m => getIdMatchScore(m, cleanId) === 1000);

        filtered = filtered.filter(m => {
          const idScore = getIdMatchScore(m, cleanId);
          if (idScore === 1000) {
            searchScoreMap.set(m.id, (searchScoreMap.get(m.id) || 0) + 1000);
            return true;
          }
          if (!effectivePartialMatch) {
            // Exact mode (default): exact ID (above), exact phone, or whole-word name match only.
            const qDigits = convertArabicNumerals(term).replace(/\D/g, '');
            if (qDigits.length >= 7 && qDigits.length === term.replace(/[\s+\-()]/g, '').length) {
              const tail = qDigits.slice(-10);
              const phones = [m.phone, (m as any).normalized_phone, (m as any).mobile, (m as any).parentPhone];
              if (phones.some(p => {
                const d = String(p || '').replace(/\D/g, '');
                return d.length >= 7 && (d === qDigits || d.slice(-10) === tail);
              })) {
                searchScoreMap.set(m.id, (searchScoreMap.get(m.id) || 0) + 900);
                return true;
              }
              return false;
            }
            const nameL = String(m.name || '').toLowerCase().trim();
            if (!nameL || /^\d+$/.test(term)) return false;
            if (nameL === term) {
              searchScoreMap.set(m.id, (searchScoreMap.get(m.id) || 0) + 950);
              return true;
            }
            const nameWords = nameL.split(/\s+/);
            const qWords = term.split(/\s+/).filter(Boolean);
            if (qWords.length && qWords.every(w => nameWords.includes(w))) {
              searchScoreMap.set(m.id, (searchScoreMap.get(m.id) || 0) + 700);
              return true;
            }
            return false;
          }
          // If searching a short Member ID like 3075 that matches an exact member ID, do not pollute results with phone substrings
          if (hasExactIdMatch) {
            if (idScore >= 500) {
              searchScoreMap.set(m.id, (searchScoreMap.get(m.id) || 0) + idScore);
              return true;
            }
            return false;
          }
          if (idScore > 0) {
            searchScoreMap.set(m.id, (searchScoreMap.get(m.id) || 0) + idScore);
            return true;
          }
          const nameRes = scoreNameMatch(m.name, term);
          if (nameRes.matched) {
            searchScoreMap.set(m.id, (searchScoreMap.get(m.id) || 0) + nameRes.score);
            return true;
          }
          if (
            (m.mergedClientIds && m.mergedClientIds.some(mid => String(mid).toLowerCase().includes(term))) ||
            (Array.isArray((m as any).mergedMemberIds) && (m as any).mergedMemberIds.some((mid: unknown) => String(mid).toLowerCase().includes(term)))
          ) {
            searchScoreMap.set(m.id, (searchScoreMap.get(m.id) || 0) + 90);
            return true;
          }
          if (
            !isShortNumericIdQuery &&
            (matchesPhoneSearch(m.phone, term) ||
              matchesPhoneSearch((m as any).normalized_phone, term) ||
              matchesPhoneSearch((m as any).mobile, term) ||
              matchesPhoneSearch((m as any).parentPhone, term))
          ) {
            searchScoreMap.set(m.id, (searchScoreMap.get(m.id) || 0) + 80);
            return true;
          }
          return false;
        });
      }
    }

    // Branch
    if (deferredFilterBranch !== 'All') {
      filtered = filtered.filter(m => m.branch === deferredFilterBranch);
    }

    // Strict sales rep isolation: sales reps ONLY ever see their own assigned members
    if (isStrictSalesRep && currentUser) {
      filtered = filtered.filter((m) => isClientOwnedBySalesRep(m, currentUser));
    } else if (deferredFilterRep !== 'all') {
      if (deferredFilterRep === 'unassigned') {
        const knownRepCanonicalNames = new Set(
          users.map(u => (u.name ? toCanonical(u.name).toLowerCase() : '')).filter(Boolean)
        );
        // Show clients with no assignedTo AND no matching salesName
        filtered = filtered.filter(m => {
          if (m.assignedTo && m.assignedTo !== '') return false;
          if (m.salesName && knownRepCanonicalNames.has(toCanonical(m.salesName).toLowerCase())) {
            return false; // Has a salesName matching a known rep → not unassigned
          }
          return true;
        });
      } else {
        const repUser = userByIdMap.get(deferredFilterRep);
        const repCanonical = repUser?.name ? toCanonical(repUser.name).toLowerCase() : '';
        filtered = repUser
          ? filtered.filter(m => {
              if (m.assignedTo === deferredFilterRep || m.salesRep === deferredFilterRep) return true;
              if (m.salesName && repCanonical && toCanonical(m.salesName).toLowerCase() === repCanonical) return true;
              return false;
            })
          : [];
      }
    }

    // Discount filter
    if (deferredFilterDiscount === 'with-discount') {
      filtered = filtered.filter(m => m.hasDiscount);
    } else if (deferredFilterDiscount === 'no-discount') {
      filtered = filtered.filter(m => !m.hasDiscount);
    }

    if (deferredFilterGender && deferredFilterGender !== 'All') {
      filtered = filtered.filter(m => m.gender === deferredFilterGender);
    }

    if (inbodyFilter === 'has_scan') {
      filtered = filtered.filter(m => Boolean(m.latestInBody?.weight));
    } else if (inbodyFilter === 'no_scan') {
      filtered = filtered.filter(m => !m.latestInBody?.weight);
    }

    if (deferredFilterCategory && deferredFilterCategory !== 'All') {
      if (deferredFilterCategory === 'SHARED_PHONE_FAMILY') {
        filtered = filtered.filter((m) => {
          if (Array.isArray(m.linkedClientIds) && m.linkedClientIds.length > 0) return true;
          const p9 = String(m.phone || '').replace(/[^0-9]/g, '').slice(-9);
          return p9.length >= 8 && (sharedPhoneCounts.get(p9) || 0) >= 2;
        });
      } else if (deferredFilterCategory.startsWith('PREFIX_')) {
        const prefix = deferredFilterCategory.replace('PREFIX_', '').toUpperCase();
        filtered = filtered.filter(m => getInzanMemberCodeMeta(m.memberId || m.barcode)?.prefix === prefix);
      } else {
        filtered = filtered.filter(m => getMemberCategory(m) === deferredFilterCategory);
      }
    }

    if (deferredFilterCorporate && deferredFilterCorporate !== 'All') {
      if (deferredFilterCorporate === 'ANY_CORPORATE') {
        filtered = filtered.filter(m => Boolean(m.corporateCompanyId || m.corporateCompanyName));
      } else {
        const comp = corporateCompanies.find(c => c.id === deferredFilterCorporate);
        const compCodeLower = (comp?.code || '').toLowerCase();
        const compNameLower = (comp?.name || '').toLowerCase();
        filtered = filtered.filter(m => {
          if (m.corporateCompanyId === deferredFilterCorporate) return true;
          const mCorpName = (m.corporateCompanyName || '').toLowerCase();
          if (mCorpName && (mCorpName === compCodeLower || mCorpName === compNameLower)) return true;
          return false;
        });
      }
    }

    // Coach filter
    if (deferredFilterCoach && deferredFilterCoach !== 'All') {
      const matchedCoach = availableCoaches.find(
        c => c.id === deferredFilterCoach || c.name.toLowerCase() === deferredFilterCoach.toLowerCase()
      );
      const coachUser = userByIdMap.get(deferredFilterCoach);
      const coachNameLower = (matchedCoach?.name || coachUser?.name || deferredFilterCoach).toLowerCase();
      const coachIdCandidate = matchedCoach?.id || coachUser?.id || deferredFilterCoach;
      filtered = coachNameLower
        ? filtered.filter(m => {
            if (m.assignedCoachId && (m.assignedCoachId === coachIdCandidate || m.assignedCoachId === matchedCoach?.coachDocId || m.assignedCoachId === matchedCoach?.coachId)) {
              return true;
            }
            if (m.assignedCoachName && m.assignedCoachName.toLowerCase() === coachNameLower) return true;
            if ((m as any).trainerName && String((m as any).trainerName).toLowerCase() === coachNameLower) return true;
            if ((m as any).coach && String((m as any).coach).toLowerCase() === coachNameLower) return true;
            if (m.staffAssignments?.coach?.staffName && m.staffAssignments.coach.staffName.toLowerCase() === coachNameLower) return true;
            if (!m.packages) return false;
            return m.packages.some(pkg => {
              const tName = (pkg.trainerName || (pkg as any).coachName || '').toLowerCase();
              return tName === coachNameLower || (pkg as any).coachId === coachIdCandidate;
            });
          })
        : [];
    }

    // Advanced criteria: date range (joined / expiry), lead from, source.
    // Bypassed when actively searching by ID, name, or phone, OR on Expired / Inactive tab when viewing joined date
    // (unless user changes Date Type to 'expiry'), so expired members don't silently disappear under a default month.
    const skipDefaultMonthOnExpired = deferredActiveTab === 'expired' && filterDateField === 'joined' && filterMonth === cairoCurrentMonthKey();
    if (!hasAnySearch && !skipDefaultMonthOnExpired && (filterFromDate || filterToDate)) {
      const from = filterFromDate || '0000-01-01';
      const to = filterToDate || '9999-12-31';
      filtered = filtered.filter(m => {
        const raw = filterDateField === 'expiry'
          ? (m as any).membershipExpiry
          : ((m as any).createdAt || (m as any).created_at || (m as any).joinDate || (m as any).startDate);
        const day = String(raw || '').slice(0, 10);
        return /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= from && day <= to;
      });
    }
    if (filterLeadFrom !== 'All') {
      const want = filterLeadFrom.toLowerCase();
      filtered = filtered.filter(m => String((m as any).leadSource || (m as any).source || '').trim().toLowerCase() === want);
    }
    if (filterSource !== 'All') {
      const want = filterSource.toLowerCase();
      filtered = filtered.filter(m => String((m as any).comeFrom || (m as any).come_from || '').trim().toLowerCase() === want);
    }

    // Sort (when searching by name, prioritize exact > prefix > phonetic > fuzzy match score first)
    filtered = [...filtered].sort((a, b) => {
      if (deferredFilterCategory === 'SHARED_PHONE_FAMILY' && searchScoreMap.size === 0) {
        const pA = String(a.phone || '').replace(/[^0-9]/g, '').slice(-9);
        const pB = String(b.phone || '').replace(/[^0-9]/g, '').slice(-9);
        if (pA !== pB) return pA.localeCompare(pB);
      }
      if (searchScoreMap.size > 0) {
        const scoreDiff = (searchScoreMap.get(b.id) || 0) - (searchScoreMap.get(a.id) || 0);
        if (scoreDiff !== 0) return scoreDiff;
      }
      if (deferredSortBy === 'id-asc') return (Number(a.memberId) || 0) - (Number(b.memberId) || 0);
      if (deferredSortBy === 'id-desc') return (Number(b.memberId) || 0) - (Number(a.memberId) || 0);
      if (deferredSortBy === 'newest') {
        const dateA = a.startDate ? new Date(a.startDate).getTime() : 0;
        const dateB = b.startDate ? new Date(b.startDate).getTime() : 0;
        return dateB - dateA;
      }
      return 0;
    });

    return filtered;
  }, [
    deferredActiveTab,
    isInzanTenant,
    members,
    leadAccounts,
    activeMembers,
    nearlyExpired,
    onHold,
    expired,
    deferredSearchTerm,
    deferredIdSearchTerm,
    deferredGlobalSearchQuery,
    searchScope,
    searchMode,
    effectivePartialMatch,
    deferredFilterBranch,
    deferredFilterRep,
    isStrictSalesRep,
    currentUser,
    userByIdMap,
    deferredFilterDiscount,
    deferredFilterGender,
    inbodyFilter,
    deferredFilterCategory,
    sharedPhoneCounts,
    deferredFilterCoach,
    filterFromDate,
    filterToDate,
    filterLeadFrom,
    filterSource,
    filterDateField,    deferredFilterCorporate,
    corporateCompanies,
    deferredSortBy,
    isProfileOpen
  ]);

  const displayedTotalCount = usePagedExpiredD1 ? serverExpiredPage.total : filteredMembers.length;
  const totalPages = usePagedExpiredD1
    ? serverExpiredPage.totalPages
    : Math.ceil(filteredMembers.length / itemsPerPage);
  const paginatedMembers = usePagedExpiredD1
    ? serverExpiredPage.docs
    : filteredMembers.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedClientIds(paginatedMembers.map(c => c.id));
    } else {
      setSelectedClientIds([]);
    }
  };

  const handleSelectClient = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedClientIds(prev => [...prev, id]);
    } else {
      setSelectedClientIds(prev => prev.filter(i => i !== id));
    }
  };

  const handleBulkDelete = async () => {
    setIsBulkDeleteDialogOpen(true);
  };

  const confirmBulkDelete = async () => {
    await deleteMultipleClients(selectedClientIds);
    setSelectedClientIds([]);
  };

  const changeClientPackage = async (clientId: string, newPackageName: string) => {
    const client = findMemberById(clientId);
    if (!client) return;

    const sysPkg = packages.find(p => p.name === newPackageName);
    if (!sysPkg) return;

    const category = resolvePaymentCategory(sysPkg.name);

    // 1. Prepare packages list
    const packagesCopy = [...(client.packages || [])];
    const activePkgIdx = packagesCopy.findIndex(p => p.status === 'Active');
    
    const now = new Date();
    const startDateStr = now.toISOString();
    const endDateStr = new Date(now.getTime() + sysPkg.expiryDays * 24 * 60 * 60 * 1000).toISOString();

    const newClientPkg: ClientPackage = {
      id: 'pkg-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9),
      packageName: sysPkg.name,
      startDate: startDateStr,
      endDate: endDateStr,
      sessionsTotal: sysPkg.sessions,
      sessionsRemaining: sysPkg.sessions,
      status: 'Active',
      subscriptionType: 'renew'
    };

    if (activePkgIdx !== -1) {
      // Deactivate the old active package
      const activePkg = packagesCopy[activePkgIdx];
      if (activePkg) {
        packagesCopy[activePkgIdx] = {
          ...activePkg,
          id: activePkg.id || 'pkg-' + Date.now(),
          status: 'Expired',
          endDate: startDateStr
        };
      }
    }
    
    // Add the new active package
    packagesCopy.push(newClientPkg);

    // 2. Perform Firestore update
    await updateClient(client.id, {
      packageType: sysPkg.name,
      sessionsRemaining: sysPkg.sessions,
      startDate: startDateStr,
      membershipExpiry: endDateStr,
      packages: packagesCopy
    });

    // 3. Log Audit Log
    await addDoc(collection(db, 'auditLogs'), {
      action: 'UPDATE',
      entityType: 'CLIENT',
      entityId: client.id,
      details: `Active package corrected to ${sysPkg.name} (Sessions: ${sysPkg.sessions}, Expiry Days: ${sysPkg.expiryDays})`,
      timestamp: new Date().toISOString(),
      userId: currentUser?.id || '',
      userName: currentUser?.name || '',
      branch: client.branch || ''
    });
  };

  const assignMemberToCoach = async (clientId: string, coachIdOrName: string) => {
    const client = findMemberById(clientId);
    if (!client) return;

    if (!coachIdOrName || coachIdOrName === 'unassigned') {
      await updateClient(client.id, {
        assignedCoachId: '',
        assignedCoachName: '',
        trainerName: '',
        coach: '',
      } as any);
      return;
    }

    const allCoachCandidates = [...sgfInstructors, ...availableCoaches];
    const matchedCoach = allCoachCandidates.find(
      c => c.id === coachIdOrName || c.name.toLowerCase() === coachIdOrName.toLowerCase()
    );
    const isAssigningSgfInst = sgfInstructors.some(
      s => s.id === coachIdOrName || s.name.toLowerCase() === coachIdOrName.toLowerCase()
    );
    const resolved = await resolveCoachAssignmentInfo(matchedCoach?.name || coachIdOrName, matchedCoach?.id || coachIdOrName);
    const effectiveCoachId = resolved?.coachUserId || matchedCoach?.userId || matchedCoach?.id || resolved?.effectiveCoachId || coachIdOrName;
    const effectiveCoachName =
      (isAssigningSgfInst ? matchedCoach?.name : undefined) ||
      resolved?.coachName ||
      matchedCoach?.name ||
      coachIdOrName;
    const coachDocId = resolved?.coachDocId || matchedCoach?.coachDocId;
    const coachCustomId = resolved?.coachCustomId || matchedCoach?.coachId;

    const updatedPackages = Array.isArray(client.packages)
      ? client.packages.map(p => {
          const pAny = p as any;
          const pkgIsSgf = isSgfAcademyPackageName(
            p.packageName,
            pAny.packageCategory || pAny.category
          );
          const isPt =
            pAny.type === 'Private' ||
            pAny.hierarchy === 'Secondary' ||
            /pt|private|trainer/i.test(`${pAny.category || ''} ${p.packageName || ''}`);
          const shouldStamp = isAssigningSgfInst ? pkgIsSgf : (isPt && !pkgIsSgf);
          if (shouldStamp && p.status === 'Active') {
            return {
              ...p,
              coachId: effectiveCoachId,
              coachName: effectiveCoachName,
              trainerId: effectiveCoachId,
              trainerName: effectiveCoachName,
            };
          }
          return p;
        })
      : client.packages;

    await updateClient(client.id, {
      assignedCoachId: effectiveCoachId,
      assignedCoachDocId: coachDocId || undefined,
      assignedCoachCustomId: coachCustomId || undefined,
      assignedCoachName: effectiveCoachName,
      trainerName: effectiveCoachName,
      coach: effectiveCoachName,
      staffAssignments: {
        ...(client.staffAssignments || {}),
        coach: {
          uid: effectiveCoachId,
          staffId: effectiveCoachId,
          docId: coachDocId,
          customId: coachCustomId,
          name: effectiveCoachName,
          staffName: effectiveCoachName,
        },
      },
      ...(updatedPackages ? { packages: updatedPackages as any } : {}),
    } as any);

    await notifyCoachClientAssigned({
      coachId: effectiveCoachId,
      coachUserId: resolved?.coachUserId || matchedCoach?.userId || effectiveCoachId,
      coachDocId,
      coachCustomId,
      coachName: effectiveCoachName,
      clientId: client.id,
      clientName: client.name,
      memberId: client.memberId ? String(client.memberId) : undefined,
      packageName: (client as any).secondaryPackageType || client.packageType || 'Personal Training',
      branch: client.branch,
      assignedBy: currentUser?.name || currentUser?.email || 'Staff',
    });
  };

  const handleBulkAssignCoach = async (coachId: string) => {
    if (!coachId || selectedClientIds.length === 0) return;
    setIsBulkAssigningCoach(true);
    let successCount = 0;
    try {
      for (const clientId of selectedClientIds) {
        await assignMemberToCoach(clientId, coachId);
        successCount++;
      }
      const coachObj = availableCoaches.find(c => c.id === coachId);
      toast.success(
        coachId === 'unassigned'
          ? `Unassigned coach for ${successCount} member(s).`
          : `Assigned ${successCount} member(s) to Coach ${coachObj?.name || coachId}!`
      );
      setSelectedClientIds([]);
      setBulkSelectedCoachId('');
    } catch (err) {
      console.error('Error bulk assigning coach:', err);
      toast.error('Failed to assign coach to some selected members.');
    } finally {
      setIsBulkAssigningCoach(false);
    }
  };

  const confirmBulkUpdatePackage = async () => {
    if (!bulkSelectedPackageName) return;
    setIsBulkPackageDialogOpen(false);
    
    let successCount = 0;
    try {
      for (const clientId of selectedClientIds) {
        await changeClientPackage(clientId, bulkSelectedPackageName);
        successCount++;
      }
      toast.success(`Successfully updated package for ${successCount} members.`);
    } catch (err) {
      console.error(err);
      toast.error(`Error updating packages. Updated ${successCount} members.`);
    } finally {
      setSelectedClientIds([]);
      setBulkSelectedPackageName('');
    }
  };

  const handleDeleteClient = async (id: string) => {
    setClientToDelete(id);
    setIsDeleteDialogOpen(true);
  };

  const confirmDeleteClient = async () => {
    if (clientToDelete) {
      await deleteClient(clientToDelete);
      setClientToDelete(null);
    }
  };

  // Reset page when tab or filters change
  React.useEffect(() => {
    setCurrentPage(1);
    setSelectedClientIds([]);
  }, [activeTab, searchTerm, filterBranch, filterRep, sortBy, filterDiscount, filterGender, filterCategory, filterCorporate]);

  const exportToCSV = () => {
    const headers = ['Member ID', 'Name', 'Phone', 'Branch', 'Package', 'Packages Rem.', 'Status', 'Expiry Date', 'Total Paid', 'Assigned To'];
    
    // Pre-calculate payments to O(N) map to avoid O(N*M) performance crash on large datasets
    const paymentTotals = new Map<string, number>();
    for (const p of payments) {
      paymentTotals.set(p.clientId, (paymentTotals.get(p.clientId) || 0) + (Number(p.amount) || 0));
    }
    
    // Using a map for users for O(N) lookup
    const userMap = new Map<string, string>();
    for (const u of users) {
      userMap.set(u.id, u.name || 'Unassigned');
    }

    const getAssignedName = (id?: string) => {
      if (!id) return 'Unassigned';
      return userMap.get(id) || id; // Return user name or the literal name (for sales members without accounts)
    };

    const csvRows = [
      headers.join(','),
      ...members.map(c => {
        const totalPaid = paymentTotals.get(c.id) || 0;
        const assignedUser = getAssignedName(c.assignedTo);
        return [
          `"${c.memberId || ''}"`,
          `"${c.name}"`,
          `"${c.phone}"`,
          `"${c.branch || ''}"`,
          `"${c.packageType || ''}"`,
          `"${c.sessionsRemaining || ''}"`,
          `"${c.status}"`,
          `"${c.membershipExpiry ? safeFormatDate(c.membershipExpiry, 'yyyy-MM-dd', '') : ''}"`,
          `"${totalPaid}"`,
          `"${assignedUser}"`
        ].join(',');
      })
    ];

    const csvString = csvRows.join('\n');
    const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
    downloadFile(blob, `members_export_${format(new Date(), 'yyyy-MM-dd')}.csv`);
  };


  const getStatusBadge = (status: string) => {
    const s = (status || '').toLowerCase().trim();
    if (s === 'active') return <Badge className="bg-green-500"><CheckCircle className="w-3 h-3 mr-1" /> Active</Badge>;
    if (s === 'nearly expired' || s === 'nearly_expired') return <Badge className="bg-amber-500"><AlertTriangle className="w-3 h-3 mr-1" /> Expiring Soon</Badge>;
    if (s === 'expired') return <Badge variant="destructive">Expired</Badge>;
    if (s === 'hold' || s === 'frozen' || s === 'freeze' || s === 'suspended') return <Badge className="bg-blue-500 text-white border-blue-500">Hold</Badge>;
    return <Badge variant="outline">{status}</Badge>;
  };

  const renderClientTable = (clientList: Client[]) => {
    if (resolvedSimpleMode && !forceFullTableInSimple) {
      return (
        <div className="p-3 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
            <span className="text-xs font-bold text-muted-foreground">
              Simple Members View ({clientList.length} shown) — 1-Tap Actions
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 text-xs"
              onClick={() => setForceFullTableInSimple(true)}
            >
              Switch to Full Table
            </Button>
          </div>
          {clientList.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted-foreground">{t('members.no_members')}</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {clientList.map((client) => {
                const prefCode = getPreferredMemberCode(client, isInzanTenant) || client.id;
                const daysLeft = getMembershipDaysLeft(client);
                return (
                  <div
                    key={client.id}
                    onPointerEnter={() => { if (isD1AdapterActive()) prefetchClientBundleD1(client.id); }}
                    onClick={(e) => handleInteractiveRowClick(e, buildMemberProfileHref(client.id), () => setActiveClientId(client.id))}
                    onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); openHrefInNewTab(buildMemberProfileHref(client.id)); } }}
                    className="inzan-virtual-row p-4 rounded-2xl border bg-card hover:border-primary/40 shadow-xs transition cursor-pointer flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-mono text-muted-foreground font-bold">#{prefCode}</span>
                          {getStatusBadge(client.status)}
                        </div>
                        <a
                          href={buildMemberProfileHref(client.id)}
                          onClick={(e) => { e.stopPropagation(); handleSpaAnchorClick(e, () => setActiveClientId(client.id)); }}
                          className="block text-base font-extrabold truncate mt-1 text-foreground no-underline hover:underline"
                          title="Ctrl+Click to open in new tab"
                        >
                          {client.name}
                        </a>
                        <p className="text-xs text-muted-foreground truncate">
                          {client.packageType || 'No Active Package'}
                          {daysLeft !== null
                            ? daysLeft < 0
                              ? ` · Expired ${Math.abs(daysLeft)}d ago`
                              : ` · ${daysLeft}d left`
                            : ''}
                        </p>
                        {(() => {
                          const reg = formatCairoNoteDate(
                            (client as any).createdAt || (client as any).created_at || (client as any).joinDate
                          );
                          const lastCall = (client as any).lastCall;
                          const noteDate = lastCall?.date || (client as any).lastCallDate;
                          const noteAuthor = lastCall?.author || (client as any).lastCallBy;
                          const meta = formatNoteMeta({ date: noteDate, author: noteAuthor });
                          const hasNote = Boolean(noteDate || (noteAuthor && String(noteAuthor).trim()));
                          const line = [
                            reg ? `Reg ${reg}` : '',
                            hasNote ? meta.line : '—',
                          ]
                            .filter(Boolean)
                            .join(' · ');
                          const title = [reg ? `Registered ${reg}` : '', hasNote ? `Latest note: ${meta.title}` : 'No note']
                            .filter(Boolean)
                            .join(' | ');
                          return (
                            <p className="text-[10px] text-muted-foreground/80 truncate mt-0.5" title={title}>
                              {line}
                            </p>
                          );
                        })()}
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 pt-2 border-t" onClick={(e) => e.stopPropagation()}>
                      <Button
                        type="button"
                        size="sm"
                        className="h-10 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                        onClick={() => {
                          setSimpleWizardClient(client);
                          setSimpleWizardOpen(true);
                        }}
                      >
                        <Sparkles className="h-3.5 w-3.5 mr-1" /> Renew
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-10 text-xs font-bold"
                        onClick={() => onOpenLockerForMember?.(client.id)}
                      >
                        <KeyRound className="h-3.5 w-3.5 mr-1" /> Locker
                      </Button>
                      <Button
                        asChild
                        size="sm"
                        variant="secondary"
                        className="h-10 text-xs font-bold no-underline"
                      >
                        <a
                          href={buildMemberProfileHref(client.id)}
                          onClick={(e) => { e.stopPropagation(); handleSpaAnchorClick(e, () => setActiveClientId(client.id)); }}
                          title="Ctrl+Click to open in new tab"
                        >
                          <User className="h-3.5 w-3.5 mr-1" /> Profile
                        </a>
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    return (
    <div>
      {resolvedSimpleMode && forceFullTableInSimple && (
        <div className="px-4 py-2 border-b bg-muted/20 flex justify-end">
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setForceFullTableInSimple(false)}>
            Back to Simple Cards View
          </Button>
        </div>
      )}
      {/* ── Mobile card list (< md) ── */}
      <div className="md:hidden divide-y divide-border">
        {clientList.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground">{t('members.no_members')}</div>
        ) : clientList.map(client => {
          const assignedName = (() => {
            if (!client.assignedTo) return client.salesName || null;
            const u = userByIdMap.get(client.assignedTo);
            return u ? (u.name || u.email) : client.salesName || client.assignedTo;
          })();
          const latestNote = resolveLatestMemberNote(client);
          return (
            <div key={client.id} className="inzan-virtual-row flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-muted/30 transition-colors" onPointerEnter={() => { if (isD1AdapterActive()) prefetchClientBundleD1(client.id); }} onClick={(e) => handleInteractiveRowClick(e, buildMemberProfileHref(client.id), () => setActiveClientId(client.id))} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); openHrefInNewTab(buildMemberProfileHref(client.id)); } }}>
              <div onClick={(e) => e.stopPropagation()}>
                <Checkbox
                  checked={selectedClientIds.includes(client.id)}
                  onCheckedChange={(checked) => handleSelectClient(client.id, !!checked)}
                  className="shrink-0"
                />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  {(() => {
                    const prefCode = getPreferredMemberCode(client, isInzanTenant);
                    const resolvedAcct = String((client as any).accountNumber || (client as any).redgitsId || (client as any).leadId || '').trim();
                    return (
                      <>
                        {prefCode && (
                          <span className="text-[10px] font-bold text-muted-foreground">
                            #{prefCode}
                          </span>
                        )}
                        {resolvedAcct && resolvedAcct !== String(prefCode || '').trim() && (
                          <span className="text-[10px] font-mono text-muted-foreground/80">
                            Acct #{resolvedAcct}
                          </span>
                        )}
                      </>
                    );
                  })()}
                  {(() => {
                    const codeMeta = getInzanMemberCodeMeta(getPreferredMemberCode(client, isInzanTenant) || client.barcode);
                    if (!codeMeta) return null;
                    return (
                      <Badge variant="outline" className={`text-[9px] font-bold px-1.5 py-0 h-4 ${codeMeta.badgeClass}`} title={codeMeta.label}>
                        {codeMeta.prefix} • {codeMeta.shortLabel}
                      </Badge>
                    );
                  })()}
                  {client.corporateCompanyName && (
                    <Badge variant="outline" className="text-[9px] font-bold px-1.5 py-0 h-4 bg-blue-500/15 text-blue-400 border-blue-500/30">
                      🏢 {client.corporateCompanyName}
                    </Badge>
                  )}
                  <a
                    href={buildMemberProfileHref(client.id)}
                    onClick={(e) => { e.stopPropagation(); handleSpaAnchorClick(e, () => setActiveClientId(client.id)); }}
                    className="font-semibold text-sm truncate text-foreground no-underline hover:underline"
                    title="Ctrl+Click to open in new tab"
                  >
                    {client.name}
                  </a>
                  {birthdayClientIds.has(client.id) && <Gift className="h-3.5 w-3.5 text-pink-500 shrink-0" />}
                </div>
                <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                  {getStatusBadge(client.status)}
                  <Badge variant="outline" className="font-bold text-[9px] uppercase bg-indigo-500/10 text-indigo-400 border-indigo-500/20 px-1.5 py-0 h-4 shrink-0">
                    {getMemberCategory(client)}
                  </Badge>
                  {typeof client.sessionsRemaining === 'number' ? (
                    <Badge variant={client.sessionsRemaining < 0 ? 'destructive' : 'secondary'} className="text-[10px] h-4">
                      {client.sessionsRemaining} {t('common.left')}
                    </Badge>
                  ) : client.sessionsRemaining === 'unlimited' ? (
                    <Badge className="bg-emerald-500/15 text-emerald-600 border-emerald-200 border text-[10px] h-4">∞</Badge>
                  ) : null}
                  {client.membershipExpiry && (
                    <span className="text-[10px] text-muted-foreground flex items-center gap-0.5">
                      <Calendar className="h-3 w-3" />
                      {safeFormatDate(client.membershipExpiry, 'MMM d, yy')}
                    </span>
                  )}
                  {assignedName && (
                    <span className="text-[10px] text-muted-foreground">{assignedName}</span>
                  )}
                </div>
                {latestNote.text && (
                  <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground truncate">
                    <MessageSquare className="h-3 w-3 text-primary shrink-0" />
                    {latestNote.outcome && (
                      <Badge variant="outline" className="text-[9px] px-1 py-0 h-3.5 shrink-0">
                        {latestNote.outcome}
                      </Badge>
                    )}
                    <span className="truncate font-medium text-foreground/90">{latestNote.text}</span>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-green-500 hover:bg-green-50 hover:text-green-600"
                  onClick={() => setWhatsAppClient(client)}
                  title="Send WhatsApp"
                >
                  <MessageCircle className="h-4 w-4" />
                </Button>
                <Button
                  asChild
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:bg-muted no-underline"
                  title={`${t('common.manage') || 'Manage'} (Ctrl+Click for new tab)`}
                >
                  <a
                    href={buildMemberProfileHref(client.id)}
                    onClick={(e) => { e.stopPropagation(); handleSpaAnchorClick(e, () => setActiveClientId(client.id)); }}
                  >
                    <User className="h-4 w-4" />
                  </a>
                </Button>
                {canDeleteRecords && (
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => handleDeleteClient(client.id)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Tablet (iPad 10") & Desktop Smart Composite Table (≥ md) ── */}
      <div className="hidden md:block overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-[42px] pl-3">
              <Checkbox
                checked={selectedClientIds.length === clientList.length && clientList.length > 0}
                onCheckedChange={(checked) => handleSelectAll(!!checked)}
              />
            </TableHead>
            <TableHead>{t('leads.table.name')} & {t('leads.table.phone')}</TableHead>
            <TableHead>{t('members.table.package')} & {t('leads.branch')}</TableHead>
            <TableHead>{t('members.table.status')} & {t('members.table.sessions')}</TableHead>
            <TableHead>{t('members.table.expiry_date')}{canViewGlobalDashboard ? ` & ${t('members.table.total_paid')}` : ''}</TableHead>
            <TableHead>Last Comment &amp; Follow-Up Status</TableHead>
            {canViewGlobalDashboard && <TableHead className="hidden xl:table-cell">{t('leads.assigned_to')}</TableHead>}
            <TableHead className="text-right pr-4">{t('leads.table.actions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {clientList.map(client => {
            const rowPkgPaid = Array.isArray(client.packages)
              ? client.packages.reduce((s: number, pkg: any) => s + (Number(pkg?.pricePaid ?? pkg?.amountPaid ?? 0) || 0), 0)
              : 0;
            const totalPaid =
              totalPaidByClientId.get(client.id) ||
              (Number((client as any).totalPaid) > 0 ? Number((client as any).totalPaid) : rowPkgPaid);
            const lifecycle = (client as any)._lifecycle || computeMemberGlobalStatus(client);
            const latestNote = lifecycle.lastNote;
            const effectiveExpiry = lifecycle.latestPackageEndDate || client.membershipExpiry;
            const effectivePkgName = lifecycle.effectivePrimaryPackage?.packageName || client.packageType;

            return (
            <TableRow key={client.id} className="inzan-virtual-row cursor-pointer hover:bg-muted/40 transition-colors group" onPointerEnter={() => { if (isD1AdapterActive()) prefetchClientBundleD1(client.id); }} onClick={(e) => handleInteractiveRowClick(e, buildMemberProfileHref(client.id), () => setActiveClientId(client.id))} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); openHrefInNewTab(buildMemberProfileHref(client.id)); } }}>
              <TableCell className="pl-3 py-3 align-top" onClick={(e) => e.stopPropagation()}>
                <Checkbox
                  checked={selectedClientIds.includes(client.id)}
                  onCheckedChange={(checked) => handleSelectClient(client.id, !!checked)}
                />
              </TableCell>

              {/* Column 2: ID + Name + Phone */}
              <TableCell className="py-3 align-top">
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {(() => {
                      const prefCode = getPreferredMemberCode(client, isInzanTenant);
                      const resolvedAcct = String((client as any).accountNumber || (client as any).redgitsId || client.leadId || '').trim();
                      if (prefCode) {
                        return (
                          <span className="inline-flex items-center gap-1">
                            <span className="font-mono text-[11px] font-bold text-muted-foreground bg-muted/60 px-1.5 py-0.5 rounded">
                              #{prefCode}
                            </span>
                            {resolvedAcct && resolvedAcct !== String(prefCode).trim() && (
                              <span className="font-mono text-[10px] text-muted-foreground/80">
                                Acct #{resolvedAcct}
                              </span>
                            )}
                          </span>
                        );
                      }
                      if (resolvedAcct) {
                        return (
                          <span className="font-mono text-[10px] font-bold text-amber-600/80 bg-amber-500/10 px-1.5 py-0.5 rounded">
                            Acct #{resolvedAcct}
                          </span>
                        );
                      }
                      return null;
                    })()}
                    {(() => {
                      const codeMeta = getInzanMemberCodeMeta(getPreferredMemberCode(client, isInzanTenant) || client.barcode);
                      if (!codeMeta) return null;
                      return (
                        <Badge variant="outline" className={`text-[9px] font-bold px-1.5 py-0 h-4 ${codeMeta.badgeClass}`} title={codeMeta.label}>
                          {codeMeta.prefix} • {codeMeta.shortLabel}
                        </Badge>
                      );
                    })()}
                    {client.corporateCompanyName && (
                      <Badge variant="outline" className="text-[9px] font-bold px-1.5 py-0 h-4 bg-blue-500/15 text-blue-400 border-blue-500/30">
                        🏢 {client.corporateCompanyName}
                      </Badge>
                    )}
                    <a
                      href={buildMemberProfileHref(client.id)}
                      onClick={(e) => { e.stopPropagation(); handleSpaAnchorClick(e, () => setActiveClientId(client.id)); }}
                      className="font-bold text-sm text-foreground no-underline hover:underline"
                      title="Ctrl+Click to open in new tab"
                    >
                      {client.name}
                    </a>
                    {birthdayClientIds.has(client.id) && (
                      <Gift className="inline-block h-3.5 w-3.5 text-pink-500 shrink-0" />
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const shouldMaskPhone =
                            currentUser?.role === 'rep' &&
                            !isFrontDeskUser(currentUser) &&
                            !isSalesManagerUser(currentUser) &&
                            !can('members.view_contact_info') &&
                            client.assignedTo !== currentUser.id;
                          if (shouldMaskPhone) return;
                          openClickToCallModal({
                            clientId: client.id,
                            memberId: client.memberId,
                            name: client.name,
                            phone: client.phone,
                            backupPhone: client.backupPhone,
                            status: client.status,
                            branch: client.branch,
                            packageType: client.packageType,
                            source: client.source,
                          });
                        }}
                        className="inline-flex items-center text-blue-600 dark:text-blue-400 font-semibold hover:underline cursor-pointer"
                        title="Click to Call"
                      >
                        <Phone className="h-3 w-3 mr-1" />
                        {currentUser?.role === 'rep' &&
                        !isFrontDeskUser(currentUser) &&
                        !isSalesManagerUser(currentUser) &&
                        !can('members.view_contact_info') &&
                        client.assignedTo !== currentUser.id
                          ? '**********'
                          : client.phone}
                      </button>
                      {(client.source || (client as any).comeFromType || (client as any).referredByName || (client as any).invitedByName) && (
                        <SourceWithReferrerLink client={client} allClients={clients} compact />
                      )}
                      {client.latestInBody?.weight ? (
                        <a
                          href={buildMemberProfileSectionHref(client.id, 'inbody')}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSpaAnchorClick(e, () => {
                              if (typeof window !== 'undefined') {
                                const params = new URLSearchParams(window.location.search);
                                params.set('section', 'inbody');
                                window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`);
                              }
                              setActiveClientId(client.id);
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-bold text-cyan-600 dark:text-cyan-300 cursor-pointer no-underline"
                          title="Open InBody / Visbody-M60 Report (Ctrl+Click for new tab)"
                        >
                          InBody {client.latestInBody.inbodyScore ? `Score ${client.latestInBody.inbodyScore}` : `${client.latestInBody.weight}kg`}
                        </a>
                      ) : null}
                    </div>
                  </div>
                </div>
              </TableCell>

              {/* Column 3: Package + Category + Branch */}
              <TableCell className="py-3 align-top">
                <div className="flex flex-col gap-1 items-start">
                  <Badge
                    variant="outline"
                    className="text-xs font-semibold max-w-[200px] whitespace-normal break-words line-clamp-2 text-left leading-snug bg-muted/20"
                    title={effectivePkgName || undefined}
                  >
                    {effectivePkgName || t('leads.tabs.other')}
                  </Badge>
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4 font-medium">
                      {client.branch || t('leads.tabs.unassigned')}
                    </Badge>
                    <Badge variant="outline" className="font-bold text-[9px] uppercase bg-indigo-500/10 text-indigo-500 dark:text-indigo-400 border-indigo-500/20 px-1.5 py-0 h-4">
                      {getMemberCategory(client)}
                    </Badge>
                  </div>
                </div>
              </TableCell>

              {/* Column 4: Status + Sessions Remaining */}
              <TableCell className="py-3 align-top">
                <div className="flex flex-col gap-1 items-start">
                  {lifecycle.globalStatus === 'EXPIRING_SOON'
                    ? getStatusBadge('nearly expired')
                    : lifecycle.globalStatus === 'HOLD'
                    ? getStatusBadge('Hold')
                    : lifecycle.globalStatus === 'ACTIVE'
                    ? getStatusBadge('Active')
                    : getStatusBadge(client.status)}
                  <div>
                    {typeof client.sessionsRemaining === 'number' ? (
                      <Badge variant={client.sessionsRemaining < 0 ? 'destructive' : 'secondary'} className="text-[10px] px-1.5 py-0 h-4">
                        {client.sessionsRemaining} {t('common.left')}
                      </Badge>
                    ) : client.sessionsRemaining === 'unlimited' ? (
                      <Badge className="bg-emerald-500/15 text-emerald-600 border-emerald-200 border text-[10px] px-1.5 py-0 h-4">∞ Unlimited</Badge>
                    ) : client.sessionsRemaining === 'no attend' ? (
                      <Badge variant="outline" className="text-amber-600 border-amber-600 text-[10px] px-1.5 py-0 h-4">No Attend</Badge>
                    ) : null}
                  </div>
                </div>
              </TableCell>

              {/* Column 5: Expiry Date + Total Paid */}
              <TableCell className="py-3 align-top whitespace-nowrap">
                <div className="flex flex-col gap-0.5">
                  {effectiveExpiry ? (
                    <div className="flex items-center text-xs font-medium text-foreground">
                      <Calendar className="h-3 w-3 mr-1.5 text-muted-foreground shrink-0" />
                      {safeFormatDate(effectiveExpiry, 'MMM d, yyyy')}
                    </div>
                  ) : (
                    <span className="text-muted-foreground text-xs">{t('leads.tabs.unassigned')}</span>
                  )}
                  {canViewGlobalDashboard && (
                    <span className="text-xs font-extrabold text-green-600 dark:text-green-400">
                      {totalPaid.toLocaleString()} LE
                    </span>
                  )}
                </div>
              </TableCell>

              {/* Column 6: Last Comment / Call Note & Follow-Up Status */}
              <TableCell className="py-3 align-top max-w-[240px]">
                {latestNote.text ? (
                  <div className="flex flex-col gap-0.5" title={latestNote.text}>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Badge
                        variant="outline"
                        className={`text-[10px] px-1.5 py-0 h-4 font-semibold ${
                          (latestNote.outcome || '').toLowerCase().includes('not interested')
                            ? 'bg-red-500/10 text-red-600 border-red-500/30'
                            : (latestNote.outcome || '').toLowerCase().includes('interested')
                            ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30'
                            : 'bg-primary/10 text-primary border-primary/25'
                        }`}
                      >
                        {latestNote.outcome || (latestNote.source === 'comment' ? 'Comment' : 'Note')}
                      </Badge>
                      {latestNote.date && (
                        <span className="text-[10px] text-muted-foreground">
                          {safeFormatDate(latestNote.date, 'MMM d', '')}
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-medium text-foreground line-clamp-2 break-words">
                      {latestNote.text}
                    </span>
                    {(latestNote.author || latestNote.nextFollowUp) && (
                      <span className="text-[10px] text-muted-foreground truncate">
                        {[
                          latestNote.author ? `by ${latestNote.author}` : '',
                          latestNote.nextFollowUp ? `Next: ${safeFormatDate(latestNote.nextFollowUp, 'MMM d', '')}` : '',
                        ]
                          .filter(Boolean)
                          .join(' • ')}
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="text-xs text-muted-foreground italic">No comment logged</span>
                )}
                {canViewGlobalDashboard && client.assignedTo && client.assignedTo !== 'unassigned' && (
                  <div className="xl:hidden mt-1 text-[10px] text-muted-foreground truncate">
                    Rep: <span className="font-medium text-foreground/80">{assignableSalesReps.find((u) => u.id === client.assignedTo)?.name || assignableSalesReps.find((u) => u.id === client.assignedTo)?.email || client.assignedTo}</span>
                  </div>
                )}
              </TableCell>

              {/* Column 6: Sales Rep (xl+) */}
              {canViewGlobalDashboard && (
                <TableCell className="hidden xl:table-cell py-3 align-top" onClick={(e) => e.stopPropagation()}>
                  {(() => {
                    const isAssigned = isInzanTenant && Boolean(client.assignedTo && client.assignedTo !== 'unassigned');
                    const canReassign = isInzanTenant ? canReassignMemberSalesRep(currentUser) : true;
                    return (
                      <select
                        className="block h-8 w-[140px] rounded-md border border-input bg-background px-2.5 py-1 text-xs ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
                        value={client.assignedTo || 'unassigned'}
                        disabled={isAssigned && !canReassign}
                        title={isAssigned && !canReassign ? 'Locked: Only the Sales Manager can change an assigned sales rep.' : undefined}
                        onChange={(e) => updateClient(client.id, { assignedTo: e.target.value === 'unassigned' ? '' : e.target.value })}
                      >
                        <option value="unassigned">{t('leads.tabs.unassigned')}</option>
                        {assignableSalesReps.filter(u => u.status !== 'nonworking' || u.id === client.assignedTo).map(rep => (
                          <option key={rep.id} value={rep.id}>{rep.name || rep.email || 'Unknown User'}</option>
                        ))}
                      </select>
                    );
                  })()}
                </TableCell>
              )}

              {/* Column 7: Actions */}
              <TableCell className="text-right pr-4 py-3 align-top whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-end gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-green-500 hover:bg-green-50 hover:text-green-600"
                    onClick={() => setWhatsAppClient(client)}
                    title="Send WhatsApp"
                  >
                    <MessageCircle className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-blue-600 hover:bg-blue-50 hover:text-blue-700" title="Generate Contract" onClick={() => {
                    const clientPayments = payments.filter(p => p.clientId === client.id && !p.deleted_at && (!p.status || p.status === 'paid'));
                    const latestPayment = clientPayments.length > 0
                      ? clientPayments.sort((a, b) => (toValidDate(b.date)?.getTime() || 0) - (toValidDate(a.date)?.getTime() || 0))[0]
                      : null;
                    void import('./utils/pdfGenerator').then(({ generateClientContract }) =>
                      generateClientContract(client, { payment: latestPayment || undefined, printedBy: currentUser?.name })
                    );
                  }}>
                    <FileText className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-sky-500 hover:bg-sky-500/10"
                    title="Copy WhatsApp Package Contract & Cancellation Policy (EN/AR)"
                    onClick={async () => {
                      const activePkg = (client.packages || []).find((p: any) => p.status === 'Active' && !p.isWrongEntry);
                      const msg = buildWhatsAppPackageContractMessage({
                        clubName: branding.companyName || 'INZAN Athletics',
                        memberName: client.name || 'Member',
                        packageName: activePkg?.packageName || client.packageType || 'Membership',
                        totalSessions: activePkg?.sessionsTotal ?? client.sessionsRemaining,
                        coachName: (activePkg as any)?.coachName || (activePkg as any)?.trainerName || client.assignedCoachName,
                        startDate: activePkg?.startDate || client.startDate,
                        expiryDate: activePkg?.endDate || client.membershipExpiry,
                        amountPaid: (activePkg as any)?.amountPaid,
                        remainingBalance: (activePkg as any)?.remainingBalance,
                      });
                      try {
                        await navigator.clipboard.writeText(msg);
                        toast.success('Copied bilingual Package Contract & Policy!');
                      } catch {
                        toast.error('Could not copy contract text');
                      }
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                  <BlacklistQuickButton client={client} compact />
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 px-2.5 text-xs font-semibold"
                    onClick={() => setActiveClientId(client.id)}
                  >
                    {t('common.manage')}
                  </Button>
                  {canDeleteRecords && (
                    <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => handleDeleteClient(client.id)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </TableCell>
            </TableRow>
            );
          })}
        </TableBody>
      </Table>
      </div>
    </div>
    );
  };

  const memoizedClientTable = React.useMemo(
    () => (isProfileOpen ? null : renderClientTable(paginatedMembers)),
    [
      isProfileOpen,
      paginatedMembers,
      selectedClientIds,
      resolvedSimpleMode,
      forceFullTableInSimple,
      activeTab,
      canDeleteRecords,
      availableCoaches,
      isBulkAssigningCoach,
      birthdayClientIds,
      sharedPhoneCounts,
      totalPaidByClientId,
      users,
      isInzanTenant,
      t,
    ]
  );

  return (
    <div className={activeClient ? 'h-full w-full' : 'space-y-4'}>
      {!activeClient && (
        <>
          <div className={isInzanTenant ? 'rounded-2xl border border-border/80 bg-card p-5 sm:p-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4' : 'flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4'}>
        <div>
          {isInzanTenant && (
            <p className="inzan-eyebrow text-muted-foreground mb-1">[ INZAN ATHLETICS · MEMBERS ]</p>
          )}
          <h2 className={isInzanTenant ? 'inzan-display text-xl sm:text-2xl tracking-tight' : 'text-2xl font-bold tracking-tight'}>
            {t('members.title')}
          </h2>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-xs text-muted-foreground font-semibold">
            <span className="text-muted-foreground/80">
              Loaded Members ({maleCount + femaleCount + otherGenderCount}):
            </span>
            <span className="flex items-center gap-1">Male: <strong className="text-foreground">{maleCount}</strong></span>
            <span className="flex items-center gap-1">Female: <strong className="text-foreground">{femaleCount}</strong></span>
            {otherGenderCount > 0 && <span className="flex items-center gap-1">Other: <strong className="text-foreground">{otherGenderCount}</strong></span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5 w-full sm:w-auto">
          {/* Primary Action: Add Member (Unified Single-Mode Enrollment on INZAN) */}
          <Dialog open={isNewMemberOpen} onOpenChange={setIsNewMemberOpen}>
            <DialogTrigger
              render={
                <Button
                  size="sm"
                  className={
                    isInzanTenant
                      ? 'h-12 px-6 rounded-2xl text-sm font-extrabold shadow-sm bg-foreground text-background hover:opacity-90 gap-2'
                      : 'font-semibold shadow-sm'
                  }
                />
              }
            >
              <Plus className={isInzanTenant ? 'h-4 w-4' : 'mr-1.5 h-4 w-4'} /> {t('members.add_member')}
            </DialogTrigger>

          {isInzanTenant ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowMemberTools((v) => !v)}
                className="h-12 px-4 rounded-2xl text-sm font-bold gap-2"
                aria-expanded={showMemberTools}
              >
                <Filter className="h-4 w-4" />
                <span>{showMemberTools ? 'Hide Tools' : 'More Tools'}</span>
              </Button>
              {showMemberTools && (
                <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto bg-muted/40 p-1.5 rounded-2xl border border-border/60">
                  <Button variant="outline" size="sm" className="h-10 rounded-xl font-bold" onClick={exportToCSV}>
                    <Download className="mr-1.5 h-4 w-4" />
                    {t('leads.export_csv')}
                  </Button>
                  <React.Suspense fallback={null}>
                    <ImportData type="Active" />
                  </React.Suspense>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-10 rounded-xl text-xs font-bold text-muted-foreground hover:text-foreground"
                    onClick={() => setIsRecalculateConfirmOpen(true)}
                    disabled={isRecalculating}
                    title={t('members.recalculate_expiry')}
                  >
                    <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${isRecalculating ? 'animate-spin' : ''}`} />
                    <span className="hidden sm:inline">{t('members.recalculate_expiry')}</span>
                    <span className="sm:hidden">Recalc</span>
                  </Button>
                  <React.Suspense fallback={null}>
                    <ImportHistory />
                    {isManagerOrSama && (
                      <>
                        <ResyncAssignments clients={clients} users={users} currentUser={currentUser} />
                        <ResyncPayments clients={clients} users={users} />
                      </>
                    )}
                  </React.Suspense>
                </div>
              )}
            </>
          ) : (
            <>
              {/* Export & Import Tools */}
              <div className="flex items-center gap-1.5">
                <Button variant="outline" size="sm" onClick={exportToCSV}>
                  <Download className="mr-1.5 h-4 w-4" />
                  {t('leads.export_csv')}
                </Button>
                <React.Suspense fallback={null}>
                  <ImportData type="Active" />
                </React.Suspense>
              </div>

              {/* Data Maintenance & Sync Toolbar */}
              <div className="flex flex-wrap items-center gap-1 w-full sm:w-auto bg-muted/40 p-1 rounded-xl border border-border/50">
                <Button 
                  variant="ghost" 
                  size="sm" 
                  className="h-8 text-xs font-medium text-muted-foreground hover:text-foreground"
                  onClick={() => setIsRecalculateConfirmOpen(true)}
                  disabled={isRecalculating}
                  title={t('members.recalculate_expiry')}
                >
                  <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${isRecalculating ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">{t('members.recalculate_expiry')}</span>
                  <span className="sm:hidden">Recalc</span>
                </Button>
                <React.Suspense fallback={null}>
                  <ImportHistory />
                  {isManagerOrSama && (
                    <>
                      <ResyncAssignments clients={clients} users={users} currentUser={currentUser} />
                      <ResyncPayments clients={clients} users={users} />
                    </>
                  )}
                </React.Suspense>
              </div>
            </>
          )}
          <DialogContent className="!w-full !max-w-[1200px] max-h-[90vh] overflow-hidden flex flex-col p-0 border-none shadow-2xl rounded-3xl bg-background/95 backdrop-blur-xl">
            <DialogHeader className="p-10 pb-6 bg-muted/30 border-b">
              <DialogTitle className="text-3xl font-extrabold tracking-tight flex items-center gap-3">
                <UserPlus className="h-8 w-8 text-primary" />
                {t('members.add_member')}
              </DialogTitle>
            </DialogHeader>
            <div className="flex-1 overflow-y-auto p-10 pt-8 custom-scrollbar">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-8">
                <div className="md:col-span-2 bg-primary/5 border border-primary/20 rounded-2xl p-4 text-xs text-muted-foreground flex items-start gap-3">
                  <UserPlus className="h-5 w-5 text-primary shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-semibold text-foreground text-sm">New Member Enrollment & Access Guide</div>
                    <div>Registering a new member assigns an authoritative Member ID and generates a digital QR check-in badge. If an initial package is selected, the financial transaction and service entitlements are generated atomically, unlocking mobile portal access immediately.</div>
                  </div>
                  <div className="ml-auto shrink-0 text-right rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2">
                    <div className="text-[10px] font-bold uppercase tracking-widest text-emerald-600 dark:text-emerald-300">New Member ID</div>
                    <div className="font-mono text-2xl font-extrabold text-foreground leading-tight">
                      {predictedMemberId
                        ? (/^[A-Za-z]/.test(predictedMemberId) ? predictedMemberId : `#${predictedMemberId}`)
                        : '…'}
                    </div>
                    <div className="text-[10px] text-muted-foreground">Changes with account type / package</div>
                  </div>
                </div>

                <div className="space-y-3">
                  <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('leads.table.name')}</Label>
                  <Input 
                    placeholder={t('members.search_placeholder')} 
                    className="h-14 rounded-2xl bg-background dark:bg-background/50 focus-visible:ring-primary border-input dark:border-white/10 shadow-xs transition-all px-5 text-lg"
                    value={newMemberName} 
                    onChange={(e) => setNewMemberName(e.target.value)} 
                  />
                </div>
                <div className="space-y-3">
                  <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('leads.table.phone')}</Label>
                  <PhoneInput 
                    size="lg"
                    value={newMemberPhone} 
                    onChange={(val) => setNewMemberPhone(val)} 
                  />
                  <DuplicateMemberBanner
                    phone={newMemberPhone}
                    nationalId={newMemberNationalId}
                    name={newMemberName}
                    clients={allClients || clients}
                    mode="member"
                    overrideMode="shared_number"
                    overrideReason={newMemberSharedPhoneReason}
                    onOverrideReasonChange={setNewMemberSharedPhoneReason}
                    sharedNumberConfirmed={newMemberSharedPhoneConfirmed}
                    onSharedNumberConfirmedChange={setNewMemberSharedPhoneConfirmed}
                    onMatchesChange={setNewMemberDupMatches}
                    onOpenExisting={(existingId) => {
                      setIsNewMemberOpen(false);
                      setActiveClientId(existingId);
                    }}
                  />
                </div>
                <div className="space-y-3">
                  <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('leads.branch')}</Label>
                  <Select value={newMemberBranch} onValueChange={(v) => setNewMemberBranch(v || '')}>
                    <SelectTrigger className="h-14 rounded-2xl bg-background dark:bg-background/50 border-input dark:border-white/10 shadow-xs px-5 text-lg">
                      <SelectValue placeholder={t('leads.branch')} />
                    </SelectTrigger>
                    <SelectContent className="rounded-2xl border border-border dark:border-white/10 shadow-2xl">
                      {branches.map(b => (
                        <SelectItem key={b} value={b} className="rounded-xl py-3 px-4">{b}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-3">
                  <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('leads.assigned_to')}</Label>
                  <Select value={newMemberAssignedTo || 'unassigned'} onValueChange={(v) => setNewMemberAssignedTo(v === 'unassigned' ? '' : (v || ''))}>
                    <SelectTrigger className="h-14 rounded-2xl bg-background dark:bg-background/50 border-input dark:border-white/10 shadow-xs px-5 text-lg">
                      <SelectValue placeholder={t('leads.assigned_to')}>
                        {newMemberAssignedTo
                          ? (users.find(u => u.id === newMemberAssignedTo)?.name || users.find(u => u.id === newMemberAssignedTo)?.email || newMemberAssignedTo)
                          : t('leads.tabs.unassigned')}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent className="rounded-2xl border border-border dark:border-white/10 shadow-2xl">
                      <SelectItem value="unassigned" className="rounded-xl py-3 px-4">{t('leads.tabs.unassigned')}</SelectItem>
                      {users.filter(u => isAssignableSalesUser(u) && (u.status !== 'nonworking' || u.id === newMemberAssignedTo)).map(rep => (
                        <SelectItem key={rep.id} value={rep.id} className="rounded-xl py-3 px-4">{rep.name || rep.email}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-3">
                  <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">Gender</Label>
                  <Select value={newMemberGender} onValueChange={(v: any) => setNewMemberGender(v)}>
                    <SelectTrigger className="h-14 rounded-2xl bg-background dark:bg-background/50 border-input dark:border-white/10 shadow-xs px-5 text-lg">
                      <SelectValue placeholder="Select Gender" />
                    </SelectTrigger>
                    <SelectContent className="rounded-2xl border border-border dark:border-white/10 shadow-2xl">
                      <SelectItem value="Male" className="rounded-xl py-3 px-4">Male</SelectItem>
                      <SelectItem value="Female" className="rounded-xl py-3 px-4">Female</SelectItem>
                      <SelectItem value="Other" className="rounded-xl py-3 px-4">Other</SelectItem>
                      <SelectItem value="Prefer not to say" className="rounded-xl py-3 px-4">Prefer not to say</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-3">
                  <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">Member Category</Label>
                  <Select value={newMemberCategory} onValueChange={(v: any) => setNewMemberCategory(v)}>
                    <SelectTrigger className="h-14 rounded-2xl bg-background dark:bg-background/50 border-input dark:border-white/10 shadow-xs px-5 text-lg">
                      <SelectValue placeholder="Select Category" />
                    </SelectTrigger>
                    <SelectContent className="rounded-2xl border border-border dark:border-white/10 shadow-2xl">
                      {MEMBER_CATEGORIES.map((cat) => (
                        <SelectItem key={cat} value={cat} className="rounded-xl py-3 px-4">{cat}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {isInzanTenant && (
                  <div className="space-y-3">
                    <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">Account Type (Optional — Auto From Package)</Label>
                    <Select
                      value={newMemberCodePrefix || 'standard'}
                      onValueChange={(v: any) => {
                        const nextPfx = (v === 'standard' ? '' : v) as '' | 'Q' | 'O' | 'C' | 'P';
                        setNewMemberCodePrefix(nextPfx);
                        setOverrideAccountPkgFilter(false);
                        if (nextPfx === 'O' && newMemberCategory === 'Adults') {
                          setNewMemberCategory('Junior Only');
                        }
                        if (enrollPackageName && isInzanTenant) {
                          const matchedPkg = dedupedVisiblePackages.find((p) => p.name === enrollPackageName);
                          if (matchedPkg) {
                            const forcedPfx = isPrimaryGymMembershipPackage(matchedPkg) && nextPfx !== 'P' ? null : (nextPfx || inferRecommendedAccountPrefix(matchedPkg));
                            const resolved = resolveInzanPackagePrice(matchedPkg, null, {
                              forcedPrefix: forcedPfx || null,
                            });
                            setEnrollAmount(String(resolved.effectivePrice));
                          }
                        }
                      }}
                    >
                      <SelectTrigger className="h-14 rounded-2xl bg-background dark:bg-background/50 border-input dark:border-white/10 shadow-xs px-5 text-base">
                        <SelectValue placeholder="Account Type" />
                      </SelectTrigger>
                      <SelectContent className="rounded-2xl border border-border dark:border-white/10 shadow-2xl">
                        <SelectItem value="standard" className="rounded-xl py-3 px-4">Auto (From Selected Package — Recommended)</SelectItem>
                        <SelectItem value="Q" className="rounded-xl py-3 px-4">SGF / Outsider (Auto Q-ID · Soft filter)</SelectItem>
                        <SelectItem value="O" className="rounded-xl py-3 px-4">PT Youth / Kids (Auto O-ID · Soft filter)</SelectItem>
                        <SelectItem value="C" className="rounded-xl py-3 px-4">Cure Clinic Physio (Auto C-ID · Soft filter)</SelectItem>
                        <SelectItem value="P" className="rounded-xl py-3 px-4">Partner / Owner Family (Auto P-ID)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <div className="space-y-3">
                  <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">Referred By (Optional)</Label>
                  {(() => {
                    const referredMatches = referredByDropdownOpen && newMemberReferredBy.trim()
                      ? rankClientsForPicker(allClients || clients, newMemberReferredBy, 8)
                      : [];
                    return (
                      <div className="relative">
                        <Input
                          placeholder="Referring member #ID, name, or phone"
                          value={newMemberReferredBy}
                          onChange={(e) => {
                            setNewMemberReferredBy(e.target.value);
                            setReferredByDropdownOpen(true);
                          }}
                          onFocus={() => setReferredByDropdownOpen(true)}
                          onBlur={() => setTimeout(() => setReferredByDropdownOpen(false), 150)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              const m = referredMatches[0]?.client;
                              if (m) {
                                e.preventDefault();
                                setNewMemberReferredBy(`${m.name}${m.memberId ? ` (#${m.memberId})` : ''}`);
                                setReferredByDropdownOpen(false);
                              }
                            } else if (e.key === 'Escape') {
                              setReferredByDropdownOpen(false);
                            }
                          }}
                          className="h-14 rounded-2xl bg-background dark:bg-background/50 border-input dark:border-white/10 shadow-xs px-5 text-base"
                        />
                        {referredMatches.length > 0 && (
                          <div className="absolute z-50 mt-1 w-full rounded-xl border border-border bg-popover shadow-xl max-h-52 overflow-y-auto divide-y divide-border/50">
                            {referredMatches.map(({ client: m, exact, matchReason }) => {
                              const isExactId = exact && matchReason.toLowerCase().includes('id');
                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  onMouseDown={() => {
                                    setNewMemberReferredBy(`${m.name}${m.memberId ? ` (#${m.memberId})` : ''}`);
                                    setReferredByDropdownOpen(false);
                                  }}
                                  className="w-full px-3.5 py-2.5 text-left hover:bg-muted/60 transition-colors flex items-center justify-between gap-2 text-xs"
                                >
                                  <span className="font-semibold text-foreground truncate">{m.name}</span>
                                  <span className="flex items-center gap-1.5 shrink-0">
                                    {m.memberId && (
                                      <span className={`font-mono px-1.5 py-0.5 rounded border text-[10px] ${isExactId ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40 font-bold' : 'bg-muted text-muted-foreground border-border'}`}>
                                        #{m.memberId}
                                      </span>
                                    )}
                                    {m.phone && <span className="text-[10px] text-muted-foreground">{m.phone}</span>}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>

              {isInzanTenant && (
                <div className="mt-6">
                  <PosOptionalExtrasDrawer
                    title="Optional: National ID & Document Scan"
                    clickHint="Click here to add National ID or Passport scan"
                    icon={<FileText className="h-5 w-5" />}
                    isActive={Boolean(newMemberNationalId.trim() || newMemberIdScanUrl)}
                    badges={[
                      ...(newMemberNationalId.trim()
                        ? [{ label: 'National ID Added', tone: 'emerald' as const }]
                        : []),
                      ...(newMemberIdScanUrl
                        ? [{ label: 'ID Scan Attached', tone: 'primary' as const }]
                        : []),
                    ]}
                  >
                    <NationalIdVerificationControl
                      client={null}
                      nationalId={newMemberNationalId}
                      onNationalIdChange={setNewMemberNationalId}
                      scanUrl={newMemberIdScanUrl}
                      onScanUrlChange={setNewMemberIdScanUrl}
                      idPrefix="new-member-natid"
                      required={false}
                      requireIdNumber={false}
                    />
                  </PosOptionalExtrasDrawer>
                </div>
              )}

              <div className="mt-6 p-5 rounded-2xl border border-dashed border-muted-foreground/30 bg-muted/10 space-y-3">
                <label className="flex items-start gap-4 cursor-pointer">
                  <Checkbox
                    checked={newMemberLinked}
                    onCheckedChange={(checked) => setNewMemberLinked(!!checked)}
                    className="mt-0.5 h-5 w-5"
                  />
                  <div>
                    <p className="text-sm font-semibold">{t('members.linked_family_account')}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {t('members.linked_family_desc')}
                    </p>
                  </div>
                </label>
                {matchingFamilyByPhone.length > 0 && (
                  <div
                    className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                      exactSameNamePhoneMatch
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    }`}
                  >
                    <div className="font-bold">
                      {exactSameNamePhoneMatch
                        ? `Duplicate name & phone matched: ${exactSameNamePhoneMatch.name}${getPreferredMemberCode(exactSameNamePhoneMatch) ? ` (#${getPreferredMemberCode(exactSameNamePhoneMatch)})` : ''}`
                        : `Shared phone detected (${matchingFamilyByPhone.length}) — will auto-link as Linked Family Account on save:`}
                    </div>
                    {!exactSameNamePhoneMatch && (
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {matchingFamilyByPhone.slice(0, 5).map((fm) => {
                          const code = getPreferredMemberCode(fm);
                          return (
                            <span
                              key={fm.id}
                              className="inline-flex items-center rounded-md border border-emerald-500/30 bg-background/60 px-2 py-0.5 text-[11px] font-medium text-foreground"
                            >
                              {fm.name}{code ? ` (#${code})` : ''}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="mt-6 p-5 sm:p-6 rounded-2xl border-2 border-emerald-500/30 bg-emerald-500/5 space-y-4">
                <label className="flex items-center gap-3.5 cursor-pointer min-h-[48px]">
                  <Checkbox
                    checked={enrollInPackage}
                    onCheckedChange={(checked) => setEnrollInPackage(!!checked)}
                    className="h-6 w-6 data-[state=checked]:bg-emerald-600 data-[state=checked]:border-emerald-600"
                  />
                  <div>
                    <p className="text-base font-extrabold text-emerald-950 dark:text-emerald-300">
                      {isInzanTenant
                        ? 'Click Here to Choose a Package & Record Payment Today'
                        : 'Enroll in Package & Record Initial Payment (Walk-In / Direct Purchase)'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Automatically assigns the membership or package, records payment in financials, and awards loyalty points.
                    </p>
                  </div>
                </label>

                {enrollInPackage && (isInzanTenant ? (() => {
                  const enrollPkgObj = packages.find((p) => p.name === enrollPackageName);
                  const isEnrollSgf = isSgfAcademyPackageName(enrollPackageName, enrollPkgObj?.category);
                  const isEnrollPt = !isEnrollSgf && isPtPackageSelection(enrollPackageName);
                  const showEnrollCoachStep = Boolean(enrollPackageName && (isEnrollSgf || isEnrollPt));
                  const enrollPool = isEnrollSgf ? sgfInstructors : availableCoaches;
                  const enrollGrossNum = enrollAmount
                    ? Number(enrollAmount)
                    : (enrollPkgObj?.price || 0);
                  const enrollCalc = calculatePricing({
                    grossAmount: enrollGrossNum,
                    discountType: enrollPricing.discountType,
                    discountValue: enrollPricing.discountValue ? Number(enrollPricing.discountValue) : undefined,
                    amountPaid: enrollPricing.amountPaid ? Number(enrollPricing.amountPaid) : undefined,
                    discountReasonText: enrollPricing.discountReasonText || enrollPricing.discountExplanation,
                  });
                  const activeEnrollTenders: PaymentTenderLeg[] =
                    enrollTenders.length >= 2
                      ? enrollTenders
                      : [
                          {
                            method: (enrollTenders[0]?.method || enrollPaymentMethod || 'Cash') as any,
                            amount: enrollCalc.amountPaid,
                            ...(enrollTenders[0]?.instapayRef || enrollInstapayRef
                              ? { instapayRef: enrollTenders[0]?.instapayRef || enrollInstapayRef }
                              : {}),
                          },
                        ];
                  const selectedCorpObj = corporateCompanies.find((c) => c.id === newMemberCorporateId) || null;
                  const enrollDiscBadge = formatActiveDiscountBadge({
                    discountType: enrollPricing.discountType,
                    discountValue: enrollPricing.discountValue,
                    discountAmount: enrollCalc.discountAmount,
                    corporateName: selectedCorpObj ? (selectedCorpObj.code || selectedCorpObj.name) : null,
                  });
                  const todayStr = format(new Date(), 'yyyy-MM-dd');
                  const updateEnrollPaidNow = (nextPaid: number) => {
                    const clamped = Math.max(0, Math.min(enrollCalc.netAmount, Math.round(nextPaid * 100) / 100));
                    setEnrollPricing((prev) => ({
                      ...prev,
                      amountPaid: String(clamped),
                      allowPartialPayment: clamped < enrollCalc.netAmount,
                    }));
                    if (enrollTenders.length < 2) {
                      setEnrollTenders((prev) => [
                        {
                          method: (prev[0]?.method || enrollPaymentMethod || 'Cash') as any,
                          amount: clamped,
                          ...(prev[0]?.instapayRef ? { instapayRef: prev[0].instapayRef } : {}),
                        },
                      ]);
                    }
                  };

                  return (
                    <div className="pt-4 border-t border-emerald-500/20 space-y-4">
                      <DadProofStepCard
                        stepNumber={1}
                        title="Step 1: Choose Package & Start Date"
                        subtitle="Pick the member's package below — price and expiry calculate automatically"
                      >
                        <div className="space-y-3">
                          {newMemberCodePrefix && (
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span
                                className={`px-2.5 py-1 rounded-full font-bold border ${
                                  overrideAccountPkgFilter
                                    ? 'border-border text-muted-foreground bg-muted/40'
                                    : 'border-emerald-500/40 text-emerald-600 dark:text-emerald-300 bg-emerald-500/10'
                                }`}
                              >
                                {overrideAccountPkgFilter
                                  ? `Showing all packages (${dedupedVisiblePackages.length})`
                                  : `Filtered for ${getAccountTypeFilterLabel(newMemberCodePrefix)} (${enrollCandidatePackages.length})`}
                              </span>
                              <button
                                type="button"
                                onClick={() => setOverrideAccountPkgFilter((v) => !v)}
                                className="font-bold text-primary hover:underline cursor-pointer"
                              >
                                {overrideAccountPkgFilter ? 'Apply account filter' : 'Show all packages'}
                              </button>
                            </div>
                          )}

                          <CascadingPackageSelector
                            compact
                            packages={enrollCandidatePackages}
                            accountTypeHint={newMemberCodePrefix}
                            selectedPackageName={enrollPackageName}
                            initialCategory={newMemberCodePrefix === 'O' ? 'Junior Only' : (newMemberCategory || 'Adults')}
                            initialBranch={newMemberBranch || 'All Branches'}
                            branches={branches}
                            onPackageSelect={(pkg) => {
                              if (pkg) {
                                setEnrollPackageName(pkg.name);
                                const effectivePreviewPrefix =
                                  isPrimaryGymMembershipPackage(pkg) && newMemberCodePrefix !== 'P'
                                    ? null
                                    : (newMemberCodePrefix || inferRecommendedAccountPrefix(pkg));
                                const resolved = resolveInzanPackagePrice(pkg, null, {
                                  forcedPrefix: effectivePreviewPrefix || null,
                                });
                                setEnrollAmount(String(resolved.effectivePrice));
                              } else {
                                setEnrollPackageName('');
                              }
                            }}
                          />

                          {enrollPackageName && (() => {
                            const selPkg = dedupedVisiblePackages.find((p) => p.name === enrollPackageName);
                            if (!selPkg) return null;
                            const previewPrefix =
                              isPrimaryGymMembershipPackage(selPkg) && newMemberCodePrefix !== 'P'
                                ? ''
                                : (newMemberCodePrefix || inferRecommendedAccountPrefix(selPkg) || '');
                            const autoIdLabel =
                              previewPrefix === 'Q'
                                ? 'Auto-ID: Q-ID (SGF / Outsider · Outsider Rate)'
                                : previewPrefix === 'O'
                                  ? 'Auto-ID: O-ID (PT Youth / Kids)'
                                  : previewPrefix === 'C'
                                    ? 'Auto-ID: C-ID (Cure Clinic Physio)'
                                    : previewPrefix === 'P'
                                      ? 'Auto-ID: P-ID (Partner / Owner Family)'
                                      : 'Auto-ID: Regular Numeric #ID (Full Gym Member)';
                            return (
                              <div className="inline-flex flex-wrap items-center gap-1.5 px-3 py-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
                                {predictedMemberId && (
                                  <span className="font-mono bg-emerald-500/20 px-2 py-0.5 rounded-full text-emerald-800 dark:text-emerald-200">
                                    Predicted ID: {previewPrefix ? predictedMemberId : `#${predictedMemberId}`}
                                  </span>
                                )}
                                <span>{autoIdLabel}</span>
                              </div>
                            );
                          })()}

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                            <div className="space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                                  Start Date
                                </Label>
                                <button
                                  type="button"
                                  onClick={() => setEnrollStartDate(todayStr)}
                                  className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                                    enrollStartDate === todayStr
                                      ? 'bg-emerald-600 text-white border-emerald-600'
                                      : 'bg-background text-muted-foreground border-border hover:text-foreground'
                                  }`}
                                >
                                  Start Today
                                </button>
                              </div>
                              <Input
                                type="date"
                                className="h-12 rounded-xl bg-background font-semibold"
                                value={enrollStartDate}
                                onChange={(e) => setEnrollStartDate(e.target.value)}
                              />
                            </div>

                            <div className="space-y-2">
                              <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                                Package Price (LE)
                              </Label>
                              <Input
                                type="number"
                                placeholder="Amount in LE"
                                className="h-12 rounded-xl bg-background font-mono font-black text-base"
                                value={enrollAmount}
                                onChange={(e) => setEnrollAmount(e.target.value)}
                              />
                            </div>
                          </div>
                        </div>
                      </DadProofStepCard>

                      {showEnrollCoachStep && (
                        <DadProofStepCard
                          stepNumber={2}
                          accent={isEnrollSgf ? 'amber' : 'default'}
                          title={
                            isEnrollSgf
                              ? 'Step 2: Choose SGF Instructor (Required) *'
                              : 'Step 2: Choose Assigned Coach (PT)'
                          }
                          subtitle={
                            isEnrollSgf
                              ? 'Required for SGF Academy packages — showing SGF instructors only'
                              : 'Select the INZAN PT coach assigned to this member'
                          }
                          rightSlot={
                            isEnrollSgf ? (
                              <Badge variant="outline" className="text-xs font-bold border-amber-500/50 text-amber-600 dark:text-amber-300">
                                SGF Academy Only
                              </Badge>
                            ) : undefined
                          }
                        >
                          <Select
                            value={enrollCoachName || 'unassigned'}
                            onValueChange={(val) => setEnrollCoachName(val === 'unassigned' ? '' : (val || ''))}
                          >
                            <SelectTrigger className="h-12 rounded-xl bg-background text-base font-bold">
                              <SelectValue
                                placeholder={isEnrollSgf ? 'Click here to select SGF Instructor *' : 'Click here to select Coach'}
                              >
                                {enrollCoachName && enrollCoachName !== 'unassigned'
                                  ? enrollCoachName
                                  : isEnrollSgf
                                    ? 'Click here to select SGF Instructor *'
                                    : 'Click here to select Coach (optional)'}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {!isEnrollSgf && <SelectItem value="unassigned">None / Unassigned</SelectItem>}
                              {enrollPool.map((c) => (
                                <SelectItem key={c.id} value={c.name} className="py-2.5 text-sm font-semibold">
                                  {c.name}
                                  {!isEnrollSgf && c.branch ? ` (${c.branch})` : ''}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </DadProofStepCard>
                      )}

                      <DadProofStepCard
                        stepNumber={showEnrollCoachStep ? 3 : 2}
                        title={`Step ${showEnrollCoachStep ? 3 : 2}: Enter Paid Amount & Payment Method`}
                        subtitle="Tap Paid in Full or 50% Deposit, then tap Cash, Visa, or InstaPay"
                      >
                        <DadProofPaymentSummaryAndMethods
                          grossAmount={enrollGrossNum}
                          netAmount={enrollCalc.netAmount}
                          discountAmount={enrollCalc.discountAmount}
                          paidNow={enrollCalc.amountPaid}
                          paidInputValue={enrollPricing.amountPaid === '' ? enrollCalc.netAmount : enrollPricing.amountPaid}
                          remainingBalance={enrollCalc.remainingBalance}
                          onPaidNowChange={updateEnrollPaidNow}
                          tenders={activeEnrollTenders}
                          onTendersChange={(nextLegs) => {
                            setEnrollTenders(nextLegs);
                            setEnrollPaymentMethod(nextLegs[0]?.method || 'Cash');
                            setEnrollInstapayRef(nextLegs.find((l) => l.method === 'Instapay')?.instapayRef || '');
                          }}
                          installmentCount={enrollInstallmentCount}
                          onInstallmentCountChange={setEnrollInstallmentCount}
                          firstInstallmentDueDate={enrollFirstDueDate}
                          onFirstInstallmentDueDateChange={setEnrollFirstDueDate}
                          showInstallments
                          sessionsLabel={
                            enrollPkgObj
                              ? enrollPkgObj.sessions === 0
                                ? 'Unlimited'
                                : String(enrollPkgObj.sessions)
                              : undefined
                          }
                          endDateLabel={
                            enrollPkgObj && enrollStartDate
                              ? safeFormatDate(safeAddDays(enrollStartDate, enrollPkgObj.expiryDays), 'dd MMM yyyy')
                              : undefined
                          }
                          paidInputId="enroll-dad-paid-input"
                        />
                      </DadProofStepCard>

                      <PosOptionalExtrasDrawer
                        title="Need a Discount or Corporate Deal? Click here"
                        clickHint="Click here to apply Percentage / Fixed Discount or Corporate Partner deal"
                        icon={<Tag className="h-5 w-5" />}
                        isActive={Boolean(
                          (enrollPricing.discountType && enrollPricing.discountType !== 'none') ||
                          newMemberCorporateId
                        )}
                        badges={enrollDiscBadge ? [{ label: enrollDiscBadge, tone: 'amber' }] : []}
                      >
                        <CorporateDealSelector
                          companies={corporateCompanies}
                          selectedCompanyId={newMemberCorporateId}
                          onSelectCompany={(comp) => {
                            setNewMemberCorporateId(comp?.id || '');
                            applyCorporateDealToPricing(comp, setEnrollPricing);
                          }}
                          onOpenManager={() => setIsCorporateManagerOpen(true)}
                        />
                        <PricingDiscountControls
                          grossAmount={enrollGrossNum}
                          value={enrollPricing}
                          onChange={setEnrollPricing}
                          canApplyDiscount={canApplyDiscount}
                          showAmountPaid={false}
                          showReason
                          idPrefix="enroll"
                        />
                      </PosOptionalExtrasDrawer>

                      <PosOptionalExtrasDrawer
                        title="Receipt Number & Registration Notes (Optional)"
                        clickHint="Click here to add paper receipt serial # or internal note"
                        icon={<FileText className="h-5 w-5" />}
                        isActive={Boolean(enrollReceiptSerial.trim() || enrollNotes.trim())}
                        badges={[
                          ...(enrollReceiptSerial.trim()
                            ? [{ label: `Receipt: ${enrollReceiptSerial.trim()}`, tone: 'primary' as const }]
                            : []),
                          ...(enrollNotes.trim()
                            ? [{ label: 'Note Added', tone: 'muted' as const }]
                            : []),
                        ]}
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                              Receipt Number / Serial (Optional)
                            </Label>
                            <Input
                              placeholder="e.g. REC-1049"
                              className="h-12 rounded-xl bg-background"
                              value={enrollReceiptSerial}
                              onChange={(e) => setEnrollReceiptSerial(e.target.value)}
                            />
                          </div>
                          <div className="space-y-2">
                            <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                              Notes (Optional)
                            </Label>
                            <Input
                              placeholder="Registration notes..."
                              className="h-12 rounded-xl bg-background"
                              value={enrollNotes}
                              onChange={(e) => setEnrollNotes(e.target.value)}
                            />
                          </div>
                        </div>
                      </PosOptionalExtrasDrawer>
                    </div>
                  );
                })() : (
                  <div className="pt-4 border-t border-emerald-500/20 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-2 sm:col-span-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Select Package *</Label>
                        </div>
                        <CascadingPackageSelector
                          compact
                          packages={enrollCandidatePackages}
                          accountTypeHint={newMemberCodePrefix}
                          selectedPackageName={enrollPackageName}
                          initialCategory={newMemberCodePrefix === 'O' ? 'Junior Only' : (newMemberCategory || 'Adults')}
                          initialBranch={newMemberBranch || 'All Branches'}
                          branches={branches}
                          onPackageSelect={(pkg) => {
                            if (pkg) {
                              setEnrollPackageName(pkg.name);
                              setEnrollAmount(String(pkg.price));
                            } else {
                              setEnrollPackageName('');
                            }
                          }}
                        />
                      </div>

                      <div className="space-y-2">
                        <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Start Date</Label>
                        <Input
                          type="date"
                          className="h-11 rounded-xl bg-background/80"
                          value={enrollStartDate}
                          onChange={(e) => setEnrollStartDate(e.target.value)}
                        />
                      </div>

                      <div className="space-y-2">
                        <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Applicable Charge (LE) *</Label>
                        <Input
                          type="number"
                          placeholder="Amount in LE"
                          className="h-11 rounded-xl bg-background/80 font-mono font-bold"
                          value={enrollAmount}
                          onChange={(e) => setEnrollAmount(e.target.value)}
                        />
                        <p className="text-[10px] text-muted-foreground">Base price before discount. Defaults to the selected package price.</p>
                      </div>
                    </div>

                    {enrollPackageName && (() => {
                      const isEnrollPt = isPtPackageSelection(enrollPackageName);
                      if (!isEnrollPt) return null;
                      return (
                        <div className="space-y-2">
                          <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                            Assigned Coach (PT)
                          </Label>
                          <Select
                            value={enrollCoachName || 'unassigned'}
                            onValueChange={(val) => setEnrollCoachName(val === 'unassigned' ? '' : (val || ''))}
                          >
                            <SelectTrigger className="h-11 rounded-xl bg-background/80">
                              <SelectValue placeholder="Select Coach (optional)">
                                {enrollCoachName && enrollCoachName !== 'unassigned'
                                  ? enrollCoachName
                                  : 'Select Coach (optional)'}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="unassigned">None / Unassigned</SelectItem>
                              {availableCoaches.map((c) => (
                                <SelectItem key={c.id} value={c.name}>
                                  {c.name}
                                  {c.branch ? ` (${c.branch})` : ''}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      );
                    })()}

                    {(() => {
                      const enrollGrossNum = enrollAmount ? Number(enrollAmount) : (packages.find(p => p.name === enrollPackageName)?.price || 0);
                      const enrollCalc = calculatePricing({
                        grossAmount: enrollGrossNum,
                        discountType: enrollPricing.discountType,
                        discountValue: enrollPricing.discountValue ? Number(enrollPricing.discountValue) : undefined,
                        amountPaid: enrollPricing.amountPaid ? Number(enrollPricing.amountPaid) : undefined,
                        discountReasonText: enrollPricing.discountReasonText || enrollPricing.discountExplanation,
                      });
                      const activeEnrollTenders: PaymentTenderLeg[] =
                        enrollTenders.length >= 2
                          ? enrollTenders
                          : [
                              {
                                method: (enrollTenders[0]?.method || enrollPaymentMethod || 'Cash') as any,
                                amount: enrollCalc.amountPaid,
                                ...(enrollTenders[0]?.instapayRef || enrollInstapayRef
                                  ? { instapayRef: enrollTenders[0]?.instapayRef || enrollInstapayRef }
                                  : {}),
                              },
                            ];
                      return (
                        <div className="space-y-4">
                          <SplitTenderBuilder
                            totalDue={enrollCalc.netAmount}
                            paidNow={enrollCalc.amountPaid}
                            autoSyncPaidFromTenders
                            onPaidNowChange={(nextPaid) =>
                              setEnrollPricing((prev) => ({
                                ...prev,
                                amountPaid: String(nextPaid),
                                allowPartialPayment: nextPaid < enrollCalc.netAmount,
                              }))
                            }
                            tenders={activeEnrollTenders}
                            onTendersChange={(nextLegs) => {
                              setEnrollTenders(nextLegs);
                              setEnrollPaymentMethod(nextLegs[0]?.method || 'Cash');
                              setEnrollInstapayRef(nextLegs.find((l) => l.method === 'Instapay')?.instapayRef || '');
                            }}
                            installmentCount={enrollInstallmentCount}
                            onInstallmentCountChange={setEnrollInstallmentCount}
                            firstInstallmentDueDate={enrollFirstDueDate}
                            onFirstInstallmentDueDateChange={setEnrollFirstDueDate}
                            showInstallments
                          />
                          <PricingDiscountControls
                            grossAmount={enrollGrossNum}
                            value={enrollPricing}
                            onChange={setEnrollPricing}
                            canApplyDiscount={canApplyDiscount}
                            showAmountPaid={false}
                            showReason
                            idPrefix="enroll"
                          />
                        </div>
                      );
                    })()}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Receipt Number / Serial (Optional)</Label>
                        <Input
                          placeholder="e.g. REC-1049"
                          className="h-11 rounded-xl bg-background/80"
                          value={enrollReceiptSerial}
                          onChange={(e) => setEnrollReceiptSerial(e.target.value)}
                        />
                      </div>

                      <div className="space-y-2">
                        <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Notes (Optional)</Label>
                        <Input
                          placeholder="Registration notes..."
                          className="h-11 rounded-xl bg-background/80"
                          value={enrollNotes}
                          onChange={(e) => setEnrollNotes(e.target.value)}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-6 space-y-3">
                <ActionProgressBar
                  active={isSubmittingMemberAction}
                  label={memberActionLabel}
                  sublabel="Please wait — do not click twice…"
                />
                <Button
                  onClick={handleAddMember}
                  disabled={isSubmittingMemberAction}
                  className="w-full h-16 rounded-2xl text-xl font-extrabold shadow-2xl shadow-primary/30 hover:shadow-primary/50 transition-all hover:scale-[1.01] active:scale-[0.99]"
                >
                  {isSubmittingMemberAction ? 'Creating Member Profile…' : t('members.create_member_profile')}
                </Button>
              </div>
            </div>
          </DialogContent>
          </Dialog>
        </div>
      </div>

      {isInzanTenant && (
        <>
          <PhotoComplianceHub
            clients={allClients}
            onSelectClient={(c) => setActiveClientId(c.id)}
            enabled={isInzanTenant}
          />
          <CorporateDealsManagerModal
            open={isCorporateManagerOpen}
            onOpenChange={setIsCorporateManagerOpen}
            companies={corporateCompanies}
          />
        </>
      )}

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        {/* Tabs sit above the filter card so the selected table scope is always chosen first */}
        <div className="pb-2 mb-3">
          <TabsList className="flex flex-wrap gap-1 w-full h-auto bg-muted/50 rounded-lg p-1 justify-start">
            <TabsTrigger value="all" className="px-3 py-1.5 text-xs sm:text-sm whitespace-nowrap">
              {isInzanTenant ? 'All Accounts' : 'All Current'} ({(d1TabTotals && !expiredLoaded ? d1TabTotals.totalClients : activeMembers.length + nearlyExpired.length + onHold.length + leadAccounts.length)})
            </TabsTrigger>
            <TabsTrigger value="active" className="px-3 py-1.5 text-xs sm:text-sm whitespace-nowrap">
              {isInzanTenant ? 'Active Members' : t('members.tabs.active')} ({loadingClients && d1TabTotals ? d1TabTotals.activeMembers + d1TabTotals.nearlyExpiredMembers : activeMembers.length + nearlyExpired.length})
            </TabsTrigger>
            {isInzanTenant && (
              <TabsTrigger value="leads" className="px-3 py-1.5 text-xs sm:text-sm whitespace-nowrap">
                Leads &amp; Prospects ({d1TabTotals && d1TabTotals.totalLeads > leadAccounts.length ? d1TabTotals.totalLeads : leadAccounts.length})
              </TabsTrigger>
            )}
            <TabsTrigger value="hold" className="px-3 py-1.5 text-xs sm:text-sm whitespace-nowrap">
              {t('members.tabs.hold')} ({loadingClients && d1TabTotals ? d1TabTotals.holdMembers : onHold.length})
            </TabsTrigger>
            <TabsTrigger value="expired" className="px-3 py-1.5 text-xs sm:text-sm whitespace-nowrap">
              {isInzanTenant ? 'Expired / Inactive' : t('members.tabs.expired')} ({(d1TabTotals && !expiredLoaded ? d1TabTotals.expiredMembers : usePagedExpiredD1 && serverExpiredPage.total > 0 ? serverExpiredPage.total : expired.length).toLocaleString()} all time)
            </TabsTrigger>
            <TabsTrigger value="renewal" className="px-3 py-1.5 text-xs sm:text-sm whitespace-nowrap bg-blue-500/10 text-blue-700 dark:text-blue-400 data-[state=active]:bg-blue-600 data-[state=active]:text-white transition-all">
              {t('members.tabs.renewal_pipeline')}
            </TabsTrigger>
            <TabsTrigger value="referrals" className="px-3 py-1.5 text-xs sm:text-sm whitespace-nowrap bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 data-[state=active]:bg-emerald-600 data-[state=active]:text-white transition-all">
              Referrals ({referralRelationshipsCount})
            </TabsTrigger>
          </TabsList>
        </div>

        <div data-tour="clients-search-bar" className="flex flex-col gap-3 mb-4 bg-card p-3 sm:p-4 rounded-xl border shadow-sm">
          {/* Row 1: Full-width Primary search & ID # input */}
          <div className="flex flex-col gap-3">
          <div className="min-w-0 w-full space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 ml-1">
              <Label className="text-xs font-semibold text-muted-foreground">
                {searchMode === 'id' ? 'Search by ID / Barcode / Account # Only' : t('members.search_placeholder')}
              </Label>
              <div className="inline-flex shrink-0 rounded-lg border border-border/70 bg-muted/40 p-0.5">
                <button
                  type="button"
                  data-compact="true"
                  onClick={() => setSearchMode('general')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold whitespace-nowrap transition-colors ${
                    searchMode === 'general'
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  All Fields
                </button>
                <button
                  type="button"
                  data-compact="true"
                  onClick={() => setSearchMode('id')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold whitespace-nowrap transition-colors ${
                    searchMode === 'id'
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  IDs Only
                </button>
                {exactSearchEnabled && (
                  <button
                    type="button"
                    data-compact="true"
                    onClick={() => setPartialIdMatch(v => !v)}
                    title="Off: exact matches only. On: also show IDs, phones and names that contain what you typed."
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold whitespace-nowrap transition-colors ${
                      partialIdMatch
                        ? 'bg-amber-500 text-black shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {partialIdMatch ? 'Partial: ON' : 'Exact'}
                  </button>
                )}
              </div>
            </div>
            <div className="relative flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <div className="relative flex-1 min-w-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input 
                  placeholder={searchMode === 'id' ? 'Enter Member ID, Account #, Barcode (e.g. 5615, P20, Q1496)...' : t('members.search_placeholder')} 
                  className="pl-9 pr-8 h-11 bg-muted/30 border-none focus-visible:ring-1"
                  value={searchTerm}
                  onFocus={() => clearHeaderSearch()}
                  onChange={(e) => {
                    searchUserEditedRef.current = true;
                    setSearchTerm(e.target.value);
                    if (searchQuery) clearHeaderSearch();
                  }}
                  onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                />
                {searchTerm && (
                  <button
                    type="button"
                    data-compact="true"
                    onClick={() => {
                      searchUserEditedRef.current = false;
                      setSearchTerm('');
                      setClientLookupQuery?.('');
                      clearHeaderSearch();
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 h-6 w-6 inline-flex items-center justify-center rounded text-muted-foreground hover:text-foreground"
                    title="Clear search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {isInzanTenant && (
                <div className="relative w-full sm:w-[215px] shrink-0">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-primary select-none">#</span>
                  <Input
                    placeholder="ID # (3075, Q, C, P, O)"
                    title="Search by Member ID or Prefix Code: Q (SGF/Kickboxing), C (Cure Clinic), P (Partners/Family), O (Youth)"
                    className="pl-7 pr-8 h-11 bg-muted/30 border border-primary/20 focus-visible:ring-1 font-mono text-sm"
                    value={idSearchTerm}
                    onFocus={() => clearHeaderSearch()}
                    onChange={(e) => {
                      const val = e.target.value;
                      idSearchUserEditedRef.current = true;
                      setIdSearchTerm(val);
                      if (searchQuery) clearHeaderSearch();
                    }}
                    onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                  />
                  {idSearchTerm && (
                    <button
                      type="button"
                      data-compact="true"
                      onClick={() => {
                        idSearchUserEditedRef.current = false;
                        setIdSearchTerm('');
                        if (!searchTerm.trim()) {
                          setClientLookupQuery?.('');
                        }
                        clearHeaderSearch();
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 h-6 w-6 inline-flex items-center justify-center rounded text-muted-foreground hover:text-foreground"
                      title="Clear ID filter"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
          
          {/* Row 2: Core filter dropdowns on a clean responsive grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-2.5 items-end w-full">
            {!(isInzanTenant || branches.length <= 1) && (
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold text-muted-foreground ml-1">{t('leads.branch')}</Label>
                <select 
                  className="block h-11 w-full rounded-md bg-muted/30 px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50 border-none"
                  value={filterBranch}
                  onChange={(e) => setFilterBranch(e.target.value)}
                >
                  <option value="All">{t('dashboard.all_branches')}</option>
                  {branches.map(b => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="min-w-0 space-y-1.5">
              <Label className="text-xs font-semibold text-muted-foreground ml-1">{t('leads.sort_by')}</Label>
              <div className="relative">
                <ArrowUpDown className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                <select 
                  className="block h-11 w-full rounded-md bg-muted/30 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50 border-none appearance-none"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                >
                  <option value="newest">{t('common.newest_first')}</option>
                  <option value="id-asc">{t('common.member_id_low_high')}</option>
                  <option value="id-desc">{t('common.member_id_high_low')}</option>
                </select>
              </div>
            </div>

            <div className="min-w-0 space-y-1.5">
              <Label className="text-xs font-semibold text-muted-foreground ml-1">Category / Code</Label>
              <select 
                className="block h-11 w-full rounded-md bg-muted/30 px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring border-none"
                value={filterCategory}
                onChange={(e) => setFilterCategory(e.target.value)}
              >
                <option value="All">All Categories</option>
                <option value="SHARED_PHONE_FAMILY">👨‍👩‍👧‍👦 Family &amp; Siblings (Shared Phone)</option>
                {isInzanTenant && (
                  <optgroup label="Member ID Prefix Codes">
                    <option value="PREFIX_Q">Q — SGF / Kickboxing</option>
                    <option value="PREFIX_C">C — Cure Clinic (Physio)</option>
                    <option value="PREFIX_P">P — Partners &amp; Owners Family</option>
                    <option value="PREFIX_O">O — Youth PT &amp; Classes</option>
                  </optgroup>
                )}
                <optgroup label="Age / Tier Categories">
                  {MEMBER_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </optgroup>
              </select>
            </div>

            {/* Assigned Rep filter — sales manager & CRM admin only */}
            {(currentUser?.role === 'manager' || currentUser?.role === 'crm_admin' || currentUser?.role === 'super_admin') && (
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs font-semibold text-muted-foreground ml-1">{t('leads.assigned_to')}</Label>
                <select
                  className="block h-11 w-full rounded-md bg-muted/30 px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50 border-none"
                  value={filterRep}
                  onChange={(e) => setFilterRep(e.target.value)}
                >
                  <option value="all">{t('dashboard.all_reps')}</option>
                  <option value="unassigned">{t('leads.tabs.unassigned')}</option>
                  {users.filter(u => isAssignableSalesUser(u)).map(rep => (
                    <option key={rep.id} value={rep.id}>{rep.name || rep.email}</option>
                  ))}
                </select>
              </div>
            )}

            {(() => {
              const extraActiveCount =
                (filterGender !== 'All' ? 1 : 0) +
                (filterCoach !== 'All' ? 1 : 0) +
                (filterCorporate !== 'All' ? 1 : 0) +
                (filterLeadFrom !== 'All' ? 1 : 0) +
                (filterSource !== 'All' ? 1 : 0) +
                (monthFilterEnabled && (filterMonth || filterFromDate || filterToDate) ? 1 : 0);
              return (
                <Button
                  type="button"
                  variant={showMoreMemberFilters ? 'default' : 'outline'}
                  className="h-11 px-3.5 text-xs font-semibold gap-1.5 shrink-0"
                  onClick={() => setShowMoreMemberFilters((v) => !v)}
                  aria-expanded={showMoreMemberFilters}
                >
                  <Filter className="h-3.5 w-3.5" />
                  More filters
                  {extraActiveCount > 0 && (
                    <Badge variant="secondary" className="ml-0.5 text-[10px] px-1.5 py-0 h-4">
                      {extraActiveCount}
                    </Badge>
                  )}
                </Button>
              );
            })()}
          </div>
          </div>

          {/* Row 2: Secondary filters (collapsed by default behind More filters) */}
          {showMoreMemberFilters && (
          <div className="pt-3 border-t border-border/60 flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-muted-foreground ml-1">Gender</Label>
              <select 
                className="block h-11 w-full rounded-md bg-muted/30 px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring border-none"
                value={filterGender}
                onChange={(e) => setFilterGender(e.target.value)}
              >
                <option value="All">All Genders</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
                <option value="Prefer not to say">Prefer not to say</option>
              </select>
            </div>

            {isInzanTenant && (
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-muted-foreground ml-1">InBody / Visbody</Label>
                <select
                  className="block h-11 w-full rounded-md bg-muted/30 px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring border-none"
                  value={inbodyFilter}
                  onChange={(e) => setInbodyFilter(e.target.value as 'all' | 'has_scan' | 'no_scan')}
                >
                  <option value="all">All Members</option>
                  <option value="has_scan">Has InBody Scan</option>
                  <option value="no_scan">Needs InBody Scan</option>
                </select>
              </div>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-muted-foreground ml-1">Trainer Name</Label>
              <select
                className="block h-11 w-full rounded-md bg-muted/30 px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring border-none"
                value={filterCoach}
                onChange={(e) => setFilterCoach(e.target.value)}
              >
                <option value="All">All Coaches</option>
                {availableCoaches.map(coach => (
                  <option key={coach.id} value={coach.id}>{coach.name}</option>
                ))}
              </select>
            </div>

            {isInzanTenant && (
              <div className="space-y-1.5 sm:col-span-2">
                <div className="flex items-center justify-between gap-2 px-1">
                  <Label className="text-xs font-semibold text-muted-foreground">Corporate Company</Label>
                  <button
                    type="button"
                    onClick={() => setIsCorporateManagerOpen(true)}
                    className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                  >
                    + Manage Deals
                  </button>
                </div>
                <select
                  className="block h-11 w-full rounded-md bg-muted/30 px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring border-none"
                  value={filterCorporate}
                  onChange={(e) => setFilterCorporate(e.target.value)}
                >
                  <option value="All">All Members</option>
                  <option value="ANY_CORPORATE">🏢 All Corporate Accounts</option>
                  {corporateCompanies.map(comp => (
                    <option key={comp.id} value={comp.id}>
                      {comp.code} — {comp.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="flex flex-col md:flex-row items-end gap-3 flex-wrap">
            {monthFilterEnabled && (
              <>
                <div className="w-full md:w-[165px] space-y-1.5">
                  <Label className="text-xs font-semibold text-muted-foreground ml-1">Month</Label>
                  <Input
                    type="month"
                    className="h-11 bg-muted/30 border-none"
                    value={filterMonth}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFilterMonth(val);
                      const b = monthBounds(val);
                      if (b) {
                        setFilterFromDate(b.from);
                        setFilterToDate(b.to);
                      } else {
                        setFilterFromDate('');
                        setFilterToDate('');
                      }
                    }}
                  />
                </div>
                <div className="w-full md:w-[155px] space-y-1.5">
                  <Label className="text-xs font-semibold text-muted-foreground ml-1">Date Type</Label>
                  <select
                    className="block h-11 w-full rounded-md bg-muted/30 px-3 text-sm border-none focus:outline-none focus:ring-1 focus:ring-ring"
                    value={filterDateField}
                    onChange={(e) => setFilterDateField(e.target.value as 'joined' | 'expiry')}
                  >
                    <option value="joined">Joined / Added</option>
                    <option value="expiry">Membership Expiry</option>
                  </select>
                </div>
                <div className="w-full md:w-[160px] space-y-1.5">
                  <Label className="text-xs font-semibold text-muted-foreground ml-1">From Date</Label>
                  <Input
                    type="date"
                    className="h-11 bg-muted/30 border-none"
                    value={filterFromDate}
                    onChange={(e) => {
                      setFilterMonth('');
                      setFilterFromDate(e.target.value);
                    }}
                  />
                </div>
                <div className="w-full md:w-[160px] space-y-1.5">
                  <Label className="text-xs font-semibold text-muted-foreground ml-1">To Date</Label>
                  <Input
                    type="date"
                    className="h-11 bg-muted/30 border-none"
                    value={filterToDate}
                    onChange={(e) => {
                      setFilterMonth('');
                      setFilterToDate(e.target.value);
                    }}
                  />
                </div>
              </>
            )}
            <div className="w-full md:w-[180px] space-y-1.5">
              <Label className="text-xs font-semibold text-muted-foreground ml-1">Lead From</Label>
              <select
                className="block h-11 w-full rounded-md bg-muted/30 px-3 text-sm border-none focus:outline-none focus:ring-1 focus:ring-ring"
                value={filterLeadFrom}
                onChange={(e) => setFilterLeadFrom(e.target.value)}
              >
                <option value="All">All</option>
                {leadFromOptions.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </div>
            <div className="w-full md:w-[180px] space-y-1.5">
              <Label className="text-xs font-semibold text-muted-foreground ml-1">Source</Label>
              <select
                className="block h-11 w-full rounded-md bg-muted/30 px-3 text-sm border-none focus:outline-none focus:ring-1 focus:ring-ring"
                value={filterSource}
                onChange={(e) => setFilterSource(e.target.value)}
              >
                <option value="All">All</option>
                {sourceOptions.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </div>
            {((monthFilterEnabled && (filterMonth || filterFromDate || filterToDate)) || filterLeadFrom !== 'All' || filterSource !== 'All' || filterGender !== 'All' || filterCoach !== 'All' || filterCorporate !== 'All' || inbodyFilter !== 'all') && (
              <Button
                type="button"
                variant="ghost"
                className="h-11"
                onClick={() => {
                  setFilterMonth('');
                  setFilterFromDate('');
                  setFilterToDate('');
                  setFilterLeadFrom('All');
                  setFilterSource('All');
                  setFilterGender('All');
                  setFilterCoach('All');
                  setFilterCorporate('All');
                  setInbodyFilter('all');
                }}
              >
                Clear
              </Button>
            )}
          </div>
          </div>
          )}

          {monthFilterEnabled && (filterMonth || filterFromDate || filterToDate) && (() => {
            const label = filterMonth ? (monthBounds(filterMonth)?.label || filterMonth) : `${filterFromDate || 'Start'} → ${filterToDate || 'Now'}`;
            const scopePrefix = filterDateField === 'expiry' ? 'Expiring in' : 'Added in';
            const paused = Boolean(deferredSearchTerm.trim() || deferredIdSearchTerm.trim() || deferredGlobalSearchQuery.trim());
            const bypassedForExpired = activeTab === 'expired' && filterDateField === 'joined' && filterMonth === cairoCurrentMonthKey();
            const expiredTotal = d1TabTotals && !expiredLoaded ? d1TabTotals.expiredMembers : usePagedExpiredD1 && serverExpiredPage.total > 0 ? serverExpiredPage.total : expired.length;
            const activeTotal = loadingClients && d1TabTotals ? d1TabTotals.activeMembers + d1TabTotals.nearlyExpiredMembers : activeMembers.length + nearlyExpired.length;
            const tabTotal = activeTab === 'expired' ? expiredTotal : activeTab === 'active' ? activeTotal : activeTab === 'hold' ? (loadingClients && d1TabTotals ? d1TabTotals.holdMembers : onHold.length) : activeTab === 'leads' ? (d1TabTotals && d1TabTotals.totalLeads > leadAccounts.length ? d1TabTotals.totalLeads : leadAccounts.length) : (d1TabTotals && !expiredLoaded ? d1TabTotals.totalClients : activeMembers.length + nearlyExpired.length + onHold.length + leadAccounts.length);
            return (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="secondary" className="font-semibold">
                  {bypassedForExpired
                    ? `All expired shown (${expiredTotal.toLocaleString()} all time) — pick a month or switch Date Type to Expiry`
                    : `${scopePrefix} ${label} · ${filteredMembers.length.toLocaleString()} of ${tabTotal.toLocaleString()}${paused ? ' (paused while searching)' : ''}`}
                </Badge>
              </div>
            );
          })()}
        </div>

         {activeTab === 'renewal' ? (
          <React.Suspense fallback={<div className="py-12 text-center text-xs text-muted-foreground">Loading Renewal Pipeline...</div>}>
            <RenewalPipeline />
          </React.Suspense>
        ) : activeTab === 'referrals' ? (
          <div className="mt-4">
            <React.Suspense fallback={<div className="py-12 text-center text-xs text-muted-foreground">Loading Referrals...</div>}>
              <MemberReferralsDirectory
                clients={allClients}
                branches={branches}
                onOpenProfile={(id) => setActiveClientId(id)}
              />
            </React.Suspense>
          </div>
        ) : (
          <>
            {selectedClientIds.length > 0 && (
              <div className="bg-primary/10 border border-primary/20 text-primary p-3 rounded-lg flex flex-wrap items-center justify-between gap-4 mb-4">
                <div className="flex items-center gap-2">
                  <Badge variant="secondary" className="bg-primary text-primary-foreground">
                    {selectedClientIds.length} {t('common.selected')}
                  </Badge>
                  <Button variant="ghost" size="sm" onClick={() => setSelectedClientIds([])}>
                    {t('common.cancel')}
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 bg-background border border-primary/20 rounded-md px-2.5 h-8">
                    <span className="text-[11px] font-bold text-primary shrink-0">Assign Coach:</span>
                    <select
                      className="bg-transparent text-xs font-semibold text-foreground focus:outline-none cursor-pointer disabled:opacity-50"
                      value={bulkSelectedCoachId}
                      disabled={isBulkAssigningCoach}
                      onChange={(e) => {
                        const val = e.target.value;
                        setBulkSelectedCoachId(val);
                        if (val) void handleBulkAssignCoach(val);
                      }}
                    >
                      <option value="">Select Coach...</option>
                      <option value="unassigned">— Unassign Coach —</option>
                      {availableCoaches.map(coach => (
                        <option key={coach.id} value={coach.id}>
                          {coach.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button variant="outline" size="sm" className="bg-background text-primary border-primary/20 hover:bg-primary/5" onClick={() => setIsBulkPackageDialogOpen(true)}>
                    <RefreshCw className="h-4 w-4 mr-2" /> Change Package
                  </Button>
                  <BulkBlacklistButton
                    selectedIds={selectedClientIds}
                    selectedClients={clients.filter((c) => selectedClientIds.includes(c.id))}
                    onCompleted={() => setSelectedClientIds([])}
                  />
                  {canDeleteRecords && (
                    <Button variant="destructive" size="sm" onClick={handleBulkDelete}>
                      <Trash2 className="h-4 w-4 mr-2" /> {t('common.delete_selected')}
                    </Button>
                  )}
                </div>
              </div>
            )}
            
            <Card className="mt-4">
              <CardContent className="p-0">
                {memoizedClientTable}
              </CardContent>
            </Card>

            {totalPages > 1 && (
              <div className="flex items-center justify-between mt-4">
                <p className="text-sm text-muted-foreground">
                  {t('common.showing')} {(currentPage - 1) * itemsPerPage + 1} {t('common.to')} {Math.min(currentPage * itemsPerPage, displayedTotalCount)} {t('common.of')} {displayedTotalCount} {t('common.entries')}
                </p>
                <div className="flex items-center gap-2">
                  <Button 
                    variant="outline" 
                    size="sm" 
                    onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="text-sm">{t('common.page')} {currentPage} {t('common.of')} {totalPages}</span>
                  <Button 
                    variant="outline" 
                    size="sm" 
                    onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                    disabled={currentPage === totalPages}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </Tabs>

      <ConfirmDialog
        isOpen={isRecalculateConfirmOpen}
        onOpenChange={setIsRecalculateConfirmOpen}
        title="Recalculate All Expiry Dates?"
        description="This will update the expiry dates for ALL records based on their package type and start date. This action cannot be undone."
        confirmText={isRecalculating ? 'Recalculating...' : 'Recalculate All'}
        onConfirm={async () => {
          setIsRecalculating(true);
          try {
            await recalculateAllPackages();
          } finally {
            setIsRecalculating(false);
          }
        }}
      />

      <ConfirmDialog 
        isOpen={isDeleteDialogOpen}
        onOpenChange={setIsDeleteDialogOpen}
        title="Delete Member"
        description="Are you sure you want to delete this member? This action cannot be undone."
        onConfirm={confirmDeleteClient}
        variant="destructive"
        confirmText="Delete"
      />

      <ConfirmDialog 
        isOpen={isBulkDeleteDialogOpen}
        onOpenChange={setIsBulkDeleteDialogOpen}
        title="Delete Multiple Members"
        description={`Are you sure you want to delete ${selectedClientIds.length} members? This action cannot be undone.`}
        onConfirm={confirmBulkDelete}
        variant="destructive"
        confirmText="Delete All Selected"
      />

      <Dialog open={isBulkPackageDialogOpen} onOpenChange={(open) => { setIsBulkPackageDialogOpen(open); if (!open) setBulkPkgSearch(''); }}>
        <DialogContent className="w-[95vw] sm:max-w-lg md:max-w-xl rounded-2xl p-6">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold">Batch Change Package</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="text-xs text-muted-foreground leading-relaxed">
              You are about to change the active package for <strong>{selectedClientIds.length}</strong> selected members.
              This will update their active package type, reset their remaining sessions, and recalculate their expiry date from today.
            </p>
            <div className="space-y-2">
              <Label className="text-xs font-semibold text-muted-foreground">Select New Package</Label>
              {(() => {
                const rankedBulkPackages = bulkPkgSearch.trim()
                  ? rankPackagesForSearch(dedupedVisiblePackages, bulkPkgSearch, 30).map((m) => m.pkg)
                  : dedupedVisiblePackages;
                return (
                  <>
                    <div className="relative">
                      <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                      <Input
                        placeholder="Smart search (e.g. 3m, pt 12, sgf, price)..."
                        value={bulkPkgSearch}
                        onChange={(e) => setBulkPkgSearch(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && bulkPkgSearch.trim()) {
                            const topPkg = rankedBulkPackages[0];
                            if (topPkg) {
                              e.preventDefault();
                              setBulkSelectedPackageName(topPkg.name);
                              setBulkPkgSearch('');
                            }
                          }
                        }}
                        className="h-9 pl-8 text-xs rounded-xl bg-background border-input"
                      />
                    </div>
                    {bulkPkgSearch.trim() && rankedBulkPackages.length > 0 && (
                      <div className="rounded-xl border border-border bg-popover divide-y divide-border/50 max-h-40 overflow-y-auto shadow-md">
                        {rankedBulkPackages.slice(0, 6).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              setBulkSelectedPackageName(p.name);
                              setBulkPkgSearch('');
                            }}
                            className="w-full px-3 py-2 text-left text-xs hover:bg-muted/60 flex items-center justify-between gap-2"
                          >
                            <span className="font-semibold truncate">{p.name}</span>
                            {!isInzanTenant && <span className="font-mono text-emerald-600 dark:text-emerald-400 shrink-0">{p.price.toLocaleString()} LE</span>}
                          </button>
                        ))}
                      </div>
                    )}
                    <Select
                      value={bulkSelectedPackageName}
                      onValueChange={(val) => setBulkSelectedPackageName(val || '')}
                    >
                      <SelectTrigger className="w-full text-xs bg-background font-semibold h-11 rounded-xl">
                        <SelectValue placeholder="Choose a package" />
                      </SelectTrigger>
                      <SelectContent>
                        {rankedBulkPackages.map((p) => (
                          <SelectItem key={p.id} value={p.name} className="text-xs">
                            {isInzanTenant ? p.name : `${p.name} (${p.price.toLocaleString()} LE)`}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </>
                );
              })()}
            </div>
          </div>
          <div className="flex flex-col-reverse sm:flex-row gap-3 mt-2">
            <Button variant="outline" className="flex-1 rounded-xl h-11" onClick={() => { setIsBulkPackageDialogOpen(false); setBulkSelectedPackageName(''); setBulkPkgSearch(''); }}>
              Cancel
            </Button>
            <Button
              className="flex-1 rounded-xl font-bold h-11"
              disabled={!bulkSelectedPackageName}
              onClick={confirmBulkUpdatePackage}
            >
              Update Packages ({selectedClientIds.length})
            </Button>
          </div>
        </DialogContent>
      </Dialog>
        </>
      )}

      {whatsAppClient && (
        <WhatsAppDialog
          isOpen={!!whatsAppClient}
          onOpenChange={(open) => !open && setWhatsAppClient(null)}
          client={whatsAppClient}
          onSuccess={() => {
            if (activeClientDetails?.clientId === whatsAppClient.id) {
              loadClientDetails(whatsAppClient.id);
            }
          }}
        />
      )}

      {/* Inzan package safeguards (rendered alongside the member profile) */}
      <ConfirmDialog
        isOpen={pkgDeleteIdx !== null}
        onOpenChange={(open) => { if (!open) setPkgDeleteIdx(null); }}
        title="Delete Package"
        description={`Are you sure you want to permanently delete "${(pkgDeleteIdx !== null && activeClient?.packages?.[pkgDeleteIdx]?.packageName) || 'this package'}" from this member? This action cannot be undone.`}
        variant="destructive"
        confirmText="Yes, Delete"
        onConfirm={async () => {
          if (!activeClient || pkgDeleteIdx === null) return;
          const removed = activeClient.packages?.[pkgDeleteIdx];
          updateClientPackages((activeClient.packages || []).filter((_, i) => i !== pkgDeleteIdx));
          await addAuditLog('DELETE', 'PACKAGE_RECORD', activeClient.id, `Deleted package "${removed?.packageName || 'unknown'}" from ${activeClient.name}`, currentUser?.name);
          setPkgDeleteIdx(null);
        }}
      />

      <AdjustPackageDatesDialog
        pkg={dateAdjustIdx !== null ? (activeClient?.packages?.[dateAdjustIdx] ?? null) : null}
        onOpenChange={(open) => { if (!open) setDateAdjustIdx(null); }}
        onConfirm={async (startIso, endIso, reason) => {
          if (!activeClient || dateAdjustIdx === null) return;
          const updated = [...(activeClient.packages || [])];
          const cur = updated[dateAdjustIdx];
          if (!cur) return;
          updated[dateAdjustIdx] = { ...cur, startDate: startIso, endDate: endIso };
          updateClientPackages(updated);
          await addAuditLog('ADJUSTMENT', 'PACKAGE_RECORD', activeClient.id,
            `Adjusted "${cur.packageName}" dates from ${cur.startDate || '—'} → ${cur.endDate || '—'} to ${startIso} → ${endIso}`,
            currentUser?.name, { reason });
        }}
      />

      {activeClient && (
        <div className="-m-4 md:-m-8 min-h-[calc(100vh-4.5rem)] flex flex-col bg-background overflow-hidden animate-in fade-in duration-200">
          {(features?.customMemberProfile === true || (isInzanTenant && features?.customMemberProfile !== false)) ? (
            <React.Suspense fallback={<div className="p-8 text-center text-xs text-muted-foreground">Opening member profile...</div>}>
              <InzanMemberShow
                client={activeClient}
                onClose={() => setActiveClientId(null)}
                onUpdateClient={async (id, data) => {
                  await updateClient(id, data);
                  await refreshFallbackClientIfNeeded(id);
                }}
                payments={payments}
                attendances={attendances}
                users={users}
                packages={packages}
                currentUser={currentUser}
                setUpgradeDialogClientId={setUpgradeDialogClientId}
                setUpgradePkgName={setUpgradePkgName}
                setUpgradeStartDate={setUpgradeStartDate}
                setAddPackageDialogClientId={(cid) => {
                  if (!cid) {
                    setAddPackageDialogClientId(null);
                    return;
                  }
                  if (resolvedSimpleMode) {
                    const target = findMemberById(cid);
                    if (target) {
                      setSimpleWizardClient(target);
                      setSimpleWizardOpen(true);
                      return;
                    }
                  }
                  setAddPackageDialogClientId(cid);
                }}
                setRenewDialogClientId={setRenewDialogClientId}
                setRenewPkgName={setRenewPkgName}
                setRenewStartDate={setRenewStartDate}
              />
            </React.Suspense>
          ) : (
            <div className="w-full h-full flex flex-col overflow-hidden bg-background">
              {/* Header — mobile: row 1 identity + close, row 2 ID/category chips; sm+: single row */}
              <div className="px-3 sm:px-6 pt-3 sm:pt-4 pb-3 sm:pb-4 border-b bg-muted/20 flex-shrink-0">
                <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-3 w-full">
                  <div className="flex items-center gap-2 sm:gap-4 min-w-0 w-full sm:w-auto">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setActiveClientId(null)}
                      className="gap-2 font-bold shadow-sm shrink-0 h-9 w-9 p-0 sm:h-8 sm:w-auto sm:px-3"
                      title="Back to Members"
                      aria-label="Back to Members"
                    >
                      <ArrowLeft className="h-4 w-4" />
                      <span className="hidden sm:inline">Back to Members</span>
                    </Button>
                    <div className="h-6 w-px bg-border hidden sm:block" />
                    <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                      <div className="h-9 w-9 sm:h-10 sm:w-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                        <User className="h-5 w-5 text-primary" />
                      </div>
                      <div className="text-left min-w-0 flex-1">
                        <h2 className="text-base sm:text-lg font-bold leading-tight flex items-center gap-2 min-w-0 flex-wrap">
                          <span className="truncate">{activeClient.name}</span>
                          <span className={activeClient.status === 'Active' ? 'shrink-0 text-[10px] sm:text-xs px-2 py-0.5 rounded-full bg-green-500/10 text-green-600 font-semibold border border-green-500/20' : activeClient.status === 'Nearly Expired' ? 'shrink-0 text-[10px] sm:text-xs px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 font-semibold border border-amber-500/20' : 'shrink-0 text-[10px] sm:text-xs px-2 py-0.5 rounded-full bg-red-500/10 text-red-500 font-semibold border border-red-500/20'}>
                            {activeClient.status}
                          </span>
                          {isClientBlacklisted(activeClient) && (
                            <span className="shrink-0 inline-flex items-center gap-1 text-[10px] sm:text-xs px-2 py-0.5 rounded-full bg-red-600 text-white font-bold uppercase tracking-wide shadow-xs">
                              <Ban className="h-3 w-3" /> Blacklisted
                            </span>
                          )}
                        </h2>
                        {isClientBlacklisted(activeClient) && (
                          <div className="mt-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1 text-[11px] font-medium text-red-600 dark:text-red-300">
                            Blocked from check-in &amp; sales dialing
                            {(activeClient as any).blacklistReason ? ` · Reason: ${(activeClient as any).blacklistReason}` : ''}
                            {(activeClient as any).blacklistedBy ? ` · By: ${(activeClient as any).blacklistedBy}` : ''}
                          </div>
                        )}
                        <p className="text-xs text-muted-foreground truncate">
                          {activeClient.phone} · {activeClient.branch || 'No branch'}
                        </p>
                        {(activeClient.salesName || activeClient.assignedTo) && (
                          <span className="inline-flex items-center gap-1 mt-1 max-w-full text-[10px] font-bold text-primary bg-primary/10 border border-primary/20 rounded-full px-2 py-0.5">
                            <UserPlus className="h-3 w-3 shrink-0" />
                            Sales Rep: {resolveUserDisplay(activeClient.assignedTo || activeClient.salesName, users, activeClient.salesName || 'Unassigned')}
                          </span>
                        )}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setActiveClientId(null)}
                      className="sm:hidden h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground"
                      title="Close"
                      aria-label="Close member profile"
                    >
                      <X className="h-5 w-5" />
                    </Button>
                  </div>

                  {/* CENTER: Large Member ID / Lead ID + PT/SGF Letter Code Cards */}
                  <div className="flex items-center sm:justify-center gap-2 flex-wrap min-w-0">
                    <div 
                      onClick={() => {
                        const cleanMid = getSafeCleanMemberId(activeClient.memberId);
                        const safeLeadCode = getSafeDisplayLeadId(activeClient);
                        const rawId = activeClient.status === 'Lead' || !cleanMid
                          ? safeLeadCode
                          : cleanMid;
                        const idToCopy = String(rawId || '').replace(/^#/, '');
                        if (idToCopy) {
                          navigator.clipboard.writeText(idToCopy);
                          toast.success(`${activeClient.status === 'Lead' || !cleanMid ? 'Lead ID' : 'Member ID'} copied: ${idToCopy}`);
                        }
                      }}
                      title="Click to copy ID"
                      className="px-3 py-1.5 sm:px-5 sm:py-2 bg-muted/60 hover:bg-muted/90 transition-colors cursor-pointer border border-border/80 rounded-xl flex flex-col items-start justify-center shadow-sm min-w-0"
                    >
                      <span className="text-[9px] sm:text-[10px] font-bold text-muted-foreground uppercase tracking-widest block">
                        {activeClient.status === 'Lead' || !getSafeCleanMemberId(activeClient.memberId) ? 'Lead ID' : 'Member ID'}
                      </span>
                      <span className="text-base sm:text-2xl font-black font-mono tracking-wide sm:tracking-wider text-foreground truncate max-w-full">
                        {(() => {
                          const cleanMid = getSafeCleanMemberId(activeClient.memberId);
                          if (activeClient.status !== 'Lead' && cleanMid) {
                            return cleanMid.startsWith('#') ? cleanMid : `#${cleanMid}`;
                          }
                          const safeLeadCode = getSafeDisplayLeadId(activeClient);
                          return safeLeadCode ? `Lead #${safeLeadCode}` : 'Lead (Pending ID)';
                        })()}
                      </span>
                    </div>
                    {activeClient.status !== 'Lead' && getSafeCleanMemberId(activeClient.memberId) && getSafeDisplayLeadId(activeClient) && getSafeDisplayLeadId(activeClient) !== String(getSafeCleanMemberId(activeClient.memberId)) && (
                      <div className="px-3 py-1.5 bg-muted/30 border border-border/50 rounded-xl flex flex-col items-start justify-center">
                        <span className="text-[9px] font-bold text-muted-foreground uppercase tracking-widest block">Origin Lead ID</span>
                        <span className="text-xs font-mono font-bold text-muted-foreground">
                          #{getSafeDisplayLeadId(activeClient)}
                        </span>
                      </div>
                    )}

                    {/* Secondary letter-code cards (PT: Q... / SGF: O...) */}
                    {(() => {
                      const allCards: string[] = [];
                      if (activeClient.barcode && typeof activeClient.barcode === 'string' && !activeClient.barcode.includes('[object Object]')) {
                        allCards.push(activeClient.barcode);
                      }
                      if (Array.isArray(activeClient.secondaryBarcodes)) {
                        activeClient.secondaryBarcodes.forEach(b => {
                          if (b && typeof b === 'string' && !allCards.includes(b) && !b.includes('[object Object]')) allCards.push(b);
                        });
                      }
                      (activeClient.packages || []).forEach(p => {
                        if (p.barcode && typeof p.barcode === 'string' && !allCards.includes(p.barcode) && !p.barcode.includes('[object Object]')) {
                          allCards.push(p.barcode);
                        }
                      });

                      const cleanMemId = getSafeCleanMemberId(activeClient.memberId);
                      const ptBarcodes = allCards.filter(b => /^q/i.test(b));
                      const sgfBarcodes = allCards.filter(b => /^o/i.test(b));
                      const otherCards = allCards.filter(b => 
                        !/^q/i.test(b) && 
                        !/^o/i.test(b) && 
                        b !== cleanMemId && 
                        b !== activeClient.leadId && 
                        b !== activeClient.redgitsId &&
                        /^\d{1,5}$/.test(b)
                      );

                      if (ptBarcodes.length === 0 && sgfBarcodes.length === 0 && otherCards.length === 0) return null;

                      return (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {ptBarcodes.map(code => (
                            <Badge 
                              key={code} 
                              className="bg-purple-500/15 text-purple-400 hover:bg-purple-500/20 border border-purple-500/30 text-[11px] font-mono font-bold px-2 py-1"
                              title="Personal Training Package Card / RFID"
                            >
                              PT: {code}
                            </Badge>
                          ))}
                          {sgfBarcodes.map(code => (
                            <Badge 
                              key={code} 
                              className="bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/20 border border-emerald-500/30 text-[11px] font-mono font-bold px-2 py-1"
                              title="Small Group Fitness Class Card / RFID"
                            >
                              SGF: {code}
                            </Badge>
                          ))}
                          {otherCards.map(code => (
                            <Badge 
                              key={code} 
                              variant="outline" 
                              className="text-[10px] font-mono font-bold px-1.5 py-0.5"
                              title="Secondary Member Card / RFID"
                            >
                              Card: #{code}
                            </Badge>
                          ))}
                        </div>
                      );
                    })()}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-left sm:text-right px-3 py-1.5 sm:px-4 sm:py-2 bg-indigo-500/10 border border-indigo-500/20 rounded-xl shrink-0">
                      <span className="text-[9px] sm:text-[10px] font-bold text-indigo-400 uppercase tracking-widest block">Category</span>
                      <span className="text-base sm:text-2xl font-black text-indigo-400 tracking-tight">{getMemberCategory(activeClient)}</span>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setActiveClientId(null)}
                      className="hidden sm:inline-flex h-9 w-9 text-muted-foreground hover:text-foreground"
                      title="Close"
                    >
                      <X className="h-5 w-5" />
                    </Button>
                  </div>
                </div>
              </div>

            <Tabs value={memberProfileTab} onValueChange={setMemberProfileTab} className="flex-1 flex flex-col overflow-hidden min-h-0">
              {/* Responsive wrapping tab pills — all tabs visible without horizontal cutoff */}
              <div className="px-3 sm:px-6 py-2 sm:py-2.5 border-b flex-shrink-0 bg-muted/10">
                <TabsList className="bg-transparent p-0 h-auto group-data-horizontal/tabs:h-auto gap-1.5 rounded-none border-none shadow-none flex flex-nowrap overflow-x-auto custom-scrollbar justify-start w-full py-1">
                  {[
                    { value: 'overview', label: 'Overview (User Details)', icon: <User className="h-3.5 w-3.5" /> },
                    { value: 'packages', label: `Packages & Invites (${(activeClient.packages || []).length || 1})`, icon: <Gift className="h-3.5 w-3.5" /> },
                    { value: 'benefits', label: 'Member Benefits', icon: <CheckCircle className="h-3.5 w-3.5" /> },
                    { value: 'attendance-history', label: 'Attendance & Session History', icon: <History className="h-3.5 w-3.5" /> },
                    { value: 'activity', label: 'Activity', icon: <MessageSquare className="h-3.5 w-3.5" /> },
                    { value: 'history', label: 'History', icon: <FileText className="h-3.5 w-3.5" /> },
                    { value: 'referrals', label: 'Referrals', icon: <Users className="h-3.5 w-3.5" /> },
                    { value: 'inbody', label: 'InBody', icon: <Activity className="h-3.5 w-3.5" /> },
                    { value: 'audit-logs', label: 'Audit Logs', icon: <Activity className="h-3.5 w-3.5" /> },
                    { value: 'points', label: 'Points', icon: <Gift className="h-3.5 w-3.5" /> },
                    { value: 'freeze', label: 'Freeze', icon: <Calendar className="h-3.5 w-3.5" /> },
                    { value: 'documents', label: 'Documents', icon: <FileText className="h-3.5 w-3.5" /> },
                    { value: 'transfers', label: 'Transfers', icon: <ArrowUpDown className="h-3.5 w-3.5" /> },
                  ]
                    .filter((tab) => (tab.value !== 'benefits' || showBenefitsTab) && (tab.value !== 'inbody' || showInBodyTab) && (tab.value !== 'points' || showPointsTab))
                    .map((tab) => (
                    <TabsTrigger
                      key={tab.value}
                      value={tab.value}
                      className="rounded-lg data-[state=active]:bg-primary data-[state=active]:text-primary-foreground px-2.5 py-1.5 text-xs font-bold transition-all flex items-center gap-1.5 border border-transparent data-[state=inactive]:border-border/50 data-[state=inactive]:bg-background/60 hover:bg-muted"
                    >
                      {tab.icon}
                      {tab.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </div>

              <div className="flex-1 overflow-y-auto custom-scrollbar min-h-0">
                {/* ── OVERVIEW TAB (SPREAD HORIZONTALLY ACROSS FULL WIDTH) ── */}
                <TabsContent value="overview" className="mt-0 outline-none p-3 sm:p-5 space-y-4 sm:space-y-6">
                  {/* SECTION 1: MEMBER DETAILS (FULL-WIDTH HORIZONTAL SPREAD) */}
                  <div className="rounded-2xl border-2 border-border/80 bg-card shadow-sm overflow-hidden text-left">
                    <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 bg-muted/30 border-b px-3 sm:px-5 py-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <Badge variant="outline" className="shrink-0 text-[10px] font-black uppercase tracking-wider bg-primary/10 text-primary border-primary/30">
                          Section 1
                        </Badge>
                        <p className="text-[11px] sm:text-xs font-bold uppercase tracking-wider sm:tracking-widest text-foreground leading-snug">Member Details &amp; Profile Information</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {showBenefitsTab && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 text-xs font-semibold px-2.5 border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10"
                            onClick={() => setMemberProfileTab('benefits')}
                          >
                            <Gift className="h-3.5 w-3.5 mr-1" /> Member Benefits
                          </Button>
                        )}
                        {can('members.blacklist') && isClientBlacklisted(activeClient) && (
                          blacklistApprovalEnabled ? (
                            <BlacklistRestoreButton client={activeClient} currentUser={currentUser} size="sm" />
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 text-xs font-semibold px-2.5 border-emerald-500/40 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20"
                              onClick={async () => {
                                if (!window.confirm(`Remove ${activeClient.name} from Blacklist?`)) return;
                                const actorName = currentUser?.name || currentUser?.email || 'Manager';
                                try {
                                  await updateClient(activeClient.id, {
                                    isBlacklisted: false,
                                    outOfSelection: false,
                                    blacklistedAt: null,
                                    blacklistedBy: null,
                                    blacklistedById: null,
                                    blacklistReason: null,
                                  } as any);
                                  await addAuditLog('UPDATE', 'CLIENT', activeClient.id, `Removed ${activeClient.name} from Blacklist`, actorName).catch(() => {});
                                  toast.success(`${activeClient.name} restored from Blacklist.`);
                                } catch (err: any) {
                                  toast.error(err?.message || 'Failed to restore member.');
                                }
                              }}
                            >
                              <Ban className="h-3.5 w-3.5 mr-1" /> Remove Blacklist
                            </Button>
                          )
                        )}
                        {can('members.blacklist') && !isClientBlacklisted(activeClient) && (
                          <Button
                            variant="outline"
                            size="sm"
                            className={`h-7 text-xs font-semibold px-2.5 ${
                              isClientBlacklisted(activeClient)
                                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20'
                                : 'border-red-500/40 bg-red-500/10 text-red-600 hover:bg-red-500/20'
                            }`}
                            onClick={async () => {
                              const currentlyBlacklisted = isClientBlacklisted(activeClient);
                              if (currentlyBlacklisted) {
                                // Restores are approval-gated; handled by BlacklistRestoreButton.
                                return;
                              } else {
                                const reason = window.prompt(`Reject & Blacklist ${activeClient.name}?\nEnter optional reason (Check-in & sales calling will be blocked):`, 'Rejected / Blacklisted');
                                if (reason === null) return;
                                const actorName = currentUser?.name || currentUser?.email || 'Manager';
                                const cleanReason = reason.trim() || 'Rejected / Blacklisted';
                                try {
                                  if (isD1AdapterActive()) {
                                    await blacklistClientsD1({ clientIds: [activeClient.id], blacklisted: true, reason: cleanReason });
                                  }
                                  await updateClient(activeClient.id, {
                                    isBlacklisted: true,
                                    outOfSelection: true,
                                    blacklistedAt: new Date().toISOString(),
                                    blacklistedBy: actorName,
                                    blacklistedById: currentUser?.id || null,
                                    blacklistReason: cleanReason,
                                    assignedTo: BLACKLIST_REP_ID,
                                    salesName: BLACKLIST_REP_NAME,
                                    salesRep: BLACKLIST_REP_ID,
                                  } as any);
                                  await addAuditLog('UPDATE', 'CLIENT', activeClient.id, `Blacklisted ${activeClient.name}: ${cleanReason}`, actorName).catch(() => {});
                                  toast.success(`${activeClient.name} moved to Black-List & blocked.`);
                                } catch (err: any) {
                                  toast.error(err?.message || 'Failed to blacklist member.');
                                }
                              }
                            }}
                          >
                            <Ban className="h-3.5 w-3.5 mr-1" />
                            {isClientBlacklisted(activeClient) ? 'Remove Blacklist' : 'Blacklist / Reject'}
                          </Button>
                        )}
                        {canDownloadContract && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 text-xs font-semibold px-2.5 text-blue-600 hover:bg-blue-50 hover:text-blue-700"
                            onClick={handleDownloadContract}
                            title="Download Contract (PDF)"
                          >
                            <FileText className="h-3.5 w-3.5 mr-1" /> <span className="sm:hidden">Contract PDF</span><span className="hidden sm:inline">Download Contract (PDF)</span>
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs font-semibold px-3"
                          onClick={() => setIsEditing(!isEditing)}
                        >
                          {isEditing ? 'Cancel' : 'Edit'}
                        </Button>
                      </div>
                    </div>

                    <div className="p-3 sm:p-5 space-y-4 sm:space-y-5">
                      {/* Member Profile Photo & Webcam Capture Bar */}
                      <div className="p-3 sm:p-3.5 rounded-xl border bg-muted/20 flex flex-wrap items-center justify-between gap-3">
                        <MemberPhotoCapture
                          client={activeClient}
                          onUpdateClient={updateClient}
                          size="lg"
                          showMissingAlert={true}
                          staffName={currentUser?.name || currentUser?.email || 'Staff'}
                        />
                        <div className="text-right hidden sm:block">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                            Member Verification Photo
                          </span>
                          <span className="text-xs text-muted-foreground">
                            Displayed automatically on the Check-in Desk when scanning QR or Member ID
                          </span>
                        </div>
                      </div>

                      {/* Horizontal 4-Column Core Fields Grid */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                        <div className="space-y-1">
                          <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Name</Label>
                          <Input
                            type="text"
                            className="h-9 text-sm bg-background rounded-lg"
                            defaultValue={activeClient.name}
                            disabled={getTenantId().toLowerCase().includes('inzan') && !isEditing}
                            onChange={(e) => debouncedUpdate(activeClient.id, { name: e.target.value })}
                            placeholder="Member name"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Phone</Label>
                          <Input
                            type="text"
                            className="h-9 text-sm bg-background rounded-lg"
                            defaultValue={activeClient.phone}
                            disabled={getTenantId().toLowerCase().includes('inzan') && !isEditing}
                            onChange={(e) => debouncedUpdate(activeClient.id, { phone: e.target.value })}
                            placeholder="Phone number"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Status</Label>
                          <select
                            className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60"
                            defaultValue={activeClient.status}
                            disabled={getTenantId().toLowerCase().includes('inzan') && !isEditing}
                            onChange={(e) => updateClient(activeClient.id, { status: e.target.value as any })}
                          >
                            <option value="Active">Active</option>
                            <option value="Nearly Expired">Nearly Expired</option>
                            <option value="Expired">Expired</option>
                            <option value="Hold">Hold</option>
                          </select>
                        </div>
                        {!(isInzanTenant || branches.length <= 1) && (
                          <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Branch</Label>
                            <select
                              className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60"
                              defaultValue={activeClient.branch || ''}
                              disabled={getTenantId().toLowerCase().includes('inzan') && !isEditing}
                              onChange={(e) => updateClient(activeClient.id, { branch: e.target.value as any })}
                            >
                              <option value="" disabled>Select Branch</option>
                              {branches.map((b) => (
                                <option key={b} value={b}>
                                  {b}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        <div className="space-y-1">
                          <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Points</Label>
                          <Input
                            type="number"
                            className="h-9 rounded-lg bg-background text-sm px-3"
                            defaultValue={activeClient.points}
                            placeholder="0"
                            disabled={getTenantId().toLowerCase().includes('inzan') && !isEditing}
                            onChange={(e) => updateClient(activeClient.id, { points: parseInt(e.target.value) || 0 })}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Date of Birth</Label>
                          <Input
                            type="date"
                            className="h-9 rounded-lg bg-background text-sm px-3"
                            defaultValue={activeClient.dateOfBirth ? safeFormatDate(activeClient.dateOfBirth, 'yyyy-MM-dd', '') : ''}
                            disabled={getTenantId().toLowerCase().includes('inzan') && !isEditing}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateClient(activeClient.id, { dateOfBirth: val ? safeIsoDate(val) : '' });
                            }}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Gender</Label>
                          <select
                            className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60"
                            value={activeClient.gender || ''}
                            disabled={getTenantId().toLowerCase().includes('inzan') && !isEditing}
                            onChange={(e) => updateClient(activeClient.id, { gender: e.target.value as any })}
                          >
                            <option value="" disabled>Select Gender</option>
                            <option value="Male">Male</option>
                            <option value="Female">Female</option>
                            <option value="Other">Other</option>
                            <option value="Prefer not to say">Prefer not to say</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Category</Label>
                          <select
                            className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60"
                            value={activeClient.memberCategory ? normalizeMemberCategory(activeClient.memberCategory) : ''}
                            disabled={getTenantId().toLowerCase().includes('inzan') && !isEditing}
                            onChange={(e) => updateClient(activeClient.id, { memberCategory: e.target.value as any })}
                          >
                            <option value="" disabled>Select Category</option>
                            {MEMBER_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>{cat}</option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1 sm:col-span-2 lg:col-span-2">
                          <div className="flex items-center justify-between">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Assigned Sales Rep</Label>
                            {isInzanTenant && Boolean(activeClient.assignedTo && activeClient.assignedTo !== 'unassigned') && !canReassignMemberSalesRep(currentUser) && (
                              <Badge variant="outline" className="text-[10px] text-amber-500 border-amber-500/30">
                                🔒 Locked
                              </Badge>
                            )}
                          </div>
                          <select
                            className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60 disabled:cursor-not-allowed"
                            value={activeClient.assignedTo || 'unassigned'}
                            disabled={(isInzanTenant && Boolean(activeClient.assignedTo && activeClient.assignedTo !== 'unassigned') && !canReassignMemberSalesRep(currentUser)) || !isEditing}
                            onChange={(e) => updateClient(activeClient.id, { assignedTo: e.target.value === 'unassigned' ? '' : e.target.value })}
                          >
                            <option value="unassigned">Unassigned</option>
                            {users
                              .filter((u) => isAssignableSalesUser(u) && (u.status !== 'nonworking' || u.id === activeClient.assignedTo))
                              .map((rep) => (
                                <option key={rep.id} value={rep.id}>
                                  {rep.name || rep.email || 'Unknown'}
                                </option>
                              ))}
                          </select>
                        </div>
                        <div className="space-y-1 sm:col-span-2 lg:col-span-2">
                          {(() => {
                            const isActiveClientSgfOnly =
                              isInzanTenant && shouldRestrictClientCoachToSgf(activeClient, packages);
                            const drawerCoachOptions = isActiveClientSgfOnly
                              ? sgfInstructors
                              : availableCoaches;
                            return (
                              <>
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                  {isActiveClientSgfOnly
                                    ? 'Assigned SGF Instructor'
                                    : 'Assigned Coach / Trainer'}
                                </Label>
                                <select
                                  className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                                  value={
                                    activeClient.assignedCoachId &&
                                    drawerCoachOptions.some((c) => c.id === activeClient.assignedCoachId)
                                      ? activeClient.assignedCoachId
                                      : drawerCoachOptions.find(
                                          (c) =>
                                            c.name.toLowerCase() ===
                                            (
                                              activeClient.assignedCoachName ||
                                              (activeClient as any).trainerName ||
                                              ''
                                            ).toLowerCase()
                                        )?.id || 'unassigned'
                                  }
                                  onChange={async (e) => {
                                    const val = e.target.value;
                                    await assignMemberToCoach(activeClient.id, val);
                                    const cObj = drawerCoachOptions.find((c) => c.id === val);
                                    toast.success(
                                      val === 'unassigned'
                                        ? 'Coach unassigned from member.'
                                        : `Assigned ${activeClient.name} to ${
                                            isActiveClientSgfOnly ? 'SGF Instructor' : 'Coach'
                                          } ${cObj?.name || val}!`
                                    );
                                  }}
                                >
                                  <option value="unassigned">Unassigned</option>
                                  {drawerCoachOptions.map((coach) => (
                                    <option key={coach.id} value={coach.id}>
                                      {coach.name}
                                      {!isActiveClientSgfOnly && coach.branch ? ` (${coach.branch})` : ''}
                                    </option>
                                  ))}
                                </select>
                              </>
                            );
                          })()}
                        </div>
                        <div className="space-y-2 sm:col-span-2 lg:col-span-2">
                          <div className="flex items-center justify-between">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                              <Users className="h-3.5 w-3.5 text-primary" />
                              Linked Family / Siblings ({(activeClient.linkedClientIds || []).length})
                            </Label>
                          </div>

                          {/* Currently Linked */}
                          <div className="flex flex-wrap gap-2">
                            {(activeClient.linkedClientIds || []).map(linkedId => {
                              const familyPool = (allClients && allClients.length > 0 ? allClients : clients) || [];
                              const linkedC = familyPool.find(c => c.id === linkedId);
                              return (
                                <div key={linkedId} className="flex items-center gap-1.5 bg-muted/40 border px-2.5 py-1 rounded-lg text-xs">
                                  <span className="font-semibold">
                                    {linkedC?.name || (isRawDatabaseDocId(linkedId) ? 'Linked Family Member' : linkedId)}
                                  </span>
                                  {linkedC && (
                                    <span className="text-[10px] text-muted-foreground">({getMemberCategory(linkedC)})</span>
                                  )}
                                  <button 
                                    className="text-primary hover:underline text-[10px] ml-1"
                                    onClick={() => setActiveClientId(linkedId)}
                                    title="View Profile"
                                  >
                                    View
                                  </button>
                                  <button 
                                    className="text-emerald-600 hover:underline text-[10px] ml-1 font-medium"
                                    onClick={() => {
                                      setRenewDialogClientId(linkedId);
                                      setRenewPkgName(linkedC?.packageType || '');
                                    }}
                                    title="Quick Renew Sibling"
                                  >
                                    Renew
                                  </button>
                                  <button onClick={() => updateClient(activeClient.id, { linkedClientIds: activeClient.linkedClientIds?.filter(id => id !== linkedId) })}>
                                    <X className="h-3 w-3 hover:text-red-500 ml-1" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>

                          {/* Detected unlinked siblings sharing phone/parentId */}
                          {(() => {
                            const rawPhone = String(activeClient.phone || '').replace(/[^0-9]/g, '').slice(-9);
                            const rawParentPhone = String((activeClient as any).parentPhone || '').replace(/[^0-9]/g, '').slice(-9);
                            const familyPool = (allClients && allClients.length > 0 ? allClients : clients) || [];
                            const unlinkedSiblings = familyPool.filter(c => {
                              if (c.id === activeClient.id) return false;
                              if (c.isDeleted || c.status === 'Merged' || (c as any).mergedInto) return false;
                              if ((activeClient.linkedClientIds || []).includes(c.id)) return false;
                              const cPhone = String(c.phone || '').replace(/[^0-9]/g, '').slice(-9);
                              const cParentPhone = String((c as any).parentPhone || '').replace(/[^0-9]/g, '').slice(-9);
                              if (rawPhone.length >= 8 && (cPhone === rawPhone || cParentPhone === rawPhone)) return true;
                              if (rawParentPhone.length >= 8 && (cPhone === rawParentPhone || cParentPhone === rawParentPhone)) return true;
                              if ((activeClient as any).parentId && (c as any).parentId === (activeClient as any).parentId) return true;
                              return false;
                            });

                            if (unlinkedSiblings.length === 0) return null;

                            const activeNormName = (activeClient.name || '').trim().toLowerCase();
                            const matchingSiblings = unlinkedSiblings.filter(s => {
                              const sNorm = (s.name || '').trim().toLowerCase();
                              return sNorm === activeNormName || sNorm.includes(activeNormName) || activeNormName.includes(sNorm);
                            });

                            const handleMergeSibling = async (sib: Client) => {
                              if (!window.confirm(`Merge ${sib.name}'s packages and cards into ${activeClient.name}? This will unify the profile and archive the duplicate account.`)) {
                                return;
                              }
                              try {
                                const existingPkgs = activeClient.packages || [];
                                const incomingPkgs = sib.packages || [];
                                const combinedPkgs = [...existingPkgs];
                                incomingPkgs.forEach(ip => {
                                  const isDup = combinedPkgs.some(ep => ep.packageName === ip.packageName && ep.startDate === ip.startDate && ep.endDate === ip.endDate);
                                  if (!isDup) {
                                    combinedPkgs.push({
                                      ...ip,
                                      id: `pkg-m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                                      barcode: ip.barcode || sib.barcode || undefined
                                    });
                                  }
                                });

                                const newBarcodes = Array.from(new Set([
                                  ...(activeClient.secondaryBarcodes || []),
                                  ...(sib.secondaryBarcodes || []),
                                  sib.barcode,
                                  sib.cardId,
                                  sib.memberId
                                ].filter(b => b && typeof b === 'string' && !b.includes('[object Object]')) as string[]));

                                await updateClient(activeClient.id, {
                                  packages: combinedPkgs,
                                  secondaryBarcodes: newBarcodes,
                                  mergedClientIds: Array.from(new Set([...(activeClient.mergedClientIds || []), sib.id]))
                                });

                                await updateClient(sib.id, {
                                  status: 'Merged',
                                  mergedInto: activeClient.id,
                                  mergedReason: 'Manual in-app PT/SGF package consolidation'
                                });

                                toast.success(`Merged ${sib.name}'s packages into this profile!`);
                              } catch (err) {
                                console.error('Error merging client:', err);
                                toast.error('Failed to merge client profile.');
                              }
                            };

                            const handleMergeAllMatching = async () => {
                              if (!window.confirm(`Merge all ${matchingSiblings.length} matching PT/SGF duplicate profile(s) into ${activeClient.name}? All packages, cards, and barcodes will be unified.`)) {
                                return;
                              }
                              try {
                                let combinedPkgs = [...(activeClient.packages || [])];
                                let combinedBarcodes = new Set<string>([
                                  ...(activeClient.secondaryBarcodes || []),
                                  activeClient.barcode || '',
                                  activeClient.cardId || '',
                                  activeClient.memberId || ''
                                ].filter(b => b && typeof b === 'string' && !b.includes('[object Object]')));

                                const mergedIds: string[] = [...(activeClient.mergedClientIds || [])];

                                for (const sib of matchingSiblings) {
                                  (sib.packages || []).forEach(ip => {
                                    const isDup = combinedPkgs.some(ep => ep.packageName === ip.packageName && ep.startDate === ip.startDate && ep.endDate === ip.endDate);
                                    if (!isDup) {
                                      combinedPkgs.push({
                                        ...ip,
                                        id: `pkg-m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                                        barcode: ip.barcode || sib.barcode || undefined
                                      });
                                    }
                                  });

                                  if (sib.barcode) combinedBarcodes.add(sib.barcode);
                                  if (sib.cardId) combinedBarcodes.add(sib.cardId);
                                  if (sib.memberId && typeof sib.memberId === 'string' && !sib.memberId.includes('[object Object]')) combinedBarcodes.add(sib.memberId);
                                  (sib.secondaryBarcodes || []).forEach(b => b && combinedBarcodes.add(b));
                                  mergedIds.push(sib.id);

                                  await updateClient(sib.id, {
                                    status: 'Merged',
                                    mergedInto: activeClient.id,
                                    mergedReason: 'Bulk manual PT/SGF consolidation'
                                  });
                                }

                                await updateClient(activeClient.id, {
                                  packages: combinedPkgs,
                                  secondaryBarcodes: Array.from(combinedBarcodes).filter(Boolean) as string[],
                                  mergedClientIds: Array.from(new Set(mergedIds))
                                });

                                toast.success(`Unified all ${matchingSiblings.length} matching PT/SGF profile(s) into this account!`);
                              } catch (err) {
                                console.error('Bulk merge error:', err);
                                toast.error('Failed to complete bulk merge.');
                              }
                            };

                            return (
                              <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs space-y-2">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <p className="font-semibold text-amber-600 dark:text-amber-400 text-[11px] flex items-center gap-1.5">
                                    <span>💡 Detected {unlinkedSiblings.length} profile{unlinkedSiblings.length > 1 ? 's' : ''} sharing phone:</span>
                                  </p>
                                  {matchingSiblings.length > 0 && (
                                    <Button
                                      size="sm"
                                      variant="default"
                                      className="h-6 px-2 text-[10px] font-bold bg-amber-600 hover:bg-amber-700 text-white shadow-xs"
                                      onClick={handleMergeAllMatching}
                                    >
                                      ⚡ Consolidate {matchingSiblings.length} Duplicate Account{matchingSiblings.length > 1 ? 's' : ''}
                                    </Button>
                                  )}
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  {unlinkedSiblings.map(sib => {
                                    const sibCode = sib.memberId || sib.barcode || '';
                                    const isSgfCode = /^q/i.test(sibCode);
                                    const isPtYouthCode = /^o/i.test(sibCode);
                                    const isSameName = (sib.name || '').trim().toLowerCase() === activeNormName;

                                    return (
                                      <div key={sib.id} className="flex items-center gap-2 bg-background/80 px-2.5 py-1.5 rounded-lg border text-[11px]">
                                        <div className="flex items-center gap-1.5">
                                          <span className="font-bold text-foreground">{sib.name}</span>
                                          {isSgfCode && (
                                            <Badge className="bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[9px] px-1 py-0 h-4 font-mono">
                                              SGF: {sibCode}
                                            </Badge>
                                          )}
                                          {isPtYouthCode && (
                                            <Badge className="bg-purple-500/15 text-purple-400 border border-purple-500/30 text-[9px] px-1 py-0 h-4 font-mono">
                                              PT Youth: {sibCode}
                                            </Badge>
                                          )}
                                          <span className="text-[10px] text-muted-foreground">
                                            ({(sib.packages || []).length} pkg{sib.packages?.length !== 1 ? 's' : ''})
                                          </span>
                                        </div>

                                        <div className="flex items-center gap-1">
                                          {isSameName || isSgfCode || isPtYouthCode ? (
                                            <Button 
                                              size="sm" 
                                              variant="default" 
                                              className="h-5 px-1.5 text-[10px] font-bold bg-amber-600 hover:bg-amber-700 text-white"
                                              onClick={() => handleMergeSibling(sib)}
                                              title="Merge this profile's packages into the active member"
                                            >
                                              ⚡ Merge
                                            </Button>
                                          ) : null}
                                          <Button 
                                            size="sm" 
                                            variant="outline" 
                                            className="h-5 px-1.5 text-[10px]"
                                            onClick={() => {
                                              const currentLinked = activeClient.linkedClientIds || [];
                                              updateClient(activeClient.id, { linkedClientIds: Array.from(new Set([...currentLinked, sib.id])), linkedAccount: true });
                                              const sibLinked = sib.linkedClientIds || [];
                                              updateClient(sib.id, { linkedClientIds: Array.from(new Set([...sibLinked, activeClient.id])), linkedAccount: true });
                                            }}
                                            title="Link as a separate family member sharing phone"
                                          >
                                            + Link
                                          </Button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })()}

                          {/* Manual link dropdown */}
                          <select
                            className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                            value=""
                            onChange={(e) => {
                              const targetId = e.target.value;
                              if (targetId) {
                                const newLinked = [...(activeClient.linkedClientIds || []), targetId];
                                updateClient(activeClient.id, { linkedClientIds: Array.from(new Set(newLinked)), linkedAccount: true });
                                const pool = (allClients && allClients.length > 0 ? allClients : clients) || [];
                                const targetObj = pool.find(c => c.id === targetId);
                                if (targetObj) {
                                  updateClient(targetId, {
                                    linkedClientIds: Array.from(new Set([...(targetObj.linkedClientIds || []), activeClient.id])),
                                    linkedAccount: true,
                                  });
                                }
                              }
                            }}
                          >
                            <option value="">+ Link another client manually...</option>
                            {((allClients && allClients.length > 0 ? allClients : clients) || [])
                              .filter(c => c.id !== activeClient.id && !c.isDeleted && c.status !== 'Merged' && !(activeClient.linkedClientIds || []).includes(c.id))
                              .map(c => (
                                <option key={c.id} value={c.id}>{c.name} ({c.phone || 'No Phone'}) - {getMemberCategory(c)}</option>
                              ))}
                          </select>
                        </div>
                      </div>

                      {/* Additional whitelabeling fields (Horizontal 4-Column Grid) */}
                      <div className="pt-4 border-t space-y-3">
                        <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Additional Information</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                          <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">National ID</Label>
                            <Input
                              type="text"
                              className="h-9 text-sm bg-background rounded-lg"
                              defaultValue={activeClient.nationalId || ''}
                              onChange={(e) => debouncedUpdate(activeClient.id, { nationalId: e.target.value })}
                              placeholder="National ID"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Email</Label>
                            <Input
                              type="email"
                              className="h-9 text-sm bg-background rounded-lg"
                              defaultValue={activeClient.email || ''}
                              onChange={(e) => debouncedUpdate(activeClient.id, { email: e.target.value })}
                              placeholder="Email address"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Backup Phone</Label>
                            <Input
                              type="text"
                              className="h-9 text-sm bg-background rounded-lg"
                              defaultValue={activeClient.backupPhone || ''}
                              onChange={(e) => debouncedUpdate(activeClient.id, { backupPhone: e.target.value })}
                              placeholder="Backup phone number"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Military/Civilian Status</Label>
                            <select
                              className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                              defaultValue={activeClient.civilianOrMilitary || 'None'}
                              onChange={(e) => updateClient(activeClient.id, { civilianOrMilitary: e.target.value as any })}
                            >
                              <option value="None">None</option>
                              <option value="Civilian">Civilian</option>
                              <option value="Military">Military</option>
                            </select>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Lead Advertising Source</Label>
                            <select
                              className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                              defaultValue={activeClient.advertisingSource || ''}
                              onChange={(e) => updateClient(activeClient.id, { advertisingSource: e.target.value })}
                            >
                              <option value="">Select source</option>
                              <option value="Call in">Call in</option>
                              <option value="Walk-in">Walk-in</option>
                              <option value="Word Of Mouth">Word Of Mouth</option>
                              <option value="Instagram">Instagram</option>
                              <option value="ADS">ADS</option>
                              <option value="Facebook">Facebook</option>
                              <option value="Website">Website</option>
                              <option value="Google">Google</option>
                              <option value="Other">Other</option>
                            </select>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Referred By Name/ID</Label>
                            <Input
                              type="text"
                              className="h-9 text-sm bg-background rounded-lg"
                              defaultValue={activeClient.referredByName || activeClient.referredBy || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                debouncedUpdate(activeClient.id, { referredByName: val, referredBy: val });
                              }}
                              placeholder="Referred by details"
                            />
                          </div>
                          {getTenantId().toLowerCase().includes('inzan') && (
                            <>
                              <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Emergency Contact Name</Label>
                                <Input
                                  type="text"
                                  className="h-9 text-sm bg-background rounded-lg"
                                  defaultValue={activeClient.emergencyContactName || ''}
                                  onChange={(e) => debouncedUpdate(activeClient.id, { emergencyContactName: e.target.value })}
                                  placeholder="Emergency Contact Name"
                                />
                              </div>
                              <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Civil Status</Label>
                                <select
                                  className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                                  defaultValue={activeClient.civilStatus || ''}
                                  onChange={(e) => updateClient(activeClient.id, { civilStatus: e.target.value })}
                                >
                                  <option value="">Select status</option>
                                  <option value="Single">Single</option>
                                  <option value="Married">Married</option>
                                  <option value="Divorced">Divorced</option>
                                  <option value="Widowed">Widowed</option>
                                </select>
                              </div>
                              <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Barcode</Label>
                                <Input
                                  type="text"
                                  className="h-9 text-sm bg-background rounded-lg"
                                  defaultValue={activeClient.barcode || ''}
                                  onChange={(e) => debouncedUpdate(activeClient.id, { barcode: e.target.value })}
                                  placeholder="Barcode"
                                />
                              </div>
                              <div className="space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Card ID</Label>
                                <Input
                                  type="text"
                                  className="h-9 text-sm bg-background rounded-lg"
                                  defaultValue={activeClient.cardId || ''}
                                  onChange={(e) => debouncedUpdate(activeClient.id, { cardId: e.target.value })}
                                  placeholder="Card ID"
                                />
                              </div>
                              {activeClient.legacyNotes && (
                                <div className="space-y-1 sm:col-span-2 lg:col-span-4">
                                  <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Legacy Notes</Label>
                                  <Textarea
                                    className="text-xs bg-background rounded-lg resize-none min-h-[70px]"
                                    value={activeClient.legacyNotes}
                                    readOnly
                                    placeholder="Imported notes"
                                  />
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      {/* Portal Access Control */}
                      <div className="border-t pt-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-3">
                          <Label className="text-[10px] font-bold uppercase tracking-wider text-primary">Portal Access</Label>
                          {activeClient.portalUserId ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-xs font-semibold text-emerald-600 flex items-center gap-1">
                                <CheckCircle className="h-3.5 w-3.5" /> Portal Active
                              </p>
                              <p className="text-[10px] text-muted-foreground font-mono select-all cursor-pointer" title="Click to copy login info">
                                (Login ID: #{getPreferredMemberCode(activeClient, isInzanTenant) || activeClient.id} · Default Pass: 12345678)
                              </p>
                            </div>
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              No portal access enabled yet (Login ID: #{getPreferredMemberCode(activeClient, isInzanTenant) || activeClient.id} · Default Pass: 12345678).
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {!activeClient.portalUserId && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-xs font-bold text-primary border-primary/20 hover:border-primary/40"
                              disabled={isActivatingPortal === activeClient.id || isResettingPortalPassword === activeClient.id}
                              onClick={async () => {
                                const effMemberId = getPreferredMemberCode(activeClient, isInzanTenant) || activeClient.id;
                                setIsActivatingPortal(activeClient.id);
                                try {
                                  await createClientAccount(activeClient.id, effMemberId, activeClient.name, activeClient.phone);
                                  toast.success(`Portal access enabled for ${activeClient.name}! Login ID: #${effMemberId} | Default password: 12345678`);
                                } catch (err: any) {
                                  toast.error('Failed to enable portal access: ' + err.message);
                                } finally {
                                  setIsActivatingPortal(null);
                                }
                              }}
                            >
                              {isActivatingPortal === activeClient.id ? 'Activating...' : 'Enable Access'}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-xs font-bold text-indigo-600 dark:text-indigo-400 border-indigo-500/30 hover:bg-indigo-500/10 gap-1"
                            disabled={isResettingPortalPassword === activeClient.id || isActivatingPortal === activeClient.id}
                            onClick={async () => {
                              const effMemberId = getPreferredMemberCode(activeClient, isInzanTenant) || activeClient.id;
                              setIsResettingPortalPassword(activeClient.id);
                              try {
                                await resetClientPortalPassword(
                                  activeClient.id,
                                  effMemberId,
                                  activeClient.name,
                                  activeClient.portalUserId,
                                  activeClient.phone
                                );
                                toast.success(`Portal password reset to 12345678 for ${activeClient.name} (Login ID: #${effMemberId})`);
                              } catch (err: any) {
                                toast.error('Failed to reset portal password: ' + err.message);
                              } finally {
                                setIsResettingPortalPassword(null);
                              }
                            }}
                          >
                            <RotateCcw className={`h-3 w-3 ${isResettingPortalPassword === activeClient.id ? 'animate-spin' : ''}`} />
                            {isResettingPortalPassword === activeClient.id ? 'Resetting...' : 'Reset Password (12345678)'}
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* SECTION 2: PACKAGES SUMMARY & MEMBER FEEDBACK (FULL-WIDTH HORIZONTAL SPREAD) */}
                  <div className="rounded-2xl border-2 border-border/80 bg-card shadow-sm overflow-hidden text-left">
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/30 border-b px-5 py-3">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="text-[10px] font-black uppercase tracking-wider bg-emerald-500/10 text-emerald-600 border-emerald-500/30">
                          Section 2
                        </Badge>
                        <p className="text-xs font-bold uppercase tracking-widest text-foreground">
                          Packages Summary &amp; Front-Desk Feedback
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setMemberProfileTab('benefits')}
                          className="h-7 text-xs font-bold gap-1 border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10"
                        >
                          <CheckCircle className="h-3.5 w-3.5" /> View Member Benefits →
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => setMemberProfileTab('packages')}
                          className="h-7 text-xs font-bold gap-1"
                        >
                          Manage Packages &amp; Invites →
                        </Button>
                      </div>
                    </div>

                    <div className="p-5">
                      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                        {/* Read-Only Primary & Secondary Package Summary Card */}
                        {(() => {
                          const rawC = activeClient as any;
                          const allPkgs: any[] = Array.isArray(activeClient.packages) ? activeClient.packages : [];
                          const isSecPkg = (p: any) => {
                            const n = String(p?.packageName || '').toLowerCase();
                            const cat = String(p?.category || '').toLowerCase();
                            return p?.hierarchy === 'Secondary' || cat.includes('pt') || cat.includes('personal training') || n.includes('pt') || n.includes('private') || n.includes('sgf') || n.includes('nutrition') || n.includes('physio');
                          };
                          const primaryPkg = allPkgs.find(p => !isSecPkg(p) && p.status === 'Active') || allPkgs.find(p => !isSecPkg(p)) || allPkgs[0] || ({ packageName: activeClient.packageType, startDate: activeClient.startDate, endDate: activeClient.membershipExpiry, createdAt: activeClient.createdAt, createdBy: rawC.createdByName || rawC.salesName } as any);
                          const secondaryPkgs = allPkgs.filter(p => p !== primaryPkg && isSecPkg(p));
                          const secondaryLabel = secondaryPkgs[0]?.packageName || rawC.secondaryPackageType || null;
                          const daysRem = typeof rawC.daysRemaining === 'number'
                            ? rawC.daysRemaining
                            : primaryPkg?.endDate && toValidDate(primaryPkg.endDate)
                              ? differenceInDays(toValidDate(primaryPkg.endDate)!, new Date())
                              : null;

                          const isAdminUser =
                            isManagerOrSama ||
                            currentUser?.role === 'admin' ||
                            currentUser?.role === 'super_admin' ||
                            currentUser?.role === 'manager';

                          const showSecondaryPackages = features?.secondaryPackages !== undefined ? features.secondaryPackages : isInzanTenant;

                          return (
                            <div className="p-4 rounded-xl border border-primary/30 bg-primary/5 space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <span className="text-[10px] font-bold uppercase tracking-wider text-primary block">
                                    {showSecondaryPackages ? 'Primary & Secondary Packages' : 'Primary Membership Package'} {isAdminUser ? '(Admin Quick-Change Enabled)' : '(Read-Only on Overview)'}
                                  </span>
                                  <span className="text-[11px] text-muted-foreground">
                                    {isAdminUser
                                      ? 'As a CRM Admin, you can change any member package below or in the Packages & Invites tab at any time.'
                                      : 'Packages are locked from random profile edits (<24h creation lock enforced in Packages tab).'}
                                  </span>
                                </div>
                                <div className="flex flex-wrap gap-1">
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="h-7 text-[10px] bg-blue-500/10 text-blue-600 hover:bg-blue-500/20 border-blue-200"
                                    onClick={() => {
                                      setUpgradeDialogClientId(activeClient.id);
                                      setUpgradePkgName('');
                                      setUpgradeStartDate(format(new Date(), 'yyyy-MM-dd'));
                                    }}
                                  >
                                    <ArrowUpDown className="h-3 w-3 mr-1" /> Upgrade
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="h-7 text-[10px] bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 border-emerald-200"
                                    onClick={() => {
                                      setRenewDialogClientId(activeClient.id);
                                      setRenewPkgName('');
                                      setRenewStartDate(format(new Date(), 'yyyy-MM-dd'));
                                    }}
                                  >
                                    <RefreshCw className="h-3 w-3 mr-1" /> Renew
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="h-7 text-[10px] bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 border-emerald-200 font-bold"
                                    onClick={() => {
                                      if (resolvedSimpleMode) {
                                        setSimpleWizardClient(activeClient);
                                        setSimpleWizardOpen(true);
                                        return;
                                      }
                                      setAddPackageDialogClientId(activeClient.id);
                                      setAddPackageName('');
                                      setAddPackageStartDate(format(new Date(), 'yyyy-MM-dd'));
                                      setAddPackageAmount('');
                                      setAddPackageMethod('Cash');
                                      setAddPackageRecordPayment(true);
                                    }}
                                  >
                                    <Plus className="h-3 w-3 mr-1" /> Add Package
                                  </Button>
                                </div>
                              </div>

                              <div className={`grid grid-cols-1 ${showSecondaryPackages ? 'sm:grid-cols-2' : ''} gap-2.5`}>
                                <div className="p-3 rounded-lg border bg-background space-y-1.5">
                                  <div className="flex items-center justify-between gap-1">
                                    <Badge className="bg-emerald-600 text-white text-[9px] font-bold uppercase">Primary Package</Badge>
                                    {daysRem !== null && (
                                      <Badge variant="outline" className={`text-[10px] font-mono font-bold ${daysRem <= 0 ? 'text-rose-600 border-rose-500/30' : daysRem <= 7 ? 'text-amber-600 border-amber-500/30' : 'text-emerald-600 border-emerald-500/30'}`}>
                                        {daysRem > 0 ? `${daysRem}d left to renew` : 'Expired'}
                                      </Badge>
                                    )}
                                  </div>
                                  <p className="text-xs font-black text-foreground truncate">{primaryPkg?.packageName || activeClient.packageType || 'No Primary Package'}</p>
                                  {isAdminUser && (
                                    <div className="pt-1">
                                      <Select
                                        value={primaryPkg?.packageName || activeClient.packageType || ''}
                                        onValueChange={(val) => {
                                          if (!val) return;
                                          const sysPkg = packages.find((p) => p.name === val);
                                          const staffName = currentUser?.name || currentUser?.email || 'Admin';
                                          const nowIso = new Date().toISOString();
                                          const baseStart = primaryPkg?.startDate || activeClient.startDate || nowIso.slice(0, 10);
                                          const nextEnd = sysPkg ? safeIsoDate(safeAddDays(baseStart, sysPkg.expiryDays)) : (primaryPkg?.endDate || activeClient.membershipExpiry || '');
                                          const nextSessions = sysPkg?.sessions ?? primaryPkg?.sessionsRemaining ?? 'unlimited';
                                          const updatedPkgs = allPkgs.length > 0
                                            ? allPkgs.map((p, idx) =>
                                                p === primaryPkg || idx === 0
                                                  ? {
                                                      ...p,
                                                      id: p.id || `pkg-${idx}`,
                                                      packageName: val,
                                                      startDate: baseStart,
                                                      endDate: nextEnd,
                                                      sessionsTotal: nextSessions,
                                                      sessionsRemaining: nextSessions,
                                                      lastModifiedBy: staffName,
                                                      lastModifiedAt: nowIso,
                                                    }
                                                  : p
                                              )
                                            : [
                                                {
                                                  id: 'primary-0',
                                                  packageName: val,
                                                  status: 'Active' as const,
                                                  startDate: baseStart,
                                                  endDate: nextEnd,
                                                  sessionsTotal: nextSessions,
                                                  sessionsRemaining: nextSessions,
                                                  createdAt: nowIso,
                                                  createdBy: staffName,
                                                  createdByName: staffName,
                                                },
                                              ];
                                          updateClientPackages(updatedPkgs);
                                          void addAuditLog('UPDATE', 'PACKAGE_RECORD', activeClient.id, `Admin changed primary package to "${val}" for ${activeClient.name}`, staffName);
                                          toast.success(`Primary package changed to "${val}"`);
                                        }}
                                      >
                                        <SelectTrigger className="h-7 text-[11px] bg-muted/30">
                                          <SelectValue placeholder="Change Primary Package..." />
                                        </SelectTrigger>
                                        <SelectContent>
                                          {dedupedVisiblePackages.map((p) => (
                                            <SelectItem key={p.id} value={p.name} className="text-xs">
                                              {isInzanTenant ? p.name : `${p.name} (${p.price.toLocaleString()} LE)`}
                                            </SelectItem>
                                          ))}
                                        </SelectContent>
                                      </Select>
                                    </div>
                                  )}
                                  <p className="text-[10px] text-muted-foreground font-mono">
                                    {primaryPkg?.startDate ? safeFormatDate(primaryPkg.startDate, 'dd MMM yyyy') : '—'} → {primaryPkg?.endDate ? safeFormatDate(primaryPkg.endDate, 'dd MMM yyyy') : '—'}
                                  </p>
                                  <p className="text-[10px] text-muted-foreground">
                                    Created By: <strong className="text-foreground">{primaryPkg?.createdByName || primaryPkg?.createdBy || rawC.createdByName || rawC.salesName || 'System'}</strong>
                                    {' • '}
                                    {primaryPkg?.createdAt ? safeFormatDate(primaryPkg.createdAt, 'dd MMM yyyy HH:mm') : 'Imported'}
                                  </p>
                                </div>

                                {showSecondaryPackages && (
                                  <div className="p-3 rounded-lg border bg-background space-y-1">
                                    <div className="flex items-center justify-between gap-1">
                                      <Badge variant="outline" className="border-purple-500/40 text-purple-600 dark:text-purple-400 text-[9px] font-bold uppercase">
                                        Secondary Package {secondaryPkgs.length > 1 ? `(${secondaryPkgs.length})` : ''}
                                      </Badge>
                                      {Number(rawC.paidPtSessionsRemaining || 0) > 0 && (
                                        <Badge variant="outline" className="text-[10px] font-mono font-bold text-purple-600 border-purple-500/30">
                                          {rawC.paidPtSessionsRemaining} PT left
                                        </Badge>
                                      )}
                                    </div>
                                    {secondaryLabel ? (
                                      <>
                                        <p className="text-xs font-black text-foreground truncate">{secondaryLabel}</p>
                                        <p className="text-[10px] text-muted-foreground font-mono">
                                          {secondaryPkgs[0]?.startDate ? safeFormatDate(secondaryPkgs[0].startDate, 'dd MMM yyyy') : 'Active Add-On'}
                                          {secondaryPkgs[0]?.endDate ? ` → ${safeFormatDate(secondaryPkgs[0].endDate, 'dd MMM yyyy')}` : ''}
                                        </p>
                                        <p className="text-[10px] text-muted-foreground">
                                          Created By: <strong className="text-foreground">{secondaryPkgs[0]?.createdByName || secondaryPkgs[0]?.createdBy || rawC.salesName || 'Staff'}</strong>
                                          {' • '}
                                          {secondaryPkgs[0]?.createdAt ? safeFormatDate(secondaryPkgs[0].createdAt, 'dd MMM yyyy HH:mm') : 'Recorded'}
                                        </p>
                                      </>
                                    ) : (
                                      <p className="text-xs text-muted-foreground italic py-2">No active secondary package assigned.</p>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })()}

                        {/* Member Feedback & Front-Desk Notes Box (Editable by Any Staff Member) */}
                        <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/5 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <div>
                              <span className="text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                                <MessageSquare className="h-3.5 w-3.5" /> Member Feedback &amp; Front-Desk Notes
                              </span>
                              <p className="text-[11px] text-muted-foreground">
                                Any staff member can update member feedback here at any time without unlocking profile fields.
                              </p>
                            </div>
                            {(activeClient as any).feedbackUpdatedBy && (
                              <Badge variant="outline" className="text-[10px] border-amber-500/30 text-amber-600">
                                By {(activeClient as any).feedbackUpdatedBy}
                              </Badge>
                            )}
                          </div>
                          <Textarea
                            value={memberFeedbackDraft}
                            onChange={(e) => setMemberFeedbackDraft(e.target.value)}
                            placeholder="Write member feedback, training preferences, medical notes, or front-desk reminders..."
                            className="text-xs bg-background min-h-[85px]"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] text-muted-foreground">
                              {(activeClient as any).feedbackUpdatedAt
                                ? `Last updated: ${safeFormatDate((activeClient as any).feedbackUpdatedAt, 'dd MMM yyyy HH:mm')}`
                                : 'Visible on member profile & reception check-in'}
                            </span>
                            <Button
                              size="sm"
                              disabled={isSavingFeedback}
                              className="h-8 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white"
                              onClick={async () => {
                                setIsSavingFeedback(true);
                                try {
                                  const nowIso = new Date().toISOString();
                                  const staffName = currentUser?.name || currentUser?.email || 'Staff';
                                  const trimmed = memberFeedbackDraft.trim();
                                  await updateClient(activeClient.id, {
                                    memberFeedback: trimmed,
                                    stickyNote: trimmed,
                                    receptionNote: trimmed,
                                    notes: trimmed,
                                    feedbackUpdatedAt: nowIso,
                                    feedbackUpdatedBy: staffName,
                                  } as any);
                                  if (trimmed) {
                                    await addComment(activeClient.id, `[Member Feedback] ${trimmed}`, staffName);
                                  }
                                  await addAuditLog('UPDATE', 'CLIENT', activeClient.id, `Updated member feedback for ${activeClient.name}`, staffName);
                                  toast.success('Member feedback saved!');
                                } catch (err) {
                                  console.error(err);
                                  toast.error('Failed to save member feedback.');
                                } finally {
                                  setIsSavingFeedback(false);
                                }
                              }}
                            >
                              {isSavingFeedback ? 'Saving...' : 'Save Feedback'}
                            </Button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </TabsContent>

                {/* ── DEDICATED MEMBER BENEFITS TAB (NEXT TO PACKAGES & INVITES) ── */}
                <TabsContent value="benefits" className="mt-0 outline-none p-5 space-y-6 text-left">
                  <div className="rounded-2xl border-2 border-primary/25 bg-card shadow-sm overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-primary/10 border-b border-primary/20 px-5 py-3.5">
                      <div>
                        <div className="flex items-center gap-2">
                          <Badge className="bg-primary text-primary-foreground text-[10px] font-black uppercase">
                            Member Benefits
                          </Badge>
                          <h3 className="text-sm font-black uppercase tracking-wider text-foreground">
                            Entitlements &amp; Benefits Wallet
                          </h3>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Track PT sessions, class trials, guest invitation passes, and freeze day allowances unlocked by this member&apos;s packages.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs font-bold"
                          onClick={() => setMemberProfileTab('packages')}
                        >
                          Manage Packages &amp; Invites →
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs font-bold"
                          onClick={() => setMemberProfileTab('freeze')}
                        >
                          Manage Freeze →
                        </Button>
                      </div>
                    </div>
                    <div className="p-5">
                      <MemberBenefitsWallet
                        client={activeClient}
                        packages={packages}
                        isAdminView={true}
                        clubName={branding?.companyName || (isInzanTenant ? 'Inzan Athletics' : 'Strike Boxing Club')}
                      />
                    </div>
                  </div>
                </TabsContent>

                {/* ── PACKAGES & INVITES TAB (2 DISTINCT VISUAL SECTIONS) ── */}
                <TabsContent value="packages" className="mt-0 outline-none p-5 space-y-6 text-left">
                    {/* Top Section Switcher Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/30 p-2 rounded-xl border border-border/80">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground px-2">
                          View Section:
                        </span>
                        <Button
                          size="sm"
                          variant={packagesSectionView === 'all' ? 'default' : 'outline'}
                          onClick={() => setPackagesSectionView('all')}
                          className="h-7 text-xs font-bold"
                        >
                          All Sections (2)
                        </Button>
                        <Button
                          size="sm"
                          variant={packagesSectionView === 'packages-referrals' ? 'default' : 'outline'}
                          onClick={() => setPackagesSectionView('packages-referrals')}
                          className="h-7 text-xs font-bold"
                        >
                          1. Packages &amp; Unlimited Referrals
                        </Button>
                        <Button
                          size="sm"
                          variant={packagesSectionView === 'guest-invitations' ? 'default' : 'outline'}
                          onClick={() => setPackagesSectionView('guest-invitations')}
                          className="h-7 text-xs font-bold"
                        >
                          2. Guest Invitations &amp; Visitor Log
                        </Button>
                      </div>
                      <Button
                        size="sm"
                        className="h-8 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                        onClick={() => {
                          if (resolvedSimpleMode) {
                            setSimpleWizardClient(activeClient);
                            setSimpleWizardOpen(true);
                            return;
                          }
                          setAddPackageDialogClientId(activeClient.id);
                          setAddPackageName('');
                          setAddPackageStartDate(format(new Date(), 'yyyy-MM-dd'));
                          setAddPackageAmount('');
                          setAddPackageMethod('Cash');
                          setAddPackageRecordPayment(true);
                        }}
                      >
                        <Plus className="h-3.5 w-3.5" /> Add Another Package
                      </Button>
                    </div>

                    {/* ══════════════════════════════════════════════════════════════
                        SECTION 1 CARD: PACKAGES, QUOTA & UNLIMITED REFERRALS HUB
                       ══════════════════════════════════════════════════════════════ */}
                    {(packagesSectionView === 'all' || packagesSectionView === 'packages-referrals') && (
                      <div className="rounded-2xl border-2 border-primary/25 bg-card shadow-md overflow-hidden">
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-primary/10 border-b border-primary/20 px-5 py-3.5">
                          <div>
                            <div className="flex items-center gap-2">
                              <Badge className="bg-primary text-primary-foreground text-[10px] font-black uppercase tracking-wider">
                                Section 1
                              </Badge>
                              <h3 className="text-sm font-black uppercase tracking-wider text-foreground">
                                Packages, Invitations Quota &amp; Unlimited Referrals ({(activeClient.packages || []).length || 1} Package{(activeClient.packages || []).length === 1 ? '' : 's'})
                              </h3>
                            </div>
                            <p className="text-xs text-muted-foreground mt-0.5">
                              Primary &amp; Secondary packages with creator audit trail, &lt;24h Same-Day Edit Lock, Upgrade/Renew/Transfer, Guest Pass Quota, and Unlimited Referrals.
                            </p>
                          </div>
                        </div>

                        <div className="p-5 space-y-5">
                          {(() => {
                            const resolvedClientPackages: ClientPackage[] =
                              activeClient.packages && activeClient.packages.length > 0
                                ? activeClient.packages.map((p, i) => ({ ...p, id: p.id || `pkg-${i}` }))
                                : activeClient.packageType
                                  ? [
                                      {
                                        id: 'primary-0',
                                        packageName: activeClient.packageType,
                                        status: (activeClient.status === 'Hold' ? 'Hold' : activeClient.status === 'Expired' ? 'Expired' : 'Active') as any,
                                        startDate: activeClient.startDate || (activeClient as any).joinDate || new Date().toISOString().slice(0, 10),
                                        endDate: activeClient.membershipExpiry || '',
                                        sessionsRemaining: typeof activeClient.sessionsRemaining === 'number' ? activeClient.sessionsRemaining : 365,
                                        sessionsTotal: 365,
                                        freezeDaysUsed: Number((activeClient as any).freezeDaysUsed || 0),
                                      } as ClientPackage,
                                    ]
                                  : [];
                            return resolvedClientPackages.map((pkg, idx) => {
                      const pkgNorm = String(pkg.packageName || activeClient.packageType || '').trim().toLowerCase();
                      const catMatch = packages.find(cp => (cp.name || '').trim().toLowerCase() === pkgNorm || cp.id === (pkg as any).packageId) as any;
                      const rawC = activeClient as any;
                      const pb = (pkg as any).benefits || {};
                      const cb = rawC.benefits || {};
                      const catB = catMatch?.benefits || {};

                      const freezeTotal = Number(pb.freezeAllowanceDays || (pkg as any).freezeAllowanceDays || catB.freezeAllowanceDays || catMatch?.freezeAllowanceDays || cb.freezeAllowanceDays || rawC.freezeAllowanceDays || 0);
                      const freezeUsed = Number(pb.freezeDaysUsed || (pkg as any).freezeDaysUsed || cb.freezeDaysUsed || rawC.freezeDaysUsed || 0);
                      const invTotal = Number(pb.guestInvitations || (pkg as any).guestInvitations || catB.guestInvitations || catMatch?.guestInvitations || cb.guestInvitations || rawC.guestInvitations || 0);
                      const invUsed = Number(pb.invitationsUsed || (pkg as any).invitationsUsed || cb.invitationsUsed || rawC.invitationsUsed || 0);
                      const freePtTotal = Number(pb.freePtSessions || (pkg as any).freePtSessions || catB.freePtSessions || catMatch?.freePtSessions || cb.freePtSessions || rawC.freePtSessions || 0);
                      const freePtUsed = Number(pb.freePtSessionsUsed || (pkg as any).freePtSessionsUsed || cb.freePtSessionsUsed || rawC.freePtSessionsUsed || 0);
                      const classTotal = Number(pb.freeClassTrials || (pkg as any).freeClassTrials || catB.freeClassTrials || catMatch?.freeClassTrials || cb.freeClassTrials || rawC.freeClassTrials || 0);
                      const classUsed = Number(pb.classTrialsUsed || (pkg as any).classTrialsUsed || cb.classTrialsUsed || rawC.classTrialsUsed || 0);

                      const createdRaw = (pkg as any).createdAt || activeClient.createdAt;
                      const createdDate = toValidDate(createdRaw);
                      const ageHours = createdDate ? (Date.now() - createdDate.getTime()) / (1000 * 60 * 60) : 999;
                      const isWithin24h = ageHours >= 0 && ageHours <= 24;
                      const isFinanceConfirmed = Boolean((pkg as any).financeConfirmed);
                      const isAdminUser =
                        isManagerOrSama ||
                        currentUser?.role === 'admin' ||
                        currentUser?.role === 'super_admin' ||
                        currentUser?.role === 'manager';
                      const canSameDayEdit = isAdminUser || (isWithin24h && !isFinanceConfirmed);
                      const hoursLeft = isWithin24h ? Math.max(1, Math.ceil(24 - ageHours)) : 0;

                      const allowSecondaryPackages = features?.secondaryPackages !== undefined ? features.secondaryPackages : isInzanTenant;
                      const isSecondaryPkg =
                        allowSecondaryPackages && (
                          (pkg as any).hierarchy === 'Secondary' ||
                          catMatch?.hierarchy === 'Secondary' ||
                          String((pkg as any).category || catMatch?.category || '').toLowerCase().includes('pt') ||
                          pkgNorm.includes('pt') ||
                          pkgNorm.includes('private') ||
                          pkgNorm.includes('sgf') ||
                          pkgNorm.includes('nutrition') ||
                          pkgNorm.includes('physio')
                        );

                      const creatorDisplay =
                        (pkg as any).createdByName ||
                        (pkg as any).createdBy ||
                        rawC.createdByName ||
                        rawC.salesName ||
                        'System Import';

                      return (
                        <div key={pkg.id || idx} className={`p-5 bg-background rounded-xl border border-l-4 ${isSecondaryPkg ? 'border-l-purple-500' : 'border-l-emerald-500'} shadow-sm space-y-4`}>
                          {/* Header + Hierarchy + Same-Day Edit Lock Status */}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge className={isSecondaryPkg ? 'bg-purple-600 text-white text-[10px] font-bold uppercase' : 'bg-emerald-600 text-white text-[10px] font-bold uppercase'}>
                                {isSecondaryPkg ? 'Secondary Package (PT / Add-On)' : 'Primary Membership'}
                              </Badge>
                              <Badge variant={pkg.status === 'Active' ? 'default' : 'secondary'} className="text-[10px] font-bold">
                                #{idx + 1} • {pkg.status}
                              </Badge>
                              {isAdminUser ? (
                                <Badge variant="outline" className="text-[10px] bg-primary/10 text-primary border-primary/30 font-bold">
                                  👑 Admin Edit Unlocked (CRM Admin can change package anytime)
                                </Badge>
                              ) : canSameDayEdit ? (
                                <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-600 border-emerald-500/30 font-bold">
                                  🔓 Same-Day Edit Open ({hoursLeft}h left • Unconfirmed by Accounting)
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="text-[10px] bg-amber-500/10 text-amber-600 border-amber-500/30 font-bold">
                                  🔒 {isFinanceConfirmed ? 'Edit Locked (Confirmed by Accounting)' : 'Edit Locked (>24h Creation Window Expired)'}
                                </Badge>
                              )}
                            </div>
                            <span className="text-sm font-black font-mono text-primary">
                              {String(pkg.sessionsRemaining) === 'unlimited' ? '∞ Unlimited' : `${pkg.sessionsRemaining ?? 0} Sessions`}
                            </span>
                          </div>

                          {/* Created By & Created On Audit Banner */}
                          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-muted/30 border text-[11px] text-muted-foreground">
                            <span>
                              Created By: <strong className="text-foreground">{creatorDisplay}</strong>
                              {' • '}
                              Created On: <strong className="text-foreground font-mono">{createdDate ? safeFormatDate(createdDate, 'dd MMM yyyy HH:mm') : 'Imported Record'}</strong>
                            </span>
                            {(pkg as any).lastModifiedBy && (
                              <span>
                                Last Edited: <strong className="text-foreground">{(pkg as any).lastModifiedBy}</strong>
                                {(pkg as any).lastModifiedAt ? ` (${safeFormatDate((pkg as any).lastModifiedAt, 'dd MMM HH:mm')})` : ''}
                              </span>
                            )}
                          </div>

                          {/* Same-Day / Admin Editable Fields (Locked when !canSameDayEdit) */}
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                            <div>
                              <Label className="text-[10px] uppercase text-muted-foreground font-bold">Package Type (Smart Search)</Label>
                              {(() => {
                                const rankedInlinePkgs = pkgSelectSearch.trim()
                                  ? rankPackagesForSearch(dedupedVisiblePackages, pkgSelectSearch, 30).map((m) => m.pkg)
                                  : dedupedVisiblePackages;
                                const applySameDayPkg = (val: string) => {
                                  if (!val || !canSameDayEdit) return;
                                  const sysPkg = packages.find((p) => p.name === val);
                                  const updated = [...resolvedClientPackages];
                                  const cur = updated[idx];
                                  if (!cur) return;
                                  const prevName = cur.packageName;
                                  const nowIso = new Date().toISOString();
                                  const staffName = currentUser?.name || currentUser?.email || 'Staff';
                                  const nextSessions = sysPkg?.sessions ?? cur.sessionsRemaining ?? 'unlimited';
                                  updated[idx] = {
                                    ...cur,
                                    id: cur.id || `pkg-${idx}`,
                                    packageName: val,
                                    sessionsTotal: nextSessions,
                                    sessionsRemaining: nextSessions,
                                    endDate: sysPkg && cur.startDate ? safeIsoDate(safeAddDays(cur.startDate, sysPkg.expiryDays)) : cur.endDate,
                                    lastModifiedBy: staffName,
                                    lastModifiedAt: nowIso,
                                  } as any;
                                  updateClientPackages(updated);
                                  void addAuditLog('UPDATE', 'PACKAGE_RECORD', activeClient.id, `Package changed from "${prevName}" to "${val}" by ${staffName}`, staffName);
                                  toast.success(`Package updated to "${val}"`);
                                };
                                return (
                                  <>
                                    {canSameDayEdit && (
                                      <div className="relative mt-1 mb-1">
                                        <Search className="h-3 w-3 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                                        <Input
                                          value={pkgSelectSearch}
                                          onChange={(e) => setPkgSelectSearch(e.target.value)}
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter' && pkgSelectSearch.trim()) {
                                              const topPkg = rankedInlinePkgs[0];
                                              if (topPkg) {
                                                e.preventDefault();
                                                applySameDayPkg(topPkg.name);
                                                setPkgSelectSearch('');
                                              }
                                            }
                                          }}
                                          placeholder="Search (3m, pt, sgf, price)..."
                                          className="h-7 pl-7 text-[11px] bg-background"
                                        />
                                        {pkgSelectSearch.trim() && rankedInlinePkgs.length > 0 && (
                                          <div className="absolute z-40 mt-1 w-full rounded-lg border border-border bg-popover shadow-lg max-h-36 overflow-y-auto divide-y divide-border/50">
                                            {rankedInlinePkgs.slice(0, 6).map((p) => (
                                              <button
                                                key={p.id}
                                                type="button"
                                                onClick={() => {
                                                  applySameDayPkg(p.name);
                                                  setPkgSelectSearch('');
                                                }}
                                                className="w-full px-2.5 py-1.5 text-left text-[11px] hover:bg-muted/60 flex items-center justify-between gap-1"
                                              >
                                                <span className="font-semibold truncate">{p.name}</span>
                                              </button>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    )}
                                    <Select
                                      value={pkg.packageName}
                                      disabled={!canSameDayEdit}
                                      onValueChange={applySameDayPkg}
                                    >
                                      <SelectTrigger className="h-8 text-xs bg-muted/30 mt-1">
                                        <SelectValue placeholder="Select package" />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {rankedInlinePkgs.map((p) => (
                                          <SelectItem key={p.id} value={p.name} className="text-xs">
                                            {isInzanTenant ? p.name : `${p.name} (${p.price.toLocaleString()} LE)`}
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  </>
                                );
                              })()}
                            </div>
                            <div>
                              <Label className="text-[10px] uppercase text-muted-foreground font-bold">Start Date</Label>
                              <Input
                                type="date"
                                className="h-8 text-xs font-mono bg-background mt-1"
                                disabled={!canSameDayEdit}
                                value={pkg.startDate ? safeFormatDate(pkg.startDate, 'yyyy-MM-dd', '') : ''}
                                onChange={(e) => {
                                  if (!canSameDayEdit) return;
                                  const updated = [...resolvedClientPackages];
                                  const cur = updated[idx];
                                  if (!cur) return;
                                  const sysPkg = packages.find((p) => p.name === cur.packageName);
                                  const val = e.target.value;
                                  const ns = val ? safeIsoDate(val) : '';
                                  const staffName = currentUser?.name || currentUser?.email || 'Staff';
                                  updated[idx] = {
                                    ...cur,
                                    id: cur.id || `pkg-${idx}`,
                                    startDate: ns,
                                    endDate: sysPkg && ns ? safeIsoDate(safeAddDays(ns, sysPkg.expiryDays)) : cur.endDate,
                                    lastModifiedBy: staffName,
                                    lastModifiedAt: new Date().toISOString(),
                                  } as any;
                                  updateClientPackages(updated);
                                }}
                              />
                            </div>
                            <div>
                              <Label className="text-[10px] uppercase text-muted-foreground font-bold">Expiry Date</Label>
                              <Input
                                type="date"
                                className="h-8 text-xs font-mono bg-background mt-1"
                                disabled={!canSameDayEdit}
                                value={pkg.endDate ? safeFormatDate(pkg.endDate, 'yyyy-MM-dd', '') : ''}
                                onChange={(e) => {
                                  if (!canSameDayEdit) return;
                                  const updated = [...resolvedClientPackages];
                                  const cur = updated[idx];
                                  if (!cur) return;
                                  const val = e.target.value;
                                  const ns = val ? safeIsoDate(val) : '';
                                  const staffName = currentUser?.name || currentUser?.email || 'Staff';
                                  updated[idx] = {
                                    ...cur,
                                    id: cur.id || `pkg-${idx}`,
                                    endDate: ns,
                                    lastModifiedBy: staffName,
                                    lastModifiedAt: new Date().toISOString(),
                                  } as any;
                                  updateClientPackages(updated);
                                }}
                              />
                            </div>
                            <div>
                              <Label className="text-[10px] uppercase text-muted-foreground font-bold">Sessions Remaining</Label>
                              <Input
                                type="number"
                                className="h-8 text-xs font-mono bg-background mt-1"
                                disabled={!canSameDayEdit}
                                value={pkg.sessionsRemaining ?? ''}
                                onChange={(e) => {
                                  if (!canSameDayEdit) return;
                                  const updated = [...resolvedClientPackages];
                                  const cur = updated[idx];
                                  if (!cur) return;
                                  const newVal = parseInt(e.target.value) || 0;
                                  const staffName = currentUser?.name || currentUser?.email || 'Staff';
                                  updated[idx] = {
                                    ...cur,
                                    id: cur.id || `pkg-${idx}`,
                                    sessionsRemaining: newVal,
                                    lastModifiedBy: staffName,
                                    lastModifiedAt: new Date().toISOString(),
                                  } as any;
                                  updateClient(activeClient.id, {
                                    packages: updated,
                                    ...(cur.status === 'Active' ? { sessionsRemaining: newVal } : {}),
                                  });
                                }}
                              />
                            </div>
                          </div>

                          {/* Capability 1: Resolved Package Benefits Grid */}
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t">
                            <div className="p-2.5 rounded-lg border bg-muted/20">
                              <span className="text-[10px] font-bold uppercase text-muted-foreground block">Freeze Allowance</span>
                              <span className="text-xs font-black text-foreground">{freezeUsed} / {freezeTotal} Days</span>
                              <span className="text-[10px] text-emerald-600 block font-semibold">{Math.max(0, freezeTotal - freezeUsed)} left</span>
                            </div>
                            <div className="p-2.5 rounded-lg border bg-muted/20">
                              <span className="text-[10px] font-bold uppercase text-muted-foreground block">Guest Invitations</span>
                              <span className="text-xs font-black text-foreground">{invUsed} / {invTotal} Passes</span>
                              <span className="text-[10px] text-emerald-600 block font-semibold">{Math.max(0, invTotal - invUsed)} left</span>
                            </div>
                            <div className="p-2.5 rounded-lg border bg-muted/20">
                              <span className="text-[10px] font-bold uppercase text-muted-foreground block">Free PT Sessions</span>
                              <span className="text-xs font-black text-foreground">{freePtUsed} / {freePtTotal} Sessions</span>
                              <span className="text-[10px] text-emerald-600 block font-semibold">{Math.max(0, freePtTotal - freePtUsed)} left</span>
                            </div>
                            <div className="p-2.5 rounded-lg border bg-muted/20">
                              <span className="text-[10px] font-bold uppercase text-muted-foreground block">Free Class Trials</span>
                              <span className="text-xs font-black text-foreground">{classUsed} / {classTotal} Classes</span>
                              <span className="text-[10px] text-emerald-600 block font-semibold">{Math.max(0, classTotal - classUsed)} left</span>
                            </div>
                          </div>

                          {/* Inline Transfer Package Panel */}
                          {transferPkgIdx === idx && (
                            <div className="p-3 rounded-xl border border-indigo-500/30 bg-indigo-500/5 space-y-2">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-bold text-indigo-600 uppercase">
                                  Transfer &ldquo;{pkg.packageName}&rdquo; to Another Member
                                </span>
                                <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => setTransferPkgIdx(null)}>
                                  Cancel
                                </Button>
                              </div>
                              <div className="flex flex-col sm:flex-row gap-2">
                                <Input
                                  placeholder="Enter target Member ID (e.g. 1652), Phone, or Exact Name..."
                                  value={transferRecipientQuery}
                                  onChange={e => setTransferRecipientQuery(e.target.value)}
                                  className="h-8 text-xs bg-background flex-1"
                                />
                                <Button
                                  size="sm"
                                  disabled={isTransferringClientPkg}
                                  className="h-8 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white"
                                  onClick={async () => {
                                    const qTerm = transferRecipientQuery.trim().toLowerCase().replace(/^#/, '');
                                    if (!qTerm) {
                                      toast.error('Enter recipient Member ID, Phone, or Name.');
                                      return;
                                    }
                                    setIsTransferringClientPkg(true);
                                    try {
                                      const targetClient = clients.find(c =>
                                        c.id !== activeClient.id && (
                                          String(c.memberId || '').toLowerCase() === qTerm ||
                                          String(c.id).toLowerCase() === qTerm ||
                                          (c.phone != null && String(c.phone).replace(/\D/g, '').includes(qTerm.replace(/\D/g, '')) && qTerm.replace(/\D/g, '').length >= 6) ||
                                          (c.name != null && String(c.name).toLowerCase() === qTerm)
                                        )
                                      );
                                      if (!targetClient) {
                                        toast.error(`No matching recipient member found for "${transferRecipientQuery}".`);
                                        setIsTransferringClientPkg(false);
                                        return;
                                      }
                                      const nowIso = new Date().toISOString();
                                      const remainingPkgs = resolvedClientPackages.filter((_, i) => i !== idx);
                                      const targetPkgs = [
                                        {
                                          ...pkg,
                                          transferredFromClientId: activeClient.id,
                                          transferredFromName: activeClient.name,
                                          transferredAt: nowIso,
                                          transferredBy: currentUser?.name || 'Staff',
                                        } as any,
                                        ...(targetClient.packages || []),
                                      ];
                                      updateClientPackages(remainingPkgs);
                                      await updateClient(targetClient.id, {
                                        packages: targetPkgs,
                                        packageType: pkg.packageName,
                                      });
                                      await addAuditLog(
                                        'UPDATE',
                                        'PACKAGE_RECORD',
                                        activeClient.id,
                                        `Transferred package "${pkg.packageName}" from ${activeClient.name} to ${targetClient.name} (#${targetClient.memberId || targetClient.id})`,
                                        currentUser?.name
                                      );
                                      setTransferPkgIdx(null);
                                      setTransferRecipientQuery('');
                                      toast.success(`Transferred "${pkg.packageName}" to ${targetClient.name}!`);
                                    } catch (err) {
                                      console.error(err);
                                      toast.error('Failed to transfer package.');
                                    } finally {
                                      setIsTransferringClientPkg(false);
                                    }
                                  }}
                                >
                                  {isTransferringClientPkg ? 'Transferring...' : 'Confirm Transfer'}
                                </Button>
                              </div>
                            </div>
                          )}

                          {/* Per-Package Actions: Upgrade, Renew, Freeze/Unfreeze, Transfer, Confirm Accounting, Admin Override */}
                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 text-xs bg-blue-500/10 text-blue-600 hover:bg-blue-500/20 border-blue-200 font-bold"
                              onClick={() => {
                                setUpgradeDialogClientId(activeClient.id);
                                setUpgradePkgName(pkg.packageName);
                                setUpgradeStartDate(format(new Date(), 'yyyy-MM-dd'));
                              }}
                            >
                              <ArrowUpDown className="h-3 w-3 mr-1" /> Upgrade This Package
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 text-xs bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 border-emerald-200 font-bold"
                              onClick={() => {
                                setRenewDialogClientId(activeClient.id);
                                setRenewPkgName(pkg.packageName);
                                setRenewStartDate(format(new Date(), 'yyyy-MM-dd'));
                              }}
                            >
                              <RefreshCw className="h-3 w-3 mr-1" /> Renew This Package
                            </Button>
                            {pkg.status === 'Hold' || pkg.isOnHold ? (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 text-xs bg-amber-500/15 text-amber-600 hover:bg-amber-500/25 border-amber-500/40 font-bold"
                                onClick={() => handleUnfreezePackage(pkg.id || pkg.packageName)}
                              >
                                Resume / Unfreeze Package
                              </Button>
                            ) : (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 text-xs bg-cyan-500/10 text-cyan-600 hover:bg-cyan-500/20 border-cyan-500/40 font-bold"
                                onClick={() => {
                                  setFreezePackageId(pkg.id || pkg.packageName);
                                  setMemberProfileTab('freeze');
                                }}
                              >
                                ❄️ Freeze Package
                              </Button>
                            )}
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 text-xs border-indigo-500/40 text-indigo-600 hover:bg-indigo-500/10 font-bold"
                              onClick={() => {
                                setTransferPkgIdx(transferPkgIdx === idx ? null : idx);
                                setTransferRecipientQuery('');
                              }}
                            >
                              <ArrowUpDown className="h-3 w-3 mr-1" /> Transfer This Package
                            </Button>
                            {isManagerOrSama && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 text-xs text-muted-foreground hover:text-foreground ml-auto"
                                onClick={() => {
                                  const updated = [...resolvedClientPackages];
                                  const cur = updated[idx];
                                  if (!cur) return;
                                  const nextState = !isFinanceConfirmed;
                                  updated[idx] = {
                                    ...cur,
                                    id: cur.id || `pkg-${idx}`,
                                    financeConfirmed: nextState,
                                    financeConfirmedAt: nextState ? new Date().toISOString() : null,
                                    financeConfirmedBy: nextState ? (currentUser?.name || 'Finance') : null,
                                  } as any;
                                  updateClientPackages(updated);
                                  toast.success(nextState ? 'Confirmed by Accounting — Same-Day Edit Locked.' : 'Accounting Lock Removed.');
                                }}
                              >
                                {isFinanceConfirmed ? 'Unlock Accounting' : 'Confirm Accounting (Lock Edit)'}
                              </Button>
                            )}
                            {canAdjustPackageDates && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 text-[10px] px-2 shrink-0 border-amber-500/40 text-amber-600 dark:text-amber-400"
                                onClick={() => setDateAdjustIdx(idx)}
                              >
                                <Calendar className="h-3 w-3 mr-1" /> Admin Date Override
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-destructive shrink-0"
                              onClick={() => setPkgDeleteIdx(idx)}
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        </div>
                      );
                    });
                          })()}

                    {/* ── CONSOLIDATED INVITATIONS (QUOTA) & UNLIMITED REFERRALS SECTION ── */}
                    <div className="pt-4 border-t space-y-4">
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        {/* Card 1: Guest Pass Invitations (Package Quota) */}
                        {(() => {
                          const primaryPkg = (activeClient.packages || []).find(p => p.status === 'Active') || (activeClient.packages || [])[0] || ({ packageName: activeClient.packageType } as any);
                          const pkgNorm = String(primaryPkg?.packageName || activeClient.packageType || '').trim().toLowerCase();
                          const catMatch = packages.find(cp => (cp.name || '').trim().toLowerCase() === pkgNorm) as any;
                          const rawC = activeClient as any;
                          const invTotal = Number(rawC.invitationsTotal ?? primaryPkg?.benefits?.guestInvitations ?? primaryPkg?.guestInvitations ?? catMatch?.benefits?.guestInvitations ?? catMatch?.guestInvitations ?? rawC.benefits?.guestInvitations ?? rawC.guestInvitations ?? 0);
                          const invUsed = Number(rawC.invitationsUsed ?? primaryPkg?.benefits?.invitationsUsed ?? primaryPkg?.invitationsUsed ?? rawC.benefits?.invitationsUsed ?? 0);
                          const invRem = Math.max(0, invTotal - invUsed);

                          return (
                            <div className="p-4 rounded-xl border bg-muted/20 space-y-2">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-bold uppercase tracking-wider text-primary flex items-center gap-1.5">
                                  <Gift className="h-3.5 w-3.5" /> Guest Pass Invitations (Package Quota)
                                </span>
                                <Badge variant="outline" className="text-[10px] font-mono font-bold bg-primary/10 text-primary border-primary/30">
                                  {invUsed} / {invTotal} Used ({invRem} Left)
                                </Badge>
                              </div>
                              <p className="text-[11px] text-muted-foreground">
                                Uses 1 pass from the member&apos;s package guest invitation quota. Record and manage guest passes directly below.
                              </p>
                            </div>
                          );
                        })()}

                        {/* Card 2: Unlimited Member Referrals (+ Conversion Tracking & Add Referral) */}
                        {(() => {
                          const memberReferrals: any[] = Array.isArray((activeClient as any).referrals) ? (activeClient as any).referrals : [];
                          const referredClients = clients.filter(
                            (c) =>
                              c.id !== activeClient.id &&
                              ((c as any).referredByClientId === activeClient.id ||
                                (c as any).invitedByClientId === activeClient.id ||
                                (c.referredBy &&
                                  (c.referredBy === activeClient.id ||
                                    c.referredBy === activeClient.memberId ||
                                    c.referredBy.toLowerCase() === (activeClient.name || '').toLowerCase())))
                          );
                          const convertedMembers = referredClients.filter(
                            (c) =>
                              c.stage === 'Converted' ||
                              c.status === 'Active' ||
                              Boolean(c.packageType && c.packageType !== 'None') ||
                              Boolean(c.packages && c.packages.length > 0)
                          );
                          const totalReferredCount = Math.max(memberReferrals.length, referredClients.length);
                          const convertedCount = convertedMembers.length;
                          const inPipelineCount = Math.max(0, totalReferredCount - convertedCount);

                          return (
                            <div className="p-4 rounded-xl border border-emerald-500/30 bg-emerald-500/5 space-y-2.5">
                              <div className="flex items-center justify-between flex-wrap gap-1.5">
                                <span className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                                  <Users className="h-3.5 w-3.5" /> Unlimited Member Referrals
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <Badge className="bg-emerald-600 text-white text-[10px] font-bold">
                                    {totalReferredCount} Referred
                                  </Badge>
                                  <Badge variant="outline" className="text-[10px] font-bold border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                    ✅ {convertedCount} Became Member{convertedCount === 1 ? '' : 's'}
                                  </Badge>
                                </div>
                              </div>

                              {/* 3 Referral Conversion KPI Tiles */}
                              <div className="grid grid-cols-3 gap-2 pt-1">
                                <div className="p-2 rounded-lg border bg-background/80 text-center">
                                  <span className="text-[9px] font-bold uppercase text-muted-foreground block">Total Referred</span>
                                  <span className="text-sm font-black text-foreground">{totalReferredCount}</span>
                                </div>
                                <div className="p-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-center">
                                  <span className="text-[9px] font-bold uppercase text-emerald-700 dark:text-emerald-300 block">Became Members</span>
                                  <span className="text-sm font-black text-emerald-600 dark:text-emerald-400">{convertedCount}</span>
                                </div>
                                <div className="p-2 rounded-lg border bg-background/80 text-center">
                                  <span className="text-[9px] font-bold uppercase text-muted-foreground block">In Lead Pipeline</span>
                                  <span className="text-sm font-black text-amber-600 dark:text-amber-400">{inPipelineCount}</span>
                                </div>
                              </div>

                              {/* Referred People List with Conversion Status */}
                              {referredClients.length > 0 && (
                                <div className="max-h-28 overflow-y-auto space-y-1 pt-1">
                                  {referredClients.map((rc) => {
                                    const isConverted =
                                      rc.stage === 'Converted' ||
                                      rc.status === 'Active' ||
                                      Boolean(rc.packageType && rc.packageType !== 'None') ||
                                      Boolean(rc.packages && rc.packages.length > 0);
                                    return (
                                      <div
                                        key={rc.id}
                                        className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-md border bg-background/90 text-[11px]"
                                      >
                                        <button
                                          type="button"
                                          onClick={() => setActiveClientId(rc.id)}
                                          className="font-bold text-foreground hover:text-primary hover:underline truncate text-left"
                                        >
                                          {rc.name} <span className="text-muted-foreground font-mono font-normal">({rc.phone})</span>
                                        </button>
                                        <Badge
                                          variant="outline"
                                          className={`text-[9px] h-4 px-1.5 shrink-0 font-bold ${
                                            isConverted
                                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                              : 'border-amber-500/40 bg-amber-500/10 text-amber-600'
                                          }`}
                                        >
                                          {isConverted ? `✅ Member (${rc.packageType || 'Active'})` : `⏳ Lead (${rc.stage || 'New'})`}
                                        </Badge>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}

                              {showQuickReferralForm ? (
                                <div className="space-y-2 pt-2 border-t border-emerald-500/20">
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    <Input
                                      placeholder="Friend's Full Name *"
                                      value={quickReferralName}
                                      onChange={e => setQuickReferralName(e.target.value)}
                                      className="h-8 text-xs bg-background"
                                    />
                                    <Input
                                      placeholder="Phone Number *"
                                      value={quickReferralPhone}
                                      onChange={e => setQuickReferralPhone(e.target.value)}
                                      className="h-8 text-xs bg-background"
                                    />
                                  </div>
                                  <Input
                                    placeholder="Notes (optional, e.g., interested in 3 Months + PT)"
                                    value={quickReferralNotes}
                                    onChange={e => setQuickReferralNotes(e.target.value)}
                                    className="h-8 text-xs bg-background"
                                  />
                                  <div className="flex justify-end gap-2">
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 text-xs"
                                      onClick={() => setShowQuickReferralForm(false)}
                                    >
                                      Cancel
                                    </Button>
                                    <Button
                                      size="sm"
                                      disabled={isSubmittingQuickReferral}
                                      className="h-7 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                                      onClick={async () => {
                                        if (!quickReferralName.trim() || !quickReferralPhone.trim()) {
                                          toast.error('Please enter both Referral Name and Phone Number.');
                                          return;
                                        }
                                        setIsSubmittingQuickReferral(true);
                                        try {
                                          const { referralEntry } = await createMemberReferralWithProfile({
                                            hostClient: activeClient,
                                            referralName: quickReferralName.trim(),
                                            referralPhone: quickReferralPhone.trim(),
                                            referralNotes: quickReferralNotes.trim(),
                                            createdBy: currentUser?.name || 'Staff',
                                          });
                                          await updateClient(activeClient.id, {
                                            referrals: [referralEntry, ...memberReferrals],
                                          } as any);
                                          setQuickReferralName('');
                                          setQuickReferralPhone('');
                                          setQuickReferralNotes('');
                                          setShowQuickReferralForm(false);
                                          toast.success(`Referral "${referralEntry.name}" added & Lead profile created in Leads!`);
                                        } catch (err: any) {
                                          console.error('Failed to add referral:', err);
                                          toast.error(err?.message || 'Failed to save referral.');
                                        } finally {
                                          setIsSubmittingQuickReferral(false);
                                        }
                                      }}
                                    >
                                      {isSubmittingQuickReferral ? 'Saving...' : 'Save Referral Lead'}
                                    </Button>
                                  </div>
                                </div>
                              ) : (
                                <div className="flex items-center justify-between pt-2 border-t border-emerald-500/20">
                                  <span className="text-[11px] text-muted-foreground truncate max-w-[60%]">
                                    {memberReferrals.length > 0
                                      ? `Latest: ${memberReferrals[0].name} (${memberReferrals[0].phone})`
                                      : 'No referrals submitted yet.'}
                                  </span>
                                  <Button
                                    size="sm"
                                    onClick={() => setShowQuickReferralForm(true)}
                                    className="h-7 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                                  >
                                    <Plus className="h-3.5 w-3.5" /> Add Referral
                                  </Button>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* ══════════════════════════════════════════════════════════════
                        SECTION 2 CARD: MEMBER GUEST INVITATIONS & VISITOR ATTENDANCE LOG
                       ══════════════════════════════════════════════════════════════ */}
                    {(packagesSectionView === 'all' || packagesSectionView === 'guest-invitations') && (
                      <div className="rounded-2xl border-2 border-emerald-500/25 bg-card shadow-md overflow-hidden">
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-500/10 border-b border-emerald-500/20 px-5 py-3.5">
                          <div>
                            <div className="flex items-center gap-2">
                              <Badge className="bg-emerald-600 text-white text-[10px] font-black uppercase tracking-wider">
                                Section 2
                              </Badge>
                              <h3 className="text-sm font-black uppercase tracking-wider text-foreground">
                                Member Guest Invitations &amp; Visitor Attendance Log
                              </h3>
                            </div>
                            <p className="text-xs text-muted-foreground mt-0.5">
                              Generate guest passes, create deduplicated Lead profiles (Full Name, Phone, National ID), and confirm visitor reception check-in.
                            </p>
                          </div>
                        </div>
                        <div className="p-5">
                          <MemberGuestInvitationsTab client={activeClient} />
                        </div>
                      </div>
                    )}
                </TabsContent>

                {/* ── ACTIVITY TAB ── */}
                <TabsContent value="activity" className="mt-0 outline-none p-5 text-left">
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    {/* Interactions column */}
                    <div className="space-y-3">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Interactions</p>
                      <div className="h-48 overflow-y-auto space-y-2 custom-scrollbar">
                        {activeClientDetails?.clientId === activeClient.id && activeClientDetails.interactions.length > 0 ? (
                          [...activeClientDetails.interactions]
                            .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
                            .map((interaction) => (
                              <div key={interaction.id} className="bg-muted/20 p-3 rounded-lg border text-xs space-y-1.5">
                                <div className="flex items-center justify-between">
                                  <div className="flex gap-1.5">
                                    <Badge
                                      className={`text-[9px] px-1.5 py-0 h-5 ${
                                        interaction.type === 'Call'
                                          ? 'bg-blue-500'
                                          : interaction.type === 'WhatsApp'
                                          ? 'bg-green-500'
                                          : interaction.type === 'Email'
                                          ? 'bg-amber-500'
                                          : 'bg-purple-500'
                                      }`}
                                    >
                                      {interaction.type}
                                    </Badge>
                                    <Badge variant="outline" className="text-[9px] px-1.5 py-0 h-5">
                                      {interaction.outcome}
                                    </Badge>
                                  </div>
                                  <span className="text-[9px] text-muted-foreground">{safeFormatDate(interaction.date, 'MMM d, h:mm a')}</span>
                                </div>
                                <p className="text-muted-foreground leading-relaxed italic">"{interaction.notes}"</p>
                                {interaction.nextFollowUp && (
                                  <p className="text-amber-600 text-[9px] flex items-center gap-1">
                                    <Calendar className="h-3 w-3" />
                                    Follow-up: {safeFormatDate(interaction.nextFollowUp, 'MMM d')}
                                  </p>
                                )}
                              </div>
                            ))
                        ) : isDetailsLoading && activeClientDetails?.clientId === activeClient.id ? (
                          <div className="h-full flex items-center justify-center py-10">
                            <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
                          </div>
                        ) : (
                          <div className="h-full flex items-center justify-center text-xs text-muted-foreground italic">No interactions yet.</div>
                        )}
                      </div>
                      <div className="p-3 rounded-xl border bg-muted/10 space-y-2.5">
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <Label className="text-[9px] uppercase font-bold text-muted-foreground">Type</Label>
                            <Select value={interactionType} onValueChange={(v) => setInteractionType(v as InteractionType)}>
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="Call">Call</SelectItem>
                                <SelectItem value="WhatsApp">WhatsApp</SelectItem>
                                <SelectItem value="Email">Email</SelectItem>
                                <SelectItem value="Visit">Visit</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[9px] uppercase font-bold text-muted-foreground">Outcome</Label>
                            <Select value={interactionOutcome} onValueChange={(v) => setInteractionOutcome(v as InteractionOutcome)}>
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="Interested">Interested</SelectItem>
                                <SelectItem value="Not Answered">Not Answered</SelectItem>
                                <SelectItem value="Scheduled Trial">Scheduled Trial</SelectItem>
                                <SelectItem value="Not Interested">Not Interested</SelectItem>
                                <SelectItem value="Rejected">Rejected</SelectItem>
                                <SelectItem value="Other">Other</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[9px] uppercase font-bold text-muted-foreground">Follow-up Date (optional)</Label>
                          <Input type="date" className="h-8 text-xs" value={nextFollowUpDate} onChange={(e) => setNextFollowUpDate(e.target.value)} />
                        </div>
                        <Textarea
                          placeholder="Notes..."
                          className="min-h-[70px] text-xs resize-none rounded-lg"
                          value={interactionNotes}
                          onChange={(e) => setInteractionNotes(e.target.value)}
                        />
                        <Button className="w-full h-9 text-xs font-bold" onClick={() => handleAddInteraction(activeClient.id)}>
                          Log Interaction
                        </Button>
                      </div>
                    </div>

                    {/* Comments column */}
                    <div className="space-y-3">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Internal Notes</p>
                      <div className="h-48 overflow-y-auto space-y-2 custom-scrollbar">
                        {activeClientDetails?.clientId === activeClient.id && activeClientDetails.comments.length > 0 ? (
                          [...activeClientDetails.comments]
                            .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
                            .map((comment) => (
                              <div key={comment.id} className="bg-muted/20 p-3 rounded-lg border text-xs space-y-1">
                                <p className="leading-relaxed text-foreground/90">{comment.text}</p>
                                <div className="flex justify-between text-[9px] text-muted-foreground">
                                  <span className="flex items-center gap-1">
                                    <User className="h-3 w-3" />
                                    {comment.author}
                                  </span>
                                  <span>{safeFormatDate(comment.date, 'MMM d, h:mm a')}</span>
                                </div>
                              </div>
                            ))
                        ) : isDetailsLoading && activeClientDetails?.clientId === activeClient.id ? (
                          <div className="h-full flex items-center justify-center py-10">
                            <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
                          </div>
                        ) : (
                          <div className="h-full flex items-center justify-center text-xs text-muted-foreground italic">No notes yet.</div>
                        )}
                      </div>
                      <div className="p-3 rounded-xl border bg-muted/10 space-y-2.5">
                        <Label className="text-[9px] uppercase font-bold text-muted-foreground">Add Note</Label>
                        <Textarea
                          placeholder="Type internal notes here..."
                          className="min-h-[100px] text-xs resize-none rounded-lg"
                          value={newComment}
                          onChange={(e) => setNewComment(e.target.value)}
                        />
                        <Button className="w-full h-9 text-xs font-bold" onClick={() => handleAddComment(activeClient.id)}>
                          Save Note
                        </Button>
                      </div>
                    </div>
                  </div>
                </TabsContent>

                {/* ── ATTENDANCE & SESSION HISTORY TAB ── */}
                <TabsContent value="attendance-history" className="mt-0 outline-none p-5 text-left">
                  <MemberAttendanceHistoryTab client={activeClient} />
                </TabsContent>

                {/* ── HISTORY TAB ── */}
                <TabsContent value="history" className="mt-0 outline-none p-5 text-left">
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                    {/* Payments (2/3 width) */}
                    <div className="lg:col-span-2 space-y-5">
                      {/* Package History */}
                      {(activeClient.packages || []).length > 0 && (
                        <div className="space-y-3">
                          <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Package History</p>
                          <div className="rounded-xl border bg-background overflow-hidden overflow-x-auto">
                            <Table>
                              <TableHeader className="bg-muted/30">
                                <TableRow>
                                  <TableHead className="text-[10px] uppercase py-2.5 px-3">Package</TableHead>
                                  <TableHead className="text-[10px] uppercase py-2.5 px-3">Start</TableHead>
                                  <TableHead className="text-[10px] uppercase py-2.5 px-3">Expires</TableHead>
                                  <TableHead className="text-[10px] uppercase py-2.5 px-3">Created Date</TableHead>
                                  <TableHead className="text-[10px] uppercase py-2.5 px-3">Created By</TableHead>
                                    <TableHead className="text-[10px] uppercase py-2.5 px-3 text-center">Sessions</TableHead>
                                    <TableHead className="text-[10px] uppercase py-2.5 px-3 text-center">Status</TableHead>
                                    <TableHead className="text-[10px] uppercase py-2.5 px-3 text-right">Actions</TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {[...(activeClient.packages || [])]
                                    .sort((a, b) => new Date(b.startDate || 0).getTime() - new Date(a.startDate || 0).getTime())
                                    .map((pkg) => {
                                      const waRenewUrl = buildWhatsAppRenewalReminderUrl({
                                        client: activeClient,
                                        pkg,
                                        clubName: branding?.companyName || (isInzanTenant ? 'Inzan Athletics' : 'Strike Boxing Club'),
                                      });
                                      return (
                                        <TableRow key={pkg.id} className="hover:bg-muted/20 border-b transition-colors">
                                          <TableCell className="py-2.5 px-3 text-xs font-medium">{pkg.packageName || '—'}</TableCell>
                                          <TableCell className="py-2.5 px-3 text-xs">{safeFormatDate(pkg.startDate, 'dd MMM yyyy')}</TableCell>
                                          <TableCell className="py-2.5 px-3 text-xs">{safeFormatDate(pkg.endDate, 'dd MMM yyyy')}</TableCell>
                                          <TableCell className="py-2.5 px-3 text-xs">{safeFormatDate(pkg.createdAt || pkg.startDate, 'dd MMM yyyy')}</TableCell>
                                          <TableCell className="py-2.5 px-3 text-xs">{pkg.createdByName || pkg.createdBy || pkg.salesRepName || 'System'}</TableCell>
                                          <TableCell className="py-2.5 px-3 text-xs text-center">
                                            {(pkg.sessionsRemaining as any) === 'unlimited' ? '∞' : typeof pkg.sessionsRemaining === 'number' ? `${pkg.sessionsRemaining} / ${pkg.sessionsTotal ?? '?'}` : '—'}
                                          </TableCell>
                                          <TableCell className="py-2.5 px-3 text-center">
                                            <Badge
                                              className={`text-[9px] px-1.5 py-0 ${
                                                pkg.status === 'Active' ? 'bg-green-500' : pkg.status === 'Expired' ? 'bg-muted text-muted-foreground' : pkg.status === 'Hold' ? 'bg-amber-500' : 'bg-red-500'
                                              }`}
                                            >
                                              {pkg.status}
                                            </Badge>
                                          </TableCell>
                                          <TableCell className="py-2.5 px-3 text-right whitespace-nowrap">
                                            <div className="inline-flex items-center justify-end gap-1">
                                              {waRenewUrl && (
                                                <a
                                                  href={waRenewUrl}
                                                  target="whatsapp_crm"
                                                  onClick={(e) => {
                                                    e.preventDefault();
                                                    openWhatsAppUrl(waRenewUrl);
                                                  }}
                                                  title="Send 1-Tap WhatsApp Renewal Reminder"
                                                  className="inline-flex items-center justify-center h-7 w-7 rounded-md border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 transition-colors"
                                                >
                                                  <MessageCircle className="h-3.5 w-3.5" />
                                                </a>
                                              )}
                                              <Button
                                                size="sm"
                                                variant="outline"
                                                className="h-7 px-2 text-[10px] font-semibold"
                                                onClick={() => setUpgradeDialogClientId(activeClient.id)}
                                              >
                                                <TrendingUp className="h-3.5 w-3.5 mr-1" /> Upgrade
                                              </Button>
                                            </div>
                                          </TableCell>
                                        </TableRow>
                                      );
                                    })}
                                </TableBody>
                              </Table>
                            </div>
                          </div>
                        )}

                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Payment History</p>
                            <Badge variant="secondary" className="text-[10px] bg-primary/10 text-primary border-none">
                              {payments.filter((p) => p.clientId === activeClient.id).length} entries
                            </Badge>
                          </div>
                          <div className="rounded-xl border bg-background overflow-hidden overflow-x-auto">
                            <Table>
                              <TableHeader className="bg-muted/30">
                                <TableRow>
                                  <TableHead className="text-[10px] uppercase py-2.5 px-3">Date</TableHead>
                                  <TableHead className="text-[10px] uppercase py-2.5 px-3 text-right">Amount</TableHead>
                                  <TableHead className="text-[10px] uppercase py-2.5 px-3">Package</TableHead>
                                  <TableHead className="text-[10px] uppercase py-2.5 px-3 text-center">Method</TableHead>
                                  <TableHead className="text-[10px] uppercase py-2.5 px-3 text-right">Receipt</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {payments
                                  .filter((p) => p.clientId === activeClient.id)
                                  .sort((a, b) => {
                                    const dateDiff = new Date(b.date).getTime() - new Date(a.date).getTime();
                                    if (dateDiff !== 0) return dateDiff;
                                    // Tiebreaker: created_at (actual recording time) newest first
                                    return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
                                  })
                                  .map((payment) => {
                                    const waReceiptUrl = buildWhatsAppPaymentReceiptUrl({
                                      payment,
                                      client: activeClient,
                                      clubName: branding?.companyName || (isInzanTenant ? 'Inzan Athletics' : 'Strike Boxing Club'),
                                    });
                                    return (
                                      <TableRow key={payment.id} className="hover:bg-muted/20 border-b transition-colors">
                                        <TableCell className="py-2.5 px-3 text-xs">{safeFormatDate(payment.date, 'MMM d, yyyy')}</TableCell>
                                        <TableCell className="py-2.5 px-3 text-right">
                                          <div className="flex flex-col items-end">
                                            {payment.originalAmount && payment.originalAmount > payment.amount ? (
                                              <span className="text-[10px] text-muted-foreground line-through font-mono">
                                                {payment.originalAmount.toLocaleString()} {t('payments.currency_le')}
                                              </span>
                                            ) : null}
                                            <span className="text-xs font-bold text-green-600">
                                              {payment.amount.toLocaleString()} {t('payments.currency_le')}
                                            </span>
                                            {(() => {
                                              const val = Number(payment.discountValue) || 0;
                                              const orig = Number(payment.originalAmount) || 0;
                                              const current = Number(payment.amount) || 0;
                                              if (val > 0) {
                                                const label = payment.discountType === 'percentage' ? `${val}% OFF` : `${val.toLocaleString()} LE OFF`;
                                                const reason = payment.discountReason && payment.discountReason !== 'Standard' ? ` (${payment.discountReason})` : '';
                                                return (
                                                  <Badge variant="outline" className="text-[9px] bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20 font-semibold px-1 py-0 mt-0.5 inline-flex items-center gap-0.5">
                                                    <Tag className="w-2.5 h-2.5" />
                                                    {label}{reason}
                                                  </Badge>
                                                );
                                              } else if (orig > current && orig > 0) {
                                                return (
                                                  <Badge variant="outline" className="text-[9px] bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20 font-semibold px-1 py-0 mt-0.5 inline-flex items-center gap-0.5">
                                                    <Tag className="w-2.5 h-2.5" />
                                                    {(orig - current).toLocaleString()} LE OFF
                                                  </Badge>
                                                );
                                              }
                                              return null;
                                            })()}
                                            {payment.amount_paid !== undefined && payment.amount_paid < payment.amount ? (
                                              <span className="text-[9px] text-amber-600 font-medium">
                                                Paid: {payment.amount_paid.toLocaleString()} LE
                                              </span>
                                            ) : null}
                                          </div>
                                        </TableCell>
                                        <TableCell className="py-2.5 px-3 text-xs max-w-[120px] truncate">{payment.packageType}</TableCell>
                                        <TableCell className="py-2.5 px-3 text-center">
                                          <Badge variant="outline" className="text-[9px] px-1.5 py-0">
                                            {payment.method}
                                          </Badge>
                                        </TableCell>
                                        <TableCell className="py-2.5 px-3 text-right">
                                          {waReceiptUrl ? (
                                            <a
                                              href={waReceiptUrl}
                                              target="whatsapp_crm"
                                              onClick={(e) => {
                                                e.preventDefault();
                                                openWhatsAppUrl(waReceiptUrl);
                                              }}
                                              title="Send 1-Tap WhatsApp Receipt"
                                              className="inline-flex items-center gap-1 h-6 px-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 text-[10px] font-bold transition-colors"
                                            >
                                              <MessageCircle className="h-3 w-3" />
                                              WhatsApp
                                            </a>
                                          ) : (
                                            <span className="text-[10px] text-muted-foreground">—</span>
                                          )}
                                        </TableCell>
                                      </TableRow>
                                    );
                                  })}
                                {payments.filter((p) => p.clientId === activeClient.id).length === 0 && (
                                  <TableRow>
                                    <TableCell colSpan={5} className="text-center py-10 text-xs text-muted-foreground italic">
                                      No payments recorded.
                                    </TableCell>
                                  </TableRow>
                                )}
                            </TableBody>
                          </Table>
                        </div>
                      </div>

                      {/* Attendance History */}
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Attendance History</p>
                          <Badge variant="secondary" className="text-[10px] bg-primary/10 text-primary border-none">
                            {attendances.filter((att) => att.clientId === activeClient.id).length} entries
                          </Badge>
                        </div>
                        <div className="rounded-xl border bg-background overflow-hidden overflow-x-auto max-h-[300px] overflow-y-auto custom-scrollbar">
                          <Table>
                            <TableHeader className="bg-muted/30">
                              <TableRow>
                                <TableHead className="text-[10px] uppercase py-2.5 px-3">Date</TableHead>
                                <TableHead className="text-[10px] uppercase py-2.5 px-3">Package</TableHead>
                                <TableHead className="text-[10px] uppercase py-2.5 px-3">Branch</TableHead>
                                <TableHead className="text-[10px] uppercase py-2.5 px-3">Recorded By</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {attendances
                                .filter((att) => att.clientId === activeClient.id)
                                .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
                                .map((att) => (
                                  <TableRow key={att.id || Math.random().toString()} className="hover:bg-muted/20 border-b transition-colors">
                                    <TableCell className="py-2.5 px-3 text-xs">
                                      {safeFormatDate(att.date, 'MMM d, yyyy - hh:mm a')}
                                    </TableCell>
                                    <TableCell className="py-2.5 px-3 text-xs max-w-[150px] truncate">{att.packageName || '—'}</TableCell>
                                    <TableCell className="py-2.5 px-3 text-xs capitalize">{att.branch || '—'}</TableCell>
                                    <TableCell className="py-2.5 px-3 text-xs">{att.recordedBy || '—'}</TableCell>
                                  </TableRow>
                                ))}
                              {attendances.filter((att) => att.clientId === activeClient.id).length === 0 && (
                                <TableRow>
                                  <TableCell colSpan={4} className="text-center py-10 text-xs text-muted-foreground italic">
                                    No attendance recorded.
                                  </TableCell>
                                </TableRow>
                              )}
                            </TableBody>
                          </Table>
                        </div>
                      </div>
                    </div>

                    {/* QR Code (1/3 width) */}
                    <div className="flex flex-col items-center gap-4 p-4 rounded-xl border bg-muted/10 h-fit">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground self-start">Member QR</p>
                      <div className="bg-white p-4 rounded-xl shadow-md">
                        <QRCodeSVG
                          id={`qr-svg-${activeClient.id}`}
                          value={activeClient.memberId || activeClient.id}
                          size={140}
                          level="H"
                          includeMargin={true}
                          data-qr-id={activeClient.memberId || activeClient.id}
                        />
                      </div>
                      <p className="text-xs font-mono font-bold text-center">{activeClient.memberId ? `#${activeClient.memberId}` : 'MEMBER'}</p>
                      <div className="flex gap-2 w-full">
                        <Button
                          variant="outline"
                          size="sm"
                          className="flex-1 text-[10px] gap-1"
                          onClick={() => downloadQRCode(activeClient.memberId || activeClient.id, activeClient.name)}
                        >
                          <Download className="h-3 w-3" />
                          Save
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="flex-1 text-[10px] gap-1"
                          onClick={() => copyQRCodeToClipboard(activeClient.memberId || activeClient.id)}
                        >
                          <Copy className="h-3 w-3" />
                          Copy
                        </Button>
                      </div>
                    </div>
                  </div>
                </TabsContent>

                {/* ── REFERRALS TAB ── */}
                <TabsContent value="referrals" className="mt-0 outline-none p-5 text-left space-y-6">
                  {/* Referred By */}
                  <div className="p-4 rounded-xl border bg-muted/20">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3">Referred By</p>
                    {(() => {
                      const referredByClient = activeClient.referredBy
                        ? clients.find(
                            (c) =>
                              c.memberId === activeClient.referredBy ||
                              c.phone === activeClient.referredBy ||
                              c.id === activeClient.referredBy
                          )
                        : null;

                      if (referredByClient) {
                        return (
                          <div className="flex items-center justify-between bg-background p-3 rounded-lg border border-primary/20">
                            <div>
                              <p className="text-sm font-bold text-foreground">{referredByClient.name}</p>
                              <p className="text-xs text-muted-foreground">
                                Member ID: #{referredByClient.memberId || '—'} · Phone: {referredByClient.phone}
                              </p>
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-xs font-semibold text-primary"
                              onClick={() => setActiveClientId(referredByClient.id)}
                            >
                              View Profile
                            </Button>
                          </div>
                        );
                      } else if (activeClient.referredByName || activeClient.referredBy) {
                        return (
                          <div className="bg-background p-3 rounded-lg border">
                            <p className="text-sm font-medium text-foreground">{activeClient.referredByName || activeClient.referredBy}</p>
                            <p className="text-[10px] text-muted-foreground mt-0.5">Custom Referral Log (Not linked to database profile)</p>
                          </div>
                        );
                      } else {
                        return <p className="text-xs text-muted-foreground italic">Direct registration / Organic lead (No referrer logged)</p>;
                      }
                    })()}
                  </div>

                  {/* Referred Members */}
                  <div className="p-4 rounded-xl border bg-muted/20">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3">Referred Members</p>
                    {(() => {
                      const referredList = clients.filter(
                        (c) =>
                          c.referredBy === activeClient.memberId ||
                          c.referredBy === activeClient.id ||
                          (c.referredByName && c.referredByName.toLowerCase().trim() === activeClient.name.toLowerCase().trim())
                      );

                      if (referredList.length > 0) {
                        return (
                          <div className="space-y-2">
                            {referredList.map((m) => (
                              <div key={m.id} className="flex items-center justify-between bg-background p-3 rounded-lg border">
                                <div>
                                  <p className="text-sm font-bold text-foreground">{m.name}</p>
                                  <p className="text-xs text-muted-foreground">
                                    Member ID: #{m.memberId || '—'} · Status:{' '}
                                    <span className={m.status === 'Active' ? 'text-green-600 font-semibold' : 'text-muted-foreground'}>
                                      {m.status}
                                    </span>
                                  </p>
                                </div>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="text-xs font-semibold text-primary"
                                  onClick={() => setActiveClientId(m.id)}
                                >
                                  View Profile
                                </Button>
                              </div>
                            ))}
                          </div>
                        );
                      } else {
                        return <p className="text-xs text-muted-foreground italic">This member has not referred anyone yet.</p>;
                      }
                    })()}
                  </div>

                  {/* Guest Invitations & Visitor Attendance */}
                  {isTenantInzan() && <MemberGuestInvitationsTab client={activeClient} />}
                </TabsContent>

                {/* ── AUDIT LOGS TAB ── */}
                <TabsContent value="audit-logs" className="mt-0 outline-none p-5 text-left">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3">Audit Logs History</p>
                  <ClientAuditLogs clientId={activeClient.id} currentUser={currentUser} />
                </TabsContent>

                {/* ── POINTS EXCHANGE TAB ── */}
                <TabsContent value="points" className="mt-0 outline-none p-5 text-left space-y-6">
                  {/* points balance card */}
                  <div className="p-4 rounded-xl border bg-primary/10 border-primary/20 flex items-center justify-between">
                    <div>
                      <p className="text-xs text-muted-foreground uppercase font-bold tracking-wider">Points Balance</p>
                      <p className="text-3xl font-black text-primary mt-1">{activeClient.points || 0} Points</p>
                    </div>
                    <Gift className="h-10 w-10 text-primary opacity-80" />
                  </div>

                  {/* redemptions section */}
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3">Available Point Exchanges</p>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {/* Juice card */}
                      <div className="p-4 rounded-xl border bg-background flex flex-col justify-between space-y-3">
                        <div>
                          <Badge className="bg-primary/20 text-primary hover:bg-primary/20 font-bold text-[10px] tracking-wide mb-1.5">
                            5 POINTS
                          </Badge>
                          <h4 className="text-sm font-bold">Earth's Kitchen Drink</h4>
                          <p className="text-[11px] text-muted-foreground mt-0.5">Redeem 5 points for a free juice/shake from the juice bar.</p>
                        </div>
                        <Button
                          size="sm"
                          className="w-full text-xs font-bold"
                          disabled={(activeClient.points || 0) < 5}
                          onClick={() => handleRedeemPoints(5, 'juice')}
                        >
                          Redeem Now
                        </Button>
                      </div>

                      {/* Group Session */}
                      <div className="p-4 rounded-xl border bg-background flex flex-col justify-between space-y-3">
                        <div>
                          <Badge className="bg-primary/20 text-primary hover:bg-primary/20 font-bold text-[10px] tracking-wide mb-1.5">
                            15 POINTS
                          </Badge>
                          <h4 className="text-sm font-bold">1 Group Session Credit</h4>
                          <p className="text-[11px] text-muted-foreground mt-0.5">Adds 1 group session to current package balance.</p>
                        </div>
                        <Button
                          size="sm"
                          className="w-full text-xs font-bold"
                          disabled={(activeClient.points || 0) < 15}
                          onClick={() => handleRedeemPoints(15, 'group_session')}
                        >
                          Redeem Now
                        </Button>
                      </div>

                      {/* Private Session */}
                      <div className="p-4 rounded-xl border bg-background flex flex-col justify-between space-y-3">
                        <div>
                          <Badge className="bg-primary/20 text-primary hover:bg-primary/20 font-bold text-[10px] tracking-wide mb-1.5">
                            25 POINTS
                          </Badge>
                          <h4 className="text-sm font-bold">1 Private Session (PT)</h4>
                          <p className="text-[11px] text-muted-foreground mt-0.5">Adds 1 private coaching session to package balance.</p>
                        </div>
                        <Button
                          size="sm"
                          className="w-full text-xs font-bold"
                          disabled={(activeClient.points || 0) < 25}
                          onClick={() => handleRedeemPoints(25, 'private_session')}
                        >
                          Redeem Now
                        </Button>
                      </div>
                    </div>
                  </div>

                  {/* points history */}
                  <div className="p-4 rounded-xl border bg-muted/20">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3">Redemption History</p>
                    <ClientAuditLogs clientId={activeClient.id} currentUser={currentUser} mode="points" />
                  </div>
                </TabsContent>

                {/* ── FREEZE TAB ── */}
                <TabsContent value="freeze" className="mt-0 outline-none p-5 text-left space-y-6">
                  {(() => {
                    const rawC = activeClient as any;
                    const resolvedPkgs: ClientPackage[] =
                      activeClient.packages && activeClient.packages.length > 0
                        ? activeClient.packages.map((p, i) => ({ ...p, id: p.id || `pkg-${i}` }))
                        : activeClient.packageType
                          ? [
                              {
                                id: 'primary-0',
                                packageName: activeClient.packageType,
                                status: (activeClient.status === 'Hold' || rawC.isFrozen ? 'Hold' : 'Active') as any,
                                isOnHold: activeClient.status === 'Hold' || Boolean(rawC.isFrozen),
                                holdReason: rawC.freezeReason || 'Frozen membership',
                                startDate: activeClient.startDate || rawC.joinDate || new Date().toISOString().slice(0, 10),
                                endDate: activeClient.membershipExpiry || '',
                                freezeDaysUsed: Number(rawC.freezeDaysUsed || 0),
                              },
                            ]
                          : [];

                    const frozenPkgs = resolvedPkgs.filter((p) => p.status === 'Hold' || p.isOnHold);
                    const activePkgs = resolvedPkgs.filter((p) => p.status === 'Active' && !p.isOnHold);
                    const targetPkg =
                      activePkgs.find((p) => p.id === freezePackageId || p.packageName === freezePackageId) ||
                      activePkgs[0] ||
                      resolvedPkgs[0];

                    const catPkg = packages.find(
                      (cp) => (cp.name || '').trim().toLowerCase() === String(targetPkg?.packageName || activeClient.packageType || '').trim().toLowerCase()
                    );
                    const targetIsSecondary = targetPkg
                      ? isSecondaryPackageLike(targetPkg, catPkg?.category, (catPkg as any)?.hierarchyType || (catPkg as any)?.hierarchy)
                      : false;
                    const hasExplicitTargetFreeze = Boolean(
                      (targetPkg as any)?.benefits?.freezeAllowanceDays !== undefined ||
                      (targetPkg as any)?.freezeAllowanceDays !== undefined ||
                      (catPkg as any)?.benefits?.freezeAllowanceDays !== undefined ||
                      catPkg?.freezeAllowanceDays !== undefined
                    );
                    let freezeAllowanceTotal = targetIsSecondary
                      ? Number(
                          (targetPkg as any)?.benefits?.freezeAllowanceDays ??
                            (targetPkg as any)?.freezeAllowanceDays ??
                            (catPkg as any)?.benefits?.freezeAllowanceDays ??
                            catPkg?.freezeAllowanceDays ??
                            0
                        )
                      : Number(
                          (targetPkg as any)?.benefits?.freezeAllowanceDays ??
                            (targetPkg as any)?.freezeAllowanceDays ??
                            (catPkg as any)?.benefits?.freezeAllowanceDays ??
                            catPkg?.freezeAllowanceDays ??
                            rawC.benefits?.freezeAllowanceDays ??
                            rawC.freezeAllowanceDays ??
                            0
                        );
                    if (!targetIsSecondary && !hasExplicitTargetFreeze && freezeAllowanceTotal === 0) {
                      const lowerPkg = String(targetPkg?.packageName || activeClient.packageType || '').toLowerCase();
                      if (/\b(12\s*month|year|annual|365)\b/i.test(lowerPkg) && !/\bhalf\b/i.test(lowerPkg)) {
                        freezeAllowanceTotal = 30;
                      } else if (/\b(6\s*month|half|semester|180)\b/i.test(lowerPkg)) {
                        freezeAllowanceTotal = 15;
                      } else if (/\b(3\s*month|quarter|90)\b/i.test(lowerPkg)) {
                        freezeAllowanceTotal = 7;
                      }
                    }
                    const freezeUsed = targetIsSecondary
                      ? Number(targetPkg?.freezeDaysUsed ?? 0)
                      : Number(targetPkg?.freezeDaysUsed ?? rawC.freezeDaysUsed ?? rawC.benefits?.freezeDaysUsed ?? 0);
                    const freezeRem = targetIsSecondary || hasExplicitTargetFreeze
                      ? Math.max(0, freezeAllowanceTotal - freezeUsed)
                      : Number(
                          rawC.freezeDaysRemaining ??
                            rawC.freezeCoins ??
                            Math.max(0, freezeAllowanceTotal - freezeUsed)
                        );
                    const effFreezeTotal = Math.max(freezeAllowanceTotal, freezeUsed + freezeRem);
                    const normalizedFreezeType: 'Normal' | 'Back' | 'Medical' =
                      freezeType === 'Medical' ? 'Medical' : freezeType === 'Back Freeze' ? 'Back' : 'Normal';
                    const requestedFreezeDays = freezeStartDate && freezeEndDate
                      ? Math.round((new Date(freezeEndDate).getTime() - new Date(freezeStartDate).getTime()) / 86400000)
                      : 0;
                    const normalFreezeCheck = targetPkg
                      ? validateNormalFreezeRequest(
                          freezeRem,
                          requestedFreezeDays > 0 ? requestedFreezeDays : 1,
                          normalizedFreezeType
                        )
                      : { allowed: true };

                    return (
                      <>
                        {/* Freeze Allowance Balance Banner */}
                        <div className="p-4 rounded-xl border border-cyan-500/30 bg-cyan-500/10 flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <p className="text-xs font-extrabold uppercase tracking-wider text-cyan-700 dark:text-cyan-300">
                              ❄️ Freeze Allowance Balance
                            </p>
                            <p className="text-xs text-muted-foreground mt-0.5">
                              Freezing pauses the membership and automatically extends the package expiry date by the frozen days.
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge variant="outline" className="font-mono text-xs font-black bg-background border-cyan-500/40 text-cyan-600 dark:text-cyan-400 px-3 py-1">
                              {freezeRem} / {effFreezeTotal} Days Remaining ({freezeUsed}d Used)
                            </Badge>
                          </div>
                        </div>

                        {/* Currently Frozen Packages list */}
                        {frozenPkgs.length > 0 && (
                          <div className="p-4 rounded-xl border border-amber-200 bg-amber-500/10 space-y-3">
                            <div className="flex items-center gap-2 text-amber-600">
                              <AlertTriangle className="h-5 w-5" />
                              <p className="text-sm font-bold">Currently Frozen Packages (On Hold)</p>
                            </div>
                            {frozenPkgs.map((pkg, idx) => (
                              <div key={pkg.id || idx} className="bg-background p-3 rounded-lg border flex flex-wrap items-center justify-between gap-4">
                                <div>
                                  <p className="text-sm font-bold text-foreground">{pkg.packageName}</p>
                                  <p className="text-xs text-muted-foreground">
                                    {pkg.holdReason || rawC.freezeReason || 'Frozen package'}
                                    {(pkg as any).freezeStartDate || rawC.freezeStartDate
                                      ? ` • ${(pkg as any).freezeStartDate || rawC.freezeStartDate} → ${(pkg as any).freezeEndDate || rawC.freezeEndDate || '—'}`
                                      : ''}
                                  </p>
                                  {pkg.endDate && (
                                    <p className="text-[11px] font-mono text-emerald-600 mt-0.5">
                                      Extended Package Expiry: {String(pkg.endDate).slice(0, 10)}
                                    </p>
                                  )}
                                </div>
                                <Button
                                  size="sm"
                                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                                  onClick={() => handleUnfreezePackage(pkg.id || pkg.packageName)}
                                >
                                  Resume / Unfreeze Now
                                </Button>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Freeze form */}
                        <div className="p-4 rounded-xl border bg-muted/20 space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                              Pause Package / Freeze Membership
                            </p>
                            {/* Quick Preset Duration Buttons */}
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-bold uppercase text-muted-foreground mr-1">Quick Duration:</span>
                              {[3, 7, 14, 30].map((dPreset) => (
                                <Button
                                  key={dPreset}
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={normalizedFreezeType === 'Normal' && dPreset > freezeRem}
                                  className="h-7 px-2.5 text-xs font-bold border-cyan-500/40 text-cyan-600 hover:bg-cyan-500/15 disabled:opacity-40"
                                  onClick={() => {
                                    const baseStart = freezeStartDate || new Date().toISOString().slice(0, 10);
                                    setFreezeStartDate(baseStart);
                                    const nextEnd = new Date(new Date(baseStart).getTime() + dPreset * 86400000)
                                      .toISOString()
                                      .slice(0, 10);
                                    setFreezeEndDate(nextEnd);
                                    if (!freezePackageId && targetPkg) {
                                      setFreezePackageId(targetPkg.id || targetPkg.packageName);
                                    }
                                  }}
                                >
                                  +{dPreset} Days
                                </Button>
                              ))}
                            </div>
                          </div>

                          {targetPkg && normalizedFreezeType === 'Normal' && !normalFreezeCheck.allowed && (
                            <div className="p-2.5 rounded-lg border border-rose-500/50 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-xs font-semibold flex items-start gap-2">
                              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                              <span>{normalFreezeCheck.error}</span>
                            </div>
                          )}

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-1">
                              <Label className="text-xs font-semibold text-muted-foreground">Select Active Package</Label>
                              <select
                                className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                                value={freezePackageId || targetPkg?.id || targetPkg?.packageName || ''}
                                onChange={(e) => setFreezePackageId(e.target.value)}
                              >
                                {activePkgs.length === 0 ? (
                                  <option value="">No active packages available to freeze</option>
                                ) : (
                                  activePkgs.map((p, idx) => (
                                    <option key={p.id || idx} value={p.id || p.packageName}>
                                      {p.packageName} {p.endDate ? `(Expires: ${String(p.endDate).slice(0, 10)})` : ''}
                                    </option>
                                  ))
                                )}
                              </select>
                            </div>

                            <div className="space-y-1">
                              <Label className="text-xs font-semibold text-muted-foreground">Freeze Type</Label>
                              <select
                                className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                                value={freezeType}
                                onChange={(e) => setFreezeType(e.target.value as any)}
                              >
                                <option value="Normal">Normal Freeze</option>
                                <option value="Back Freeze">Back Freeze (Retroactive)</option>
                                <option value="Medical">Medical Emergency Freeze</option>
                              </select>
                            </div>

                            <div className="space-y-1">
                              <Label className="text-xs font-semibold text-muted-foreground">Freeze Start Date</Label>
                              <Input
                                type="date"
                                className="h-9"
                                value={freezeStartDate}
                                onChange={(e) => setFreezeStartDate(e.target.value)}
                              />
                            </div>

                            <div className="space-y-1">
                              <Label className="text-xs font-semibold text-muted-foreground">Freeze End Date (Resume Date)</Label>
                              <Input
                                type="date"
                                className="h-9"
                                value={freezeEndDate}
                                onChange={(e) => setFreezeEndDate(e.target.value)}
                              />
                            </div>

                            <div className="space-y-1 md:col-span-2">
                              <Label className="text-xs font-semibold text-muted-foreground">Freeze Reason / Notes</Label>
                              <Input
                                type="text"
                                className="h-9 bg-background"
                                value={freezeReason}
                                onChange={(e) => setFreezeReason(e.target.value)}
                                placeholder="e.g. Travel, Retroactive freeze details, Medical notes"
                              />
                            </div>
                          </div>
                          <Button
                            className="w-full text-xs font-bold bg-cyan-600 hover:bg-cyan-700 text-white"
                            disabled={
                              activePkgs.length === 0 ||
                              !normalFreezeCheck.allowed ||
                              (Boolean(freezeEndDate) && requestedFreezeDays <= 0)
                            }
                            onClick={() => handleFreezePackage(freezePackageId || targetPkg?.id || targetPkg?.packageName)}
                          >
                            ❄️ Confirm Freeze &amp; Extend Package Expiry
                          </Button>
                        </div>
                      </>
                    );
                  })()}
                </TabsContent>

                {/* ── DOCUMENTS TAB ── */}
                <TabsContent value="documents" className="mt-0 outline-none p-5 text-left space-y-6">
                  {/* Local Device File Uploader */}
                  {isTenantInzan() && <MemberDocumentUploader client={activeClient} onUpdateClient={updateClient} />}

                  {/* Documents List */}
                  <div className="p-4 rounded-xl border bg-muted/20">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3">Logged Documents</p>
                    {activeClient.documents && activeClient.documents.length > 0 ? (
                      <div className="space-y-2">
                        {activeClient.documents.map((doc) => (
                          <div key={doc.id} className="flex items-center justify-between bg-background p-3 rounded-lg border text-xs">
                            <div className="flex items-center gap-2">
                              <FileText className="h-4 w-4 text-primary" />
                              <div>
                                <p className="font-bold text-foreground">{doc.name}</p>
                                <p className="text-[10px] text-muted-foreground">Logged on: {safeFormatDate(doc.uploadDate, 'dd MMM yyyy')}</p>
                              </div>
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-[11px] h-7 px-2.5 font-bold"
                              onClick={() => window.open(doc.url, '_blank')}
                            >
                              View Doc
                            </Button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground italic">No logged files or documents.</p>
                    )}
                  </div>

                  {/* Add Document Form */}
                  <div className="p-4 rounded-xl border bg-muted/20 space-y-4">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Log New Document</p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <Label className="text-xs font-semibold text-muted-foreground">Document Type / Name</Label>
                        <Input
                          type="text"
                          className="h-9 bg-background"
                          value={newDocName}
                          onChange={(e) => setNewDocName(e.target.value)}
                          placeholder="e.g. Waiver Agreement, ID Copy, Medical Note"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs font-semibold text-muted-foreground">Document Link / URL</Label>
                        <Input
                          type="text"
                          className="h-9 bg-background"
                          value={newDocUrl}
                          onChange={(e) => setNewDocUrl(e.target.value)}
                          placeholder="Google Drive, Dropbox, or file server URL"
                        />
                      </div>
                    </div>
                    <Button className="w-full text-xs font-bold" onClick={handleAddDocument}>
                      Log Document
                    </Button>
                  </div>
                </TabsContent>

                {/* ── TRANSFERS TAB ── */}
                <TabsContent value="transfers" className="mt-0 outline-none p-5 text-left space-y-6">
                  {/* Transfer Package */}
                  <div className="p-4 rounded-xl border bg-muted/20 space-y-4">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Transfer Package to Another Member</p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <Label className="text-xs font-semibold text-muted-foreground">Select Package to Move</Label>
                        <select
                          className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                          value={transferPackageId}
                          onChange={(e) => setTransferPackageId(e.target.value)}
                        >
                          <option value="">Select a package</option>
                          {(activeClient.packages || [])
                            .filter((p) => p.status === 'Active')
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.packageName} ({p.sessionsRemaining} sessions left)
                              </option>
                            ))}
                        </select>
                      </div>

                      <div className="space-y-1">
                        <Label className="text-xs font-semibold text-muted-foreground">Recipient Member</Label>
                        <select
                          className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                          value={transferRecipientId}
                          onChange={(e) => setTransferRecipientId(e.target.value)}
                        >
                          <option value="">Select recipient</option>
                          {clients
                            .filter((c) => c.id !== activeClient.id)
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name} (#{c.memberId || 'None'})
                              </option>
                            ))}
                        </select>
                      </div>

                      <div className="space-y-1 md:col-span-2">
                        <Label className="text-xs font-semibold text-muted-foreground">Transfer Fee (EGP — Optional, Logged to Transfer Report)</Label>
                        <Input
                          type="number"
                          min="0"
                          className="h-9 bg-background"
                          placeholder="0.00"
                          value={transferFee}
                          onChange={(e) => setTransferFee(e.target.value)}
                        />
                      </div>
                    </div>
                    <Button className="w-full text-xs font-bold" onClick={handleTransferPackage}>
                      Execute Package Transfer
                    </Button>
                  </div>

                  {/* Transfer Account / Merge */}
                  <div className="p-4 rounded-xl border border-destructive/20 bg-destructive/5 space-y-4">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-destructive mb-1">Merge & Transfer Whole Account (High Risk)</p>
                    <p className="text-[11px] text-muted-foreground leading-snug">
                      This will transfer all active packages, remaining sessions, and points balance from {activeClient.name} to the recipient member.
                      This member's account status will be set to Expired and points/packages cleared.
                    </p>
                    <div className="space-y-1">
                      <Label className="text-xs font-semibold text-muted-foreground">Select Recipient Member</Label>
                      <select
                        className="flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                        value={accountRecipientId}
                        onChange={(e) => setAccountRecipientId(e.target.value)}
                      >
                        <option value="">Select recipient</option>
                        {clients
                          .filter((c) => c.id !== activeClient.id)
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} (#{c.memberId || 'None'})
                            </option>
                          ))}
                      </select>
                    </div>
                    <Button variant="destructive" className="w-full text-xs font-bold" onClick={handleTransferAccount}>
                      Merge & Deactivate Source Account
                    </Button>
                  </div>
                </TabsContent>

                {/* ── INBODY TAB ── */}
                <TabsContent value="inbody" className="mt-0 outline-none p-5 space-y-5">
                  <MemberBodyTracker
                    client={activeClient}
                    clubName={branding?.companyName || (isInzanTenant ? 'Inzan Athletics' : 'Strike Boxing Club')}
                  />
                </TabsContent>
              </div>
            </Tabs>
          </div>
        )}
      </div>
    )}
      
      <Dialog open={!!upgradeDialogClientId} onOpenChange={(open) => { if (!open) { setUpgradeDialogClientId(null); setUpgradePkgName(''); setUpgradeStartDate(format(new Date(), 'yyyy-MM-dd')); setUpgradePaymentMethod('Cash'); setUpgradeInstapayRef(''); setUpgradeTenders([{ method: 'Cash', amount: 0 }]); setUpgradeInstallmentCount(2); setUpgradeNotes(''); setUpgradeSalesRep('unassigned'); setUpgradePricing(DEFAULT_PRICING_STATE); setUpgradeCreditMode('full_paid'); setUpgradeCustomCredit(''); } }}>
        <DialogContent className="w-[95vw] sm:max-w-2xl md:max-w-3xl lg:max-w-4xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-8">
          <DialogHeader>
            <DialogTitle className="text-xl md:text-2xl font-bold flex items-center gap-2.5">
              <TrendingUp className="h-6 w-6 text-primary" />
              Upgrade Package
            </DialogTitle>
          </DialogHeader>

          <div className="bg-primary/5 border border-primary/20 rounded-2xl p-3.5 my-2 text-xs text-muted-foreground flex items-start gap-2.5">
            <TrendingUp className="h-4 w-4 text-primary shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-foreground">How Upgrades Work:</span> Upgrading transfers active membership tenure to the new tier. The price difference is computed against previous payments, the previous active cycle is retired, and new session entitlements are activated immediately.
            </div>
          </div>

          <div className="py-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Left Column: Selection & Timing */}
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label className="text-sm font-semibold">New Package</Label>
                  {(() => {
                    const upgradeClient = upgradeDialogClientId ? findMemberById(upgradeDialogClientId) : null;
                    return (
                      <CascadingPackageSelector
                        compact
                        packages={dedupedVisiblePackages}
                        selectedPackageName={upgradePkgName}
                        initialCategory={upgradeClient?.memberCategory || upgradeClient?.category || 'Adults'}
                        initialBranch={upgradeClient?.branch || 'All Branches'}
                        branches={branches}
                        onPackageSelect={(pkg) => {
                          setUpgradePkgName(pkg ? pkg.name : '');
                        }}
                      />
                    );
                  })()}
                </div>

                <div className="space-y-2">
                  <Label className="text-sm font-semibold">Start Date</Label>
                  <Input
                    type="date"
                    className="h-11 rounded-xl"
                    value={upgradeStartDate}
                    onChange={e => setUpgradeStartDate(e.target.value)}
                  />
                </div>

                <div className="p-3 bg-muted/20 border border-border/40 rounded-xl text-xs text-muted-foreground leading-relaxed">
                  💡 Current active packages will be marked as Expired. Record the difference amount as a new payment.
                </div>

                {isInzanTenant && (
                  <div className="space-y-3 pt-1">
                    <NationalIdVerificationControl
                      client={findMemberById(upgradeDialogClientId) || null}
                      nationalId={upgradeNationalId}
                      onNationalIdChange={setUpgradeNationalId}
                      scanUrl={upgradeIdScanUrl}
                      onScanUrlChange={setUpgradeIdScanUrl}
                      idPrefix="upgrade-natid"
                      required={false}
                      requireIdNumber={false}
                    />
                    <CorporateDealSelector
                      companies={corporateCompanies}
                      selectedCompanyId={upgradeCorporateId}
                      onSelectCompany={(comp) => {
                        setUpgradeCorporateId(comp?.id || '');
                        applyCorporateDealToPricing(comp, setUpgradePricing);
                      }}
                      onOpenManager={() => setIsCorporateManagerOpen(true)}
                    />
                  </div>
                )}
              </div>

              {/* Right Column: Previously Paid Credit, Calculations & Payment */}
              <div className="space-y-4">
                {(() => {
                  const upgradeClient = upgradeDialogClientId ? findMemberById(upgradeDialogClientId) : null;
                  if (!upgradeClient) return null;
                  const upgradeClientPayments = payments.filter(
                    (p) => p.clientId === upgradeClient.id && !p.deleted_at && (!p.status || p.status === 'paid')
                  );
                  const summary = resolveUpgradePreviousPaymentSummary({
                    clientPackages: upgradeClient.packages,
                    clientPackageType: upgradeClient.packageType,
                    clientPayments: upgradeClientPayments,
                    systemPackages: packages,
                    upgradeDateStr: upgradeStartDate,
                  });
                  const appliedUpgradeCredit = resolveSelectedUpgradeCredit(
                    summary,
                    upgradeCreditMode,
                    upgradeCustomCredit
                  );
                  const pkg = upgradePkgName ? packages.find(p => p.name === upgradePkgName) : null;
                  const endDate = pkg && upgradeStartDate ? safeFormatDate(safeAddDays(upgradeStartDate, pkg.expiryDays), 'dd MMM yyyy') : '';
                  const netAfterCredit = pkg ? Math.max(0, pkg.price - appliedUpgradeCredit) : 0;

                  const sourceBadgeLabel =
                    summary.paidSource === 'payments'
                      ? `From ${summary.matchedPayments.length} payment${summary.matchedPayments.length === 1 ? '' : 's'}`
                      : summary.paidSource === 'package_record'
                      ? 'From package record'
                      : summary.paidSource === 'catalog_fallback'
                      ? 'Catalog price fallback'
                      : 'No payment recorded';

                  const resolvedClientRep = resolveClientSalesRep(upgradeClient, users, currentUser);
                  const isRepLocked = isInzanTenant && resolvedClientRep.hasAssignedRep;
                  const canReassign = isInzanTenant ? canReassignMemberSalesRep(currentUser) : true;
                  const selectableReps = users.filter(
                    u =>
                      (isAssignableSalesUser(u) && u.status !== 'nonworking') ||
                      u.id === upgradeSalesRep ||
                      (currentUser && u.id === currentUser.id && u.role !== 'client')
                  );
                  const hasSelectedUser = upgradeSalesRep === 'unassigned' || selectableReps.some(u => u.id === upgradeSalesRep);
                  const selectedRepLabel =
                    upgradeSalesRep === 'unassigned'
                      ? 'Unassigned'
                      : (users.find(u => u.id === upgradeSalesRep)?.name ||
                          users.find(u => u.id === upgradeSalesRep)?.email ||
                          (upgradeSalesRep === resolvedClientRep.repId ? resolvedClientRep.repName : upgradeSalesRep));

                  return (
                    <>
                      {/* Always-Visible Current Package & Previously Paid Breakdown */}
                      <div className="rounded-2xl bg-emerald-500/5 border border-emerald-500/25 p-4 text-sm space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                              Current Package &amp; Previously Paid
                            </div>
                            <div className="font-semibold text-foreground mt-0.5">
                              {summary.currentPackageName || 'Active Package'}
                            </div>
                            {(summary.startDate || summary.endDate) && (
                              <div className="text-[11px] text-muted-foreground font-mono">
                                {summary.startDate || '—'} → {summary.endDate || '—'}
                              </div>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-lg font-extrabold font-mono text-emerald-700 dark:text-emerald-400">
                              {formatCurrencyAmount(summary.actualAmountPaid)}
                            </div>
                            <span className="inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                              {sourceBadgeLabel}
                            </span>
                          </div>
                        </div>

                        {summary.matchedPayments.length > 0 && (
                          <div className="pt-2 border-t border-emerald-500/15 space-y-1">
                            {summary.matchedPayments.map((mp) => (
                              <div key={mp.id} className="flex items-center justify-between text-xs text-muted-foreground">
                                <span className="font-mono">
                                  {mp.date ? safeFormatDate(mp.date, 'dd MMM yyyy') : 'Paid'} · {mp.method}
                                </span>
                                <span className="font-mono font-semibold text-foreground">
                                  {formatCurrencyAmount(mp.amount)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {pkg && (
                        <>
                          {/* New Package vs Upgrade Credit Summary */}
                          <div className="rounded-2xl bg-muted/30 border border-border/50 p-4 text-sm space-y-2">
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">New Package ({pkg.name}):</span>
                              <span className="font-semibold font-mono">{pkg.price.toLocaleString()} LE</span>
                            </div>
                            <div className="flex justify-between text-xs text-emerald-700 dark:text-emerald-400">
                              <span>
                                Less Upgrade Credit ({upgradeCreditMode === 'full_paid' ? 'Full Paid' : upgradeCreditMode === 'prorated' ? 'Prorated' : 'Custom'}):
                              </span>
                              <span className="font-bold font-mono">-{appliedUpgradeCredit.toLocaleString()} LE</span>
                            </div>
                            <div className="flex justify-between border-t pt-2 mt-1">
                              <span className="font-bold">Difference to Collect:</span>
                              <span className="font-bold text-base font-mono text-primary">
                                {netAfterCredit.toLocaleString()} LE
                              </span>
                            </div>
                            <div className="flex justify-between text-xs pt-1">
                              <span className="text-muted-foreground">Sessions:</span>
                              <span className="font-semibold">{pkg.sessions === 0 ? 'Unlimited' : pkg.sessions}</span>
                            </div>
                            {endDate && (
                              <div className="flex justify-between text-xs">
                                <span className="text-muted-foreground">Expires:</span>
                                <span className="font-semibold">{endDate}</span>
                              </div>
                            )}
                          </div>

                          {/* Upgrade Credit Mode Selector (Default: Full Previously Paid Amount) */}
                          <div className="p-3 bg-muted/40 rounded-xl border border-border/70 text-xs space-y-2">
                            <div className="flex items-center justify-between font-semibold">
                              <span className="text-foreground">Upgrade Credit to Subtract</span>
                              <span className="font-mono text-emerald-700 dark:text-emerald-400 font-bold">
                                -{formatCurrencyAmount(appliedUpgradeCredit)}
                              </span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                              <button
                                type="button"
                                onClick={() => setUpgradeCreditMode('full_paid')}
                                className={`px-2.5 py-2 rounded-lg text-[11px] font-bold border text-left transition-all ${
                                  upgradeCreditMode === 'full_paid'
                                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                                    : 'bg-background text-muted-foreground border-border/60 hover:border-emerald-500/40'
                                }`}
                              >
                                <div>Full Paid</div>
                                <div className="font-mono text-[10px] opacity-90">
                                  -{summary.actualAmountPaid.toLocaleString()} LE
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => setUpgradeCreditMode('prorated')}
                                className={`px-2.5 py-2 rounded-lg text-[11px] font-bold border text-left transition-all ${
                                  upgradeCreditMode === 'prorated'
                                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                                    : 'bg-background text-muted-foreground border-border/60 hover:border-emerald-500/40'
                                }`}
                              >
                                <div>Prorated</div>
                                <div className="font-mono text-[10px] opacity-90">
                                  -{summary.proration.proratedCredit.toLocaleString()} LE ({Math.round(summary.proration.prorationRatio * 100)}%)
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setUpgradeCreditMode('custom');
                                  if (!upgradeCustomCredit) {
                                    setUpgradeCustomCredit(String(summary.actualAmountPaid));
                                  }
                                }}
                                className={`px-2.5 py-2 rounded-lg text-[11px] font-bold border text-left transition-all ${
                                  upgradeCreditMode === 'custom'
                                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                                    : 'bg-background text-muted-foreground border-border/60 hover:border-emerald-500/40'
                                }`}
                              >
                                <div>Custom Credit</div>
                                <div className="font-mono text-[10px] opacity-90">Enter LE</div>
                              </button>
                            </div>

                            {upgradeCreditMode === 'custom' && (
                              <div className="pt-1 flex items-center gap-2">
                                <Label htmlFor="upgrade-custom-credit" className="text-[11px] font-semibold shrink-0">
                                  Custom Credit (LE):
                                </Label>
                                <Input
                                  id="upgrade-custom-credit"
                                  type="number"
                                  min={0}
                                  max={pkg.price}
                                  step={1}
                                  placeholder="e.g. 9650"
                                  value={upgradeCustomCredit}
                                  onChange={(e) => setUpgradeCustomCredit(e.target.value)}
                                  className="h-9 rounded-lg font-mono text-xs"
                                />
                              </div>
                            )}

                            {summary.proration.isProrated && summary.proration.totalDays > 0 && (
                              <div className="grid grid-cols-3 gap-2 pt-1.5 border-t border-border/50 text-[11px] text-muted-foreground">
                                <div>Total: <span className="font-semibold text-foreground">{summary.proration.totalDays}d</span></div>
                                <div>Used: <span className="font-semibold text-foreground">{summary.proration.daysUsed}d</span></div>
                                <div>Remaining: <span className="font-semibold text-foreground">{summary.proration.daysRemaining}d</span></div>
                              </div>
                            )}
                          </div>

                          {(() => {
                            const upgradeCalc = calculatePricing({
                              grossAmount: pkg.price,
                              upgradeCredit: appliedUpgradeCredit,
                              discountType: upgradePricing.discountType,
                              discountValue: upgradePricing.discountValue ? Number(upgradePricing.discountValue) : undefined,
                              amountPaid: upgradePricing.amountPaid ? Number(upgradePricing.amountPaid) : undefined,
                              discountReasonText: upgradePricing.discountReasonText || upgradePricing.discountExplanation,
                            });
                            const activeUpgradeTenders: PaymentTenderLeg[] =
                              upgradeTenders.length >= 2
                                ? upgradeTenders
                                : [
                                    {
                                      method: (upgradeTenders[0]?.method || upgradePaymentMethod || 'Cash') as any,
                                      amount: upgradeCalc.amountPaid,
                                      ...(upgradeTenders[0]?.instapayRef || upgradeInstapayRef
                                        ? { instapayRef: upgradeTenders[0]?.instapayRef || upgradeInstapayRef }
                                        : {}),
                                    },
                                  ];
                            return (
                              <div className="space-y-3.5 pt-1">
                                <div className="grid grid-cols-3 gap-2">
                                  <div className="rounded-xl border border-border/60 bg-background/80 p-2.5">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                                      Difference Due
                                    </span>
                                    <div className="text-base font-black font-mono text-primary mt-0.5">
                                      {upgradeCalc.netAmount.toLocaleString()} LE
                                    </div>
                                    <span className="text-[10px] text-muted-foreground font-mono">
                                      After -{appliedUpgradeCredit.toLocaleString()} credit
                                    </span>
                                  </div>

                                  <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-2.5">
                                    <Label htmlFor="upgrade-paid-amount" className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 block">
                                      Paid Amount
                                    </Label>
                                    <Input
                                      id="upgrade-paid-amount"
                                      type="number"
                                      min={0}
                                      max={upgradeCalc.netAmount}
                                      value={upgradePricing.amountPaid !== '' ? upgradePricing.amountPaid : String(upgradeCalc.amountPaid)}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setUpgradePricing((prev) => ({
                                          ...prev,
                                          amountPaid: val,
                                          allowPartialPayment: val !== '' && Number(val) < upgradeCalc.netAmount,
                                        }));
                                      }}
                                      className="h-8 mt-0.5 font-mono text-sm font-black bg-background"
                                    />
                                    <div className="flex gap-1 mt-1">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setUpgradePricing((prev) => ({
                                            ...prev,
                                            amountPaid: String(upgradeCalc.netAmount),
                                            allowPartialPayment: false,
                                          }))
                                        }
                                        className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25"
                                      >
                                        Full
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const half = Math.round(upgradeCalc.netAmount / 2);
                                          setUpgradePricing((prev) => ({
                                            ...prev,
                                            amountPaid: String(half),
                                            allowPartialPayment: half < upgradeCalc.netAmount,
                                          }));
                                        }}
                                        className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-muted text-muted-foreground hover:text-foreground"
                                      >
                                        50%
                                      </button>
                                    </div>
                                  </div>

                                  <div
                                    className={`rounded-xl border p-2.5 ${
                                      upgradeCalc.remainingBalance > 0.5
                                        ? 'bg-rose-500/10 border-rose-500 text-rose-600 dark:text-rose-400'
                                        : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                                    }`}
                                  >
                                    <span className="text-[10px] font-bold uppercase tracking-wider block">
                                      Unpaid
                                    </span>
                                    <div className="text-base font-black font-mono mt-0.5">
                                      {upgradeCalc.remainingBalance.toLocaleString()} LE
                                    </div>
                                    <span className="text-[10px] font-semibold block">
                                      {upgradeCalc.remainingBalance > 0.5 ? 'Balance Due' : 'Paid in Full'}
                                    </span>
                                  </div>
                                </div>

                                <SplitTenderBuilder
                                  totalDue={upgradeCalc.netAmount}
                                  paidNow={upgradeCalc.amountPaid}
                                  autoSyncPaidFromTenders
                                  onPaidNowChange={(nextPaid) =>
                                    setUpgradePricing((prev) => ({
                                      ...prev,
                                      amountPaid: String(nextPaid),
                                      allowPartialPayment: nextPaid < upgradeCalc.netAmount,
                                    }))
                                  }
                                  tenders={activeUpgradeTenders}
                                  onTendersChange={(nextLegs) => {
                                    setUpgradeTenders(nextLegs);
                                    setUpgradePaymentMethod(nextLegs[0]?.method || 'Cash');
                                    setUpgradeInstapayRef(nextLegs.find((l) => l.method === 'Instapay')?.instapayRef || '');
                                  }}
                                  installmentCount={upgradeInstallmentCount}
                                  onInstallmentCountChange={setUpgradeInstallmentCount}
                                  firstInstallmentDueDate={upgradeFirstDueDate}
                                  onFirstInstallmentDueDateChange={setUpgradeFirstDueDate}
                                  showInstallments
                                  walletBalance={Number(upgradeClient?.walletBalance || 0)}
                                />

                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between">
                                    <Label className="text-sm font-semibold">Sales Representative</Label>
                                    {isRepLocked && (
                                      <Badge variant="outline" className="text-[10px] text-amber-500 border-amber-500/30">
                                        🔒 Locked to Assigned Rep
                                      </Badge>
                                    )}
                                  </div>
                                  <Select
                                    value={upgradeSalesRep}
                                    disabled={isRepLocked && !canReassign}
                                    onValueChange={(val) => val && setUpgradeSalesRep(val)}
                                  >
                                    <SelectTrigger className="h-11 rounded-xl disabled:opacity-70 disabled:cursor-not-allowed">
                                      <SelectValue placeholder="Select Sales Rep">
                                        {selectedRepLabel}
                                      </SelectValue>
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="unassigned">Unassigned</SelectItem>
                                      {!hasSelectedUser && (
                                        <SelectItem value={upgradeSalesRep}>{selectedRepLabel}</SelectItem>
                                      )}
                                      {selectableReps.map(rep => (
                                        <SelectItem key={rep.id} value={rep.id}>{rep.name || rep.email || 'Unknown User'}</SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  {isRepLocked && !canReassign && (
                                    <p className="text-[10px] text-muted-foreground">
                                      Member is locked to assigned sales rep. Only the Sales Manager can reassign.
                                    </p>
                                  )}
                                </div>

                                <PricingDiscountControls
                                  grossAmount={pkg.price}
                                  upgradeCredit={appliedUpgradeCredit}
                                  value={upgradePricing}
                                  onChange={setUpgradePricing}
                                  canApplyDiscount={canApplyDiscount}
                                  showAmountPaid={false}
                                  showReason
                                  idPrefix="upgrade"
                                />

                                <div className="space-y-1.5">
                                  <Label className="text-xs font-semibold">Receipt Serial / Upgrade Notes (Optional)</Label>
                                  <Input
                                    value={upgradeNotes}
                                    onChange={(e) => setUpgradeNotes(e.target.value)}
                                    placeholder="e.g. Receipt # or note"
                                    className="h-10 rounded-xl text-xs"
                                  />
                                </div>

                                {pkg && (() => {
                                  const isUpgradeSgf =
                                    isInzanTenant && isSgfAcademyPackageName(pkg.name, pkg.category);
                                  const isUpgradePt = !isUpgradeSgf && isPtPackageSelection(pkg.name);
                                  if (!isUpgradeSgf && !isUpgradePt) return null;
                                  const pool = isUpgradeSgf ? sgfInstructors : availableCoaches;
                                  const validSelected = pool.find(
                                    (c) =>
                                      c.name.toLowerCase() === (upgradeCoachName || '').toLowerCase() ||
                                      c.id === upgradeCoachName
                                  );
                                  return (
                                    <div className="space-y-1.5 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
                                      <Label className="text-xs font-bold">
                                        {isUpgradeSgf
                                          ? 'SGF Instructor (Required) *'
                                          : 'Assigned Coach (PT)'}
                                      </Label>
                                      <Select
                                        value={validSelected ? validSelected.name : 'unassigned'}
                                        onValueChange={(val) =>
                                          setUpgradeCoachName(val === 'unassigned' ? '' : val || '')
                                        }
                                      >
                                        <SelectTrigger className="h-10 rounded-xl">
                                          <SelectValue
                                            placeholder={
                                              isUpgradeSgf
                                                ? 'Select SGF Instructor *'
                                                : 'Select INZAN Coach'
                                            }
                                          >
                                            {validSelected
                                              ? validSelected.name
                                              : isUpgradeSgf
                                                ? 'Select SGF Instructor *'
                                                : 'Select INZAN Coach'}
                                          </SelectValue>
                                        </SelectTrigger>
                                        <SelectContent>
                                          {!isUpgradeSgf && (
                                            <SelectItem value="unassigned">Unassigned</SelectItem>
                                          )}
                                          {pool.map((c) => (
                                            <SelectItem key={c.id} value={c.name}>
                                              {c.name}
                                              {!isUpgradeSgf && c.branch ? ` (${c.branch})` : ''}
                                            </SelectItem>
                                          ))}
                                        </SelectContent>
                                      </Select>
                                    </div>
                                  );
                                })()}
                              </div>
                            );
                          })()}
                        </>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>
          </div>

          <ActionProgressBar
            active={isSubmittingMemberAction}
            label={memberActionLabel}
            sublabel="Please wait — do not click twice…"
            compact
            className="mt-3"
          />
          <div className="flex flex-col-reverse sm:flex-row gap-3 pt-4 border-t mt-3">
            <Button
              variant="outline"
              disabled={isSubmittingMemberAction}
              className="flex-1 rounded-xl h-11"
              onClick={() => {
                setUpgradeDialogClientId(null);
                setUpgradePkgName('');
                setUpgradeStartDate(format(new Date(), 'yyyy-MM-dd'));
                setUpgradePaymentMethod('Cash');
                setUpgradeInstapayRef('');
                setUpgradeTenders([{ method: 'Cash', amount: 0 }]);
                setUpgradeInstallmentCount(2);
                setUpgradeNotes('');
                setUpgradeSalesRep('unassigned');
                setUpgradePricing(DEFAULT_PRICING_STATE);
                setUpgradeCreditMode('full_paid');
                setUpgradeCustomCredit('');
              }}
            >
              Cancel
            </Button>
            <Button
              className="flex-1 rounded-xl font-bold h-11 shadow-sm"
              disabled={!upgradePkgName || isSubmittingMemberAction}
              onClick={handleUpgradePackage}
            >
              {isSubmittingMemberAction ? 'Processing…' : 'Confirm Upgrade'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!renewDialogClientId} onOpenChange={(open) => { if (!open) { setRenewDialogClientId(null); setRenewPkgName(''); setRenewStartDate(format(new Date(), 'yyyy-MM-dd')); setRenewPaymentMethod('Cash'); setRenewInstapayRef(''); setRenewTenders([{ method: 'Cash', amount: 0 }]); setRenewInstallmentCount(2); setRenewNotes(''); setRenewSalesRep('unassigned'); setRenewPricing(DEFAULT_PRICING_STATE); } }}>
        <DialogContent className="w-[95vw] sm:max-w-2xl md:max-w-3xl lg:max-w-4xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-8">
          <DialogHeader>
            <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <DialogTitle className="text-xl md:text-2xl font-extrabold flex items-center gap-2.5">
                <RotateCcw className="h-6 w-6 text-emerald-600" />
                {isInzanTenant ? 'Renew Member Package' : 'Renew Package'}
              </DialogTitle>
            </div>
          </DialogHeader>

          {isInzanTenant ? (
            (() => {
              const renewClient = renewDialogClientId ? findMemberById(renewDialogClientId) : null;
              if (!renewClient) return null;
              const resolvedClientRep = resolveClientSalesRep(renewClient, users, currentUser);
              const isRepLocked = resolvedClientRep.hasAssignedRep;
              const canReassign = canReassignMemberSalesRep(currentUser);
              const selectableReps = users.filter(
                (u) =>
                  (isAssignableSalesUser(u) && u.status !== 'nonworking') ||
                  u.id === renewSalesRep ||
                  (currentUser && u.id === currentUser.id && u.role !== 'client')
              );
              const hasSelectedUser =
                renewSalesRep === 'unassigned' || selectableReps.some((u) => u.id === renewSalesRep);
              const rawRepLabel =
                renewSalesRep === 'unassigned'
                  ? resolvedClientRep.repName || 'Unassigned'
                  : users.find((u) => u.id === renewSalesRep)?.name ||
                    users.find((u) => u.id === renewSalesRep)?.email ||
                    (renewSalesRep === resolvedClientRep.repId ? resolvedClientRep.repName : renewSalesRep);
              const selectedRepLabel = formatCleanSalesRepLabel(rawRepLabel);

              const currentMatchingPkg = renewClient.packageType
                ? findMatchingPackage(renewClient.packageType)
                : undefined;
              const currentMatchEffectivePrice = currentMatchingPkg
                ? resolveInzanPackagePrice(currentMatchingPkg, renewClient).effectivePrice
                : 0;
              const lastExpiryStr = renewClient.membershipExpiry
                ? safeFormatDate(renewClient.membershipExpiry, 'dd MMM yyyy')
                : 'N/A';

              const todayStr = format(new Date(), 'yyyy-MM-dd');
              const expStr = renewClient.membershipExpiry ? String(renewClient.membershipExpiry).slice(0, 10) : '';
              const isExpFuture = Boolean(expStr && expStr > todayStr);

              const pkg = findMatchingPackage(renewPkgName) || null;
              const effectiveGross = pkg ? resolveInzanPackagePrice(pkg, renewClient).effectivePrice : 0;
              const endDate =
                pkg && renewStartDate
                  ? safeFormatDate(safeAddDays(renewStartDate, pkg.expiryDays), 'dd MMM yyyy')
                  : 'Select package first';
              const renewCalc = calculatePricing({
                grossAmount: effectiveGross,
                discountType: renewPricing.discountType,
                discountValue: renewPricing.discountValue ? Number(renewPricing.discountValue) : undefined,
                amountPaid: renewPricing.amountPaid !== '' ? Number(renewPricing.amountPaid) : undefined,
              });

              const isRenewSgf = Boolean(pkg && isSgfAcademyPackageName(pkg.name, pkg.category));
              const isRenewPt = Boolean(pkg && !isRenewSgf && isPtPackageSelection(pkg.name));
              const showRenewCoachStep = Boolean(pkg && (isRenewSgf || isRenewPt));
              const coachPool = isRenewSgf ? sgfInstructors : availableCoaches;
              const validSelectedCoach = coachPool.find(
                (c) =>
                  c.name.toLowerCase() === (renewCoachName || '').toLowerCase() ||
                  c.id === renewCoachName
              );

              const activeRenewTenders: PaymentTenderLeg[] =
                renewTenders.length >= 2
                  ? renewTenders
                  : [
                      {
                        method: (renewTenders[0]?.method || renewPaymentMethod || 'Cash') as any,
                        amount: renewCalc.amountPaid,
                        ...(renewTenders[0]?.instapayRef
                          ? { instapayRef: renewTenders[0].instapayRef }
                          : renewInstapayRef
                            ? { instapayRef: renewInstapayRef }
                            : {}),
                      },
                    ];

              const updatePaidNow = (nextPaid: number) => {
                const clamped = Math.max(0, Math.min(renewCalc.netAmount, Math.round(nextPaid * 100) / 100));
                setRenewPricing((prev) => ({
                  ...prev,
                  amountPaid: String(clamped),
                  allowPartialPayment: clamped < renewCalc.netAmount,
                }));
                if (renewTenders.length < 2) {
                  setRenewTenders((prev) => [
                    {
                      method: (prev[0]?.method || renewPaymentMethod || 'Cash') as any,
                      amount: clamped,
                      ...(prev[0]?.instapayRef ? { instapayRef: prev[0].instapayRef } : {}),
                    },
                  ]);
                }
              };

              const selectedCorpObj = corporateCompanies.find((c) => c.id === renewCorporateId) || null;
              const renewDiscBadge = formatActiveDiscountBadge({
                discountType: renewPricing.discountType,
                discountValue: renewPricing.discountValue,
                discountAmount: renewCalc.discountAmount,
                corporateName: selectedCorpObj ? (selectedCorpObj.code || selectedCorpObj.name) : null,
              });

              return (
                <div className="py-2 space-y-4">
                  {/* Member Summary Strip */}
                  <div className="rounded-2xl border border-border/70 bg-muted/40 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span>
                        Member: <strong className="text-foreground font-extrabold">{renewClient.name}</strong>{' '}
                        <span className="font-mono text-muted-foreground">
                          (#{getPreferredMemberCode(renewClient, true) || renewClient.memberId || 'N/A'})
                        </span>
                      </span>
                      {renewClient.packageType && (
                        <span>
                          Current: <strong className="text-foreground font-bold">{renewClient.packageType}</strong>
                        </span>
                      )}
                    </div>
                    <span>
                      Last Expiry: <strong className="text-rose-500 font-bold">{lastExpiryStr}</strong>
                    </span>
                  </div>

                  {/* Step 1: Member & Package */}
                  <DadProofStepCard
                    stepNumber={1}
                    title="Step 1: Choose Package & Start Date"
                    subtitle={
                      currentMatchingPkg
                        ? 'Tap the green button for 1-click renewal, or search any package below'
                        : 'Select the package to renew below'
                    }
                  >
                    {currentMatchingPkg && (
                      renewPkgName === currentMatchingPkg.name ? (
                        <div className="w-full min-h-[52px] px-4 py-3 rounded-2xl border-2 border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-extrabold text-sm sm:text-base flex items-center justify-between gap-2">
                          <span>
                            ✓ Renewing Same Package: {currentMatchingPkg.name}
                          </span>
                          <span className="font-mono font-black">
                            {currentMatchEffectivePrice.toLocaleString()} LE
                          </span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setRenewPkgName(currentMatchingPkg.name);
                            setRenewPricing((prev) => ({ ...prev, amountPaid: '', allowPartialPayment: false }));
                            setRenewTenders([
                              { method: renewTenders[0]?.method || 'Cash', amount: currentMatchEffectivePrice },
                            ]);
                          }}
                          className="w-full min-h-[56px] px-4 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm sm:text-base shadow-md transition flex flex-wrap items-center justify-center gap-2 cursor-pointer"
                        >
                          <RotateCcw className="h-5 w-5 shrink-0" />
                          <span>
                            Click Here: Renew Same Package — {currentMatchingPkg.name} ({currentMatchEffectivePrice.toLocaleString()} LE)
                          </span>
                        </button>
                      )
                    )}

                    <CascadingPackageSelector
                      packages={visiblePackages}
                      selectedPackageName={renewPkgName}
                      initialCategory={renewClient.memberCategory || renewClient.category || 'Adults'}
                      initialBranch={renewClient.branch || 'All Branches'}
                      branches={branches}
                      onPackageSelect={(selPkg) => {
                        if (selPkg) {
                          setRenewPkgName(selPkg.name);
                          const resolved = resolveInzanPackagePrice(selPkg, renewClient);
                          setRenewPricing((prev) => ({ ...prev, amountPaid: '', allowPartialPayment: false }));
                          setRenewTenders([
                            { method: renewTenders[0]?.method || 'Cash', amount: resolved.effectivePrice },
                          ]);
                        }
                      }}
                    />

                    {pkg && getUpgradableAccountPrefix(renewClient) && isPrimaryGymMembershipPackage(pkg) && (
                      <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                        ✨ <strong>Auto-Upgrade to Gym Member:</strong> Completing this renewal will assign a new Numeric Gym Member <strong>#ID</strong>, preserve <strong>#{getPreferredMemberCode(renewClient) || renewClient.memberId}</strong> in secondary barcodes, and unlock <strong>Member Rates</strong> on future SGF &amp; Class packages.
                      </div>
                    )}

                    <div className="space-y-2 pt-1">
                      <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                        When Should the Renewal Start?
                      </Label>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <button
                          type="button"
                          onClick={() => setRenewStartDate(todayStr)}
                          className={`min-h-[48px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold border transition cursor-pointer ${
                            renewStartDate === todayStr
                              ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                              : 'bg-background text-foreground border-border hover:bg-muted'
                          }`}
                        >
                          Start Today ({safeFormatDate(todayStr, 'dd MMM')})
                        </button>
                        {isExpFuture && (
                          <button
                            type="button"
                            onClick={() => setRenewStartDate(expStr)}
                            className={`min-h-[48px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold border transition cursor-pointer ${
                              renewStartDate === expStr
                                ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                                : 'bg-background text-foreground border-border hover:bg-muted'
                            }`}
                          >
                            After Expiry ({safeFormatDate(expStr, 'dd MMM')})
                          </button>
                        )}
                        <Input
                          type="date"
                          className={`h-12 rounded-xl font-semibold ${isExpFuture ? '' : 'sm:col-span-2'}`}
                          value={renewStartDate}
                          onChange={(e) => setRenewStartDate(e.target.value)}
                        />
                      </div>
                    </div>
                  </DadProofStepCard>

                  {/* Step 2: Instructor / Coach (Auto-shown ONLY when SGF or PT package is picked) */}
                  {showRenewCoachStep && (
                    <DadProofStepCard
                      stepNumber={2}
                      accent={isRenewSgf ? 'amber' : 'default'}
                      title={
                        isRenewSgf
                          ? 'Step 2: Choose SGF Instructor (Required) *'
                          : 'Step 2: Choose Assigned Coach (PT)'
                      }
                      subtitle={
                        isRenewSgf
                          ? 'Required for every SGF renewal — showing SGF instructors only'
                          : 'Select the INZAN PT coach for this renewal'
                      }
                      rightSlot={
                        isRenewSgf ? (
                          <Badge variant="outline" className="text-xs font-bold border-amber-500/50 text-amber-600 dark:text-amber-300">
                            SGF Academy Only
                          </Badge>
                        ) : undefined
                      }
                    >
                      <Select
                        value={validSelectedCoach ? validSelectedCoach.name : 'unassigned'}
                        onValueChange={(val) =>
                          setRenewCoachName(val === 'unassigned' ? '' : val || '')
                        }
                      >
                        <SelectTrigger className="h-12 rounded-xl bg-background text-base font-bold">
                          <SelectValue
                            placeholder={
                              isRenewSgf
                                ? 'Click here to select SGF Instructor *'
                                : 'Click here to select INZAN Coach'
                            }
                          >
                            {validSelectedCoach
                              ? validSelectedCoach.name
                              : isRenewSgf
                                ? 'Click here to select SGF Instructor *'
                                : 'Click here to select INZAN Coach'}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {!isRenewSgf && <SelectItem value="unassigned">Unassigned</SelectItem>}
                          {coachPool.map((c) => (
                            <SelectItem key={c.id} value={c.name} className="py-2.5 text-sm font-semibold">
                              {c.name}
                              {!isRenewSgf && c.branch ? ` (${c.branch})` : ''}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </DadProofStepCard>
                  )}

                  {/* Step 2/3: Payment & Method */}
                  <DadProofStepCard
                    stepNumber={showRenewCoachStep ? 3 : 2}
                    title={`Step ${showRenewCoachStep ? 3 : 2}: Enter Paid Amount & Payment Method`}
                    subtitle="Tap Paid in Full or 50% Deposit, then tap Cash, Visa, or InstaPay"
                  >
                    {!pkg && (
                      <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300 font-semibold">
                        👆 Choose a package in Step 1 first (or click the green <strong>Renew Same Package</strong> button above).
                      </div>
                    )}
                    <DadProofPaymentSummaryAndMethods
                      grossAmount={effectiveGross}
                      netAmount={renewCalc.netAmount}
                      discountAmount={renewCalc.discountAmount}
                      paidNow={renewCalc.amountPaid}
                      paidInputValue={renewPricing.amountPaid === '' ? renewCalc.netAmount : renewPricing.amountPaid}
                      remainingBalance={renewCalc.remainingBalance}
                      onPaidNowChange={updatePaidNow}
                      tenders={activeRenewTenders}
                      onTendersChange={(nextLegs) => {
                        setRenewTenders(nextLegs);
                        setRenewPaymentMethod(nextLegs[0]?.method || 'Cash');
                        setRenewInstapayRef(nextLegs.find((l) => l.method === 'Instapay')?.instapayRef || '');
                      }}
                      installmentCount={renewInstallmentCount}
                      onInstallmentCountChange={setRenewInstallmentCount}
                      firstInstallmentDueDate={renewFirstDueDate}
                      onFirstInstallmentDueDateChange={setRenewFirstDueDate}
                      showInstallments
                      walletBalance={Number(renewClient.walletBalance || 0)}
                      sessionsLabel={pkg ? (pkg.sessions === 0 ? 'Unlimited' : String(pkg.sessions)) : '—'}
                      endDateLabel={endDate}
                      canApplyDiscount={canApplyDiscount}
                      onConvertRemainingToDiscount={() => {
                        const nextDisc = Math.round((renewCalc.discountAmount + renewCalc.remainingBalance) * 100) / 100;
                        setRenewPricing((prev) => ({
                          ...prev,
                          discountType: 'amount',
                          discountValue: String(nextDisc),
                          amountPaid: '',
                          allowPartialPayment: false,
                        }));
                      }}
                      paidInputId="renew-paid-input"
                    />
                  </DadProofStepCard>

                  {/* Optional Collapsible Drawer 1: Discount or Corporate Deal */}
                  <PosOptionalExtrasDrawer
                    title="Need a Discount or Corporate Deal? Click here"
                    clickHint="Click here to apply a Percentage / Fixed Discount or Corporate Partner deal"
                    icon={<Tag className="h-5 w-5" />}
                    isActive={Boolean(
                      (renewPricing.discountType && renewPricing.discountType !== 'none') ||
                      renewCorporateId
                    )}
                    badges={renewDiscBadge ? [{ label: renewDiscBadge, tone: 'amber' }] : []}
                  >
                    <CorporateDealSelector
                      companies={corporateCompanies}
                      selectedCompanyId={renewCorporateId}
                      onSelectCompany={(comp) => {
                        setRenewCorporateId(comp?.id || '');
                        applyCorporateDealToPricing(comp, setRenewPricing);
                      }}
                      onOpenManager={() => setIsCorporateManagerOpen(true)}
                    />
                    <PricingDiscountControls
                      grossAmount={effectiveGross}
                      value={renewPricing}
                      onChange={setRenewPricing}
                      canApplyDiscount={canApplyDiscount}
                      showAmountPaid={false}
                      showReason
                      idPrefix="renew"
                    />
                  </PosOptionalExtrasDrawer>

                  {/* Optional Collapsible Drawer 2: National ID, Sales Rep & Receipt Note */}
                  <PosOptionalExtrasDrawer
                    title="National ID, Sales Rep & Receipt Note"
                    clickHint="Click here to view or edit Sales Rep, Receipt Serial / Notes, or National ID"
                    icon={<User className="h-5 w-5" />}
                    badges={[
                      {
                        label: `Sales Rep: ${selectedRepLabel}${isRepLocked && !canReassign ? ' 🔒' : ''}`,
                        tone: 'primary',
                      },
                      ...(renewNotes.trim() ? [{ label: 'Note Added', tone: 'amber' as const }] : []),
                      ...(renewNationalId.trim() || renewClient.nationalId
                        ? [{ label: 'ID on File', tone: 'emerald' as const }]
                        : []),
                    ]}
                  >
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <Label className="text-sm font-bold">Sales Representative</Label>
                          {isRepLocked && (
                            <Badge variant="outline" className="text-[10px] text-amber-500 border-amber-500/30">
                              🔒 Locked to Assigned Rep
                            </Badge>
                          )}
                        </div>
                        <Select
                          value={renewSalesRep}
                          disabled={isRepLocked && !canReassign}
                          onValueChange={(val) => val && setRenewSalesRep(val)}
                        >
                          <SelectTrigger className="h-12 rounded-xl disabled:opacity-70 disabled:cursor-not-allowed">
                            <SelectValue placeholder="Select Sales Rep">{selectedRepLabel}</SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="unassigned">Unassigned</SelectItem>
                            {!hasSelectedUser && (
                              <SelectItem value={renewSalesRep}>{selectedRepLabel}</SelectItem>
                            )}
                            {selectableReps.map((rep) => (
                              <SelectItem key={rep.id} value={rep.id}>
                                {rep.name || rep.email || 'Unknown User'}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {isRepLocked && !canReassign && (
                          <p className="text-[11px] text-muted-foreground">
                            Member is locked to assigned sales rep. Only the Sales Manager can reassign.
                          </p>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-sm font-bold">Receipt Serial / Renewal Notes (Optional)</Label>
                        <Input
                          value={renewNotes}
                          onChange={(e) => setRenewNotes(e.target.value)}
                          placeholder="e.g. Receipt # or renewal note"
                          className="h-12 rounded-xl text-sm"
                        />
                      </div>

                      <NationalIdVerificationControl
                        client={renewClient}
                        nationalId={renewNationalId}
                        onNationalIdChange={setRenewNationalId}
                        scanUrl={renewIdScanUrl}
                        onScanUrlChange={setRenewIdScanUrl}
                        idPrefix="renew-natid"
                        required={false}
                        requireIdNumber={false}
                      />
                    </div>
                  </PosOptionalExtrasDrawer>
                </div>
              );
            })()
          ) : (
          <>
          <div className="bg-emerald-500/5 border border-emerald-500/20 rounded-2xl p-3.5 my-2 text-xs text-muted-foreground flex items-start gap-2.5">
            <RotateCcw className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-foreground">How Renewals Work:</span> Renewing archives the existing package cycle, activates a fresh session quota and expiry window, and connects single or split payments directly to the member&apos;s financial record.
            </div>
          </div>

          <div className="py-3">
            {renewDialogClientId && (() => {
              const renewClient = findMemberById(renewDialogClientId);
              if (!renewClient) return null;
              const resolvedRep = resolveClientSalesRep(renewClient, users, currentUser);
              const currentMatchingPkg = renewClient.packageType
                ? findMatchingPackage(renewClient.packageType)
                : undefined;
              const lastExpiryStr = renewClient.membershipExpiry
                ? safeFormatDate(renewClient.membershipExpiry, 'dd MMM yyyy')
                : 'N/A';
              return (
                <div className="text-xs bg-muted/40 p-3.5 rounded-2xl flex flex-wrap items-center justify-between gap-3 mb-4 border border-border/50">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span>
                        Account: <strong className="text-foreground font-bold">{renewClient.name}</strong> (#{renewClient.memberId || 'N/A'})
                      </span>
                      <span>
                        Sales Rep: <strong className="text-foreground font-semibold">{resolvedRep.repName || 'Unassigned'}</strong>
                      </span>
                      <span>
                        Last Expire Date: <strong className="text-rose-500 font-bold">{lastExpiryStr}</strong>
                      </span>
                    </div>
                    {renewClient.packageType && (
                      <div className="text-[11px] text-muted-foreground">
                        Current Package: <strong className="text-foreground">{renewClient.packageType}</strong>
                      </div>
                    )}
                  </div>
                  {currentMatchingPkg && renewPkgName !== currentMatchingPkg.name && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setRenewPkgName(currentMatchingPkg.name);
                        setRenewPricing((prev) => ({ ...prev, amountPaid: '', allowPartialPayment: false }));
                        setRenewTenders([{ method: renewTenders[0]?.method || 'Cash', amount: currentMatchingPkg.price }]);
                      }}
                      className="h-8 text-xs font-bold border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 rounded-xl shrink-0"
                    >
                      <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                      Quick Renew Same Package ({currentMatchingPkg.price.toLocaleString()} LE)
                    </Button>
                  )}
                </div>
              );
            })()}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Left Column: Cascading Package Selector & Date */}
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label className="text-sm font-semibold">Select Package</Label>
                  {(() => {
                    const renewClient = renewDialogClientId ? findMemberById(renewDialogClientId) : null;
                    return (
                      <CascadingPackageSelector
                        packages={visiblePackages}
                        selectedPackageName={renewPkgName}
                        initialCategory={renewClient?.memberCategory || renewClient?.category || 'Adults'}
                        initialBranch={renewClient?.branch || 'All Branches'}
                        branches={branches}
                        onPackageSelect={(pkg) => {
                          if (pkg) {
                            setRenewPkgName(pkg.name);
                            setRenewPricing((prev) => ({ ...prev, amountPaid: '', allowPartialPayment: false }));
                            setRenewTenders([{ method: renewTenders[0]?.method || 'Cash', amount: pkg.price }]);
                          }
                        }}
                      />
                    );
                  })()}
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="text-sm font-semibold">Start Date</Label>
                    {(() => {
                      const renewClient = renewDialogClientId ? findMemberById(renewDialogClientId) : null;
                      const todayStr = format(new Date(), 'yyyy-MM-dd');
                      const expStr = renewClient?.membershipExpiry ? String(renewClient.membershipExpiry).slice(0, 10) : '';
                      const isExpFuture = Boolean(expStr && expStr > todayStr);
                      return (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setRenewStartDate(todayStr)}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer ${
                              renewStartDate === todayStr
                                ? 'bg-primary text-primary-foreground border-primary'
                                : 'bg-muted/50 text-muted-foreground border-border hover:text-foreground'
                            }`}
                          >
                            Today
                          </button>
                          {isExpFuture && (
                            <button
                              type="button"
                              onClick={() => setRenewStartDate(expStr)}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer ${
                                renewStartDate === expStr
                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                  : 'bg-muted/50 text-muted-foreground border-border hover:text-foreground'
                              }`}
                            >
                              After Expiry ({safeFormatDate(expStr, 'dd MMM')})
                            </button>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                  <Input
                    type="date"
                    className="h-11 rounded-xl"
                    value={renewStartDate}
                    onChange={e => setRenewStartDate(e.target.value)}
                  />
                </div>
              </div>

              {/* Right Column: Package Cost / Paid / Unpaid Summary & Multi-Method Payments */}
              <div className="space-y-4">
                {(() => {
                  const pkg = findMatchingPackage(renewPkgName) || null;
                  const effectiveGross = pkg ? pkg.price : 0;
                  const endDate =
                    pkg && renewStartDate
                      ? safeFormatDate(safeAddDays(renewStartDate, pkg.expiryDays), 'dd MMM yyyy')
                      : 'Select package';
                  const renewCalc = calculatePricing({
                    grossAmount: effectiveGross,
                    discountType: renewPricing.discountType,
                    discountValue: renewPricing.discountValue ? Number(renewPricing.discountValue) : undefined,
                    amountPaid: renewPricing.amountPaid !== '' ? Number(renewPricing.amountPaid) : undefined,
                  });
                  const halfAmount = Math.round(renewCalc.netAmount / 2);
                  const activeRenewTenders: PaymentTenderLeg[] =
                    renewTenders.length >= 2
                      ? renewTenders
                      : [
                          {
                            method: (renewTenders[0]?.method || renewPaymentMethod || 'Cash') as any,
                            amount: renewCalc.amountPaid,
                            ...(renewTenders[0]?.instapayRef
                              ? { instapayRef: renewTenders[0].instapayRef }
                              : renewInstapayRef
                                ? { instapayRef: renewInstapayRef }
                                : {}),
                          },
                        ];

                  const updatePaidNow = (nextPaid: number) => {
                    const clamped = Math.max(0, Math.min(renewCalc.netAmount, Math.round(nextPaid * 100) / 100));
                    setRenewPricing((prev) => ({
                      ...prev,
                      amountPaid: String(clamped),
                      allowPartialPayment: clamped < renewCalc.netAmount,
                    }));
                    if (renewTenders.length < 2) {
                      setRenewTenders((prev) => [{
                        method: (prev[0]?.method || renewPaymentMethod || 'Cash') as any,
                        amount: clamped,
                        ...(prev[0]?.instapayRef ? { instapayRef: prev[0].instapayRef } : {}),
                      }]);
                    }
                  };

                  return (
                    <>
                      {!pkg && (
                        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300 font-medium">
                          Select a package on the left (or click <strong>Quick Renew Same Package</strong> above) to auto-fill Package Cost &amp; End Date.
                        </div>
                      )}

                      {/* Redgits-Style Cost / Paid / Unpaid Live Strip */}
                      <div className="rounded-2xl bg-muted/30 border border-border/60 p-3.5 space-y-3">
                        <div className="grid grid-cols-3 gap-2">
                          <div className="rounded-xl bg-background border border-border/70 p-2.5">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                              Package Cost
                            </span>
                            <div className="text-base font-black font-mono text-foreground mt-0.5">
                              {renewCalc.netAmount.toLocaleString()} LE
                            </div>
                            {renewCalc.discountAmount > 0 && pkg && (
                              <span className="text-[10px] line-through text-muted-foreground font-mono">
                                {pkg.price.toLocaleString()} LE
                              </span>
                            )}
                          </div>

                          <div className="rounded-xl bg-background border border-emerald-500/40 p-2.5">
                            <div className="flex items-center justify-between gap-1">
                              <Label htmlFor="renew-paid-input" className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                                Paid Amount
                              </Label>
                            </div>
                            <Input
                              id="renew-paid-input"
                              type="number"
                              min={0}
                              max={renewCalc.netAmount}
                              step="any"
                              value={renewPricing.amountPaid === '' ? renewCalc.netAmount : renewPricing.amountPaid}
                              onChange={(e) => updatePaidNow(Number(e.target.value) || 0)}
                              className="h-8 mt-1 font-mono text-sm font-black text-right px-2"
                            />
                            <div className="flex items-center gap-1 mt-1">
                              <button
                                type="button"
                                onClick={() => updatePaidNow(renewCalc.netAmount)}
                                className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25 cursor-pointer"
                              >
                                Full
                              </button>
                              <button
                                type="button"
                                onClick={() => updatePaidNow(halfAmount)}
                                className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
                              >
                                50%
                              </button>
                            </div>
                          </div>

                          <div
                            className={`rounded-xl border p-2.5 ${
                              renewCalc.remainingBalance > 0.5
                                ? 'bg-rose-500/10 border-rose-500 text-rose-600 dark:text-rose-400'
                                : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            <span className="text-[10px] font-bold uppercase tracking-wider block">
                              Unpaid
                            </span>
                            <div className="text-base font-black font-mono mt-0.5">
                              {renewCalc.remainingBalance.toLocaleString()} LE
                            </div>
                            <span className="text-[10px] font-semibold block">
                              {renewCalc.remainingBalance > 0.5 ? 'Balance Due' : 'Paid in Full'}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1 border-t border-border/40">
                          <span>
                            Sessions:{' '}
                            <strong className="font-semibold">
                              {pkg ? (pkg.sessions === 0 ? 'Unlimited' : pkg.sessions) : '—'}
                            </strong>
                          </span>
                          <span>
                            New End Date: <strong className="font-semibold">{endDate}</strong>
                          </span>
                        </div>
                      </div>

                      <SplitTenderBuilder
                        totalDue={renewCalc.netAmount}
                        paidNow={renewCalc.amountPaid}
                        autoSyncPaidFromTenders
                        onPaidNowChange={(nextPaid) =>
                          setRenewPricing((prev) => ({
                            ...prev,
                            amountPaid: String(nextPaid),
                            allowPartialPayment: nextPaid < renewCalc.netAmount,
                          }))
                        }
                        tenders={activeRenewTenders}
                        onTendersChange={(nextLegs) => {
                          setRenewTenders(nextLegs);
                          setRenewPaymentMethod(nextLegs[0]?.method || 'Cash');
                          setRenewInstapayRef(nextLegs.find((l) => l.method === 'Instapay')?.instapayRef || '');
                        }}
                        installmentCount={renewInstallmentCount}
                        onInstallmentCountChange={setRenewInstallmentCount}
                        firstInstallmentDueDate={renewFirstDueDate}
                        onFirstInstallmentDueDateChange={setRenewFirstDueDate}
                        showInstallments
                        walletBalance={Number((renewDialogClientId ? findMemberById(renewDialogClientId)?.walletBalance : 0) || 0)}
                      />

                      {(() => {
                        const client = findMemberById(renewDialogClientId);
                        const resolvedClientRep = resolveClientSalesRep(client, users, currentUser);
                        const selectableReps = users.filter(
                          u =>
                            (isAssignableSalesUser(u) && u.status !== 'nonworking') ||
                            u.id === renewSalesRep ||
                            (currentUser && u.id === currentUser.id && u.role !== 'client')
                        );
                        const hasSelectedUser = renewSalesRep === 'unassigned' || selectableReps.some(u => u.id === renewSalesRep);
                        const rawRepLabel =
                          renewSalesRep === 'unassigned'
                            ? 'Unassigned'
                            : (users.find(u => u.id === renewSalesRep)?.name ||
                                users.find(u => u.id === renewSalesRep)?.email ||
                                (renewSalesRep === resolvedClientRep.repId ? resolvedClientRep.repName : renewSalesRep));
                        const selectedRepLabel = formatCleanSalesRepLabel(rawRepLabel);
                        return (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <Label className="text-sm font-semibold">Sales Representative</Label>
                            </div>
                            <Select
                              value={renewSalesRep}
                              onValueChange={(val) => val && setRenewSalesRep(val)}
                            >
                              <SelectTrigger className="h-11 rounded-xl">
                                <SelectValue placeholder="Select Sales Rep">
                                  {selectedRepLabel}
                                </SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="unassigned">Unassigned</SelectItem>
                                {!hasSelectedUser && (
                                  <SelectItem value={renewSalesRep}>{selectedRepLabel}</SelectItem>
                                )}
                                {selectableReps.map(rep => (
                                  <SelectItem key={rep.id} value={rep.id}>{rep.name || rep.email || 'Unknown User'}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        );
                      })()}

                      <PricingDiscountControls
                        grossAmount={effectiveGross}
                        value={renewPricing}
                        onChange={setRenewPricing}
                        canApplyDiscount={canApplyDiscount}
                        showAmountPaid={false}
                        showReason
                        idPrefix="renew"
                      />

                      <div className="space-y-1.5">
                        <Label className="text-xs font-semibold">Receipt Serial / Renewal Notes (Optional)</Label>
                        <Input
                          value={renewNotes}
                          onChange={(e) => setRenewNotes(e.target.value)}
                          placeholder="e.g. Receipt # or note"
                          className="h-10 rounded-xl text-xs"
                        />
                      </div>

                      {pkg && isPtPackageSelection(pkg.name) && (() => {
                        const validSelected = availableCoaches.find(
                          (c) =>
                            c.name.toLowerCase() === (renewCoachName || '').toLowerCase() ||
                            c.id === renewCoachName
                        );
                        return (
                          <div className="space-y-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3">
                            <Label className="text-xs font-bold">Assigned Coach (PT)</Label>
                            <Select
                              value={validSelected ? validSelected.name : 'unassigned'}
                              onValueChange={(val) =>
                                setRenewCoachName(val === 'unassigned' ? '' : val || '')
                              }
                            >
                              <SelectTrigger className="h-11 rounded-xl bg-background">
                                <SelectValue placeholder="Select Coach">
                                  {validSelected ? validSelected.name : 'Select Coach'}
                                </SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="unassigned">Unassigned</SelectItem>
                                {availableCoaches.map((c) => (
                                  <SelectItem key={c.id} value={c.name}>
                                    {c.name}
                                    {c.branch ? ` (${c.branch})` : ''}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        );
                      })()}
                    </>
                  );
                })()}
              </div>
            </div>
          </div>
          </>
          )}

          <ActionProgressBar
            active={isSubmittingMemberAction}
            label={memberActionLabel}
            sublabel="Please wait — do not click twice…"
            compact
            className="mt-3"
          />
          <div className="flex flex-col-reverse sm:flex-row gap-3 pt-4 border-t mt-3">
            <Button
              variant="outline"
              disabled={isSubmittingMemberAction}
              className={`rounded-xl font-bold ${isInzanTenant ? 'sm:w-36 h-14 text-base' : 'flex-1 h-11'}`}
              onClick={() => {
                setRenewDialogClientId(null);
                setRenewPkgName('');
                setRenewStartDate(format(new Date(), 'yyyy-MM-dd'));
                setRenewPaymentMethod('Cash');
                setRenewInstapayRef('');
                setRenewTenders([{ method: 'Cash', amount: 0 }]);
                setRenewInstallmentCount(2);
                setRenewNotes('');
                setRenewSalesRep('unassigned');
                setRenewPricing(DEFAULT_PRICING_STATE);
              }}
            >
              Cancel
            </Button>
            <Button
              className={`flex-1 rounded-xl font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm ${isInzanTenant ? 'h-14 text-base sm:text-lg' : 'h-11'}`}
              disabled={!renewPkgName || isSubmittingMemberAction}
              onClick={handleRenewPackage}
            >
              {isSubmittingMemberAction
                ? 'Processing…'
                : isInzanTenant
                  ? 'Complete & Record Renewal Payment'
                  : 'Confirm Renewal'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!addPackageDialogClientId} onOpenChange={(open) => { 
        if (!open) { 
          setAddPackageDialogClientId(null); 
          setAddPackageName(''); 
          setAddPackageStartDate(format(new Date(), 'yyyy-MM-dd')); 
          setAddPackageAmount('');
          setAddPackageMethod('Cash');
          setAddPackageInstapayRef('');
          setAddPackageSalesRep('unassigned');
          setAddPackageCoachName('');
          setAddPackageNotes('');
          setAddPackageRecordPayment(true);
          setAddPackagePricing(DEFAULT_PRICING_STATE);
        } 
      }}>
        <DialogContent className="w-[95vw] sm:max-w-2xl md:max-w-3xl lg:max-w-4xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-8">
          <DialogHeader>
            <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <DialogTitle className="text-xl md:text-2xl font-extrabold flex items-center gap-2.5">
                <Plus className="h-6 w-6 text-emerald-600" />
                Add Package &amp; Record Payment
              </DialogTitle>
            </div>
          </DialogHeader>

          {isInzanTenant ? (
            (() => {
              const client = addPackageDialogClientId ? findMemberById(addPackageDialogClientId) : null;
              if (!client) return null;
              const resolvedClientRep = resolveClientSalesRep(client, users, currentUser);
              const isRepLocked = resolvedClientRep.hasAssignedRep;
              const canReassign = canReassignMemberSalesRep(currentUser);
              const selectableReps = users.filter(
                (u) =>
                  (isAssignableSalesUser(u) && u.status !== 'nonworking') ||
                  u.id === addPackageSalesRep ||
                  (currentUser && u.id === currentUser.id && u.role !== 'client')
              );
              const hasSelectedUser =
                addPackageSalesRep === 'unassigned' || selectableReps.some((u) => u.id === addPackageSalesRep);
              const rawRepLabel =
                addPackageSalesRep === 'unassigned'
                  ? resolvedClientRep.repName || 'Unassigned'
                  : users.find((u) => u.id === addPackageSalesRep)?.name ||
                    users.find((u) => u.id === addPackageSalesRep)?.email ||
                    (addPackageSalesRep === resolvedClientRep.repId ? resolvedClientRep.repName : addPackageSalesRep);
              const selectedRepLabel = formatCleanSalesRepLabel(rawRepLabel);

              const addPkgObj = packages.find((p) => p.name === addPackageName) || null;
              const todayStr = format(new Date(), 'yyyy-MM-dd');
              const endDate =
                addPkgObj && addPackageStartDate
                  ? safeFormatDate(safeAddDays(addPackageStartDate, addPkgObj.expiryDays), 'dd MMM yyyy')
                  : 'Select package first';
              const isAlreadyActive =
                addPkgObj &&
                (client.packages || []).some((p) => p.status === 'Active' && p.packageName === addPkgObj.name);
              const eligibility =
                addPkgObj ? validateMembershipEligibility(client, addPkgObj) : { allowed: true, reason: '' };

              const isAddSgf = Boolean(addPkgObj && isSgfAcademyPackageName(addPackageName, addPkgObj.category));
              const isAddPt = Boolean(addPackageName && !isAddSgf && isPtPackageSelection(addPackageName));
              const showAddCoachStep = Boolean(addPackageName && (isAddSgf || isAddPt));
              const coachPool = isAddSgf ? sgfInstructors : availableCoaches;
              const validSelectedCoach = coachPool.find(
                (c) =>
                  c.name.toLowerCase() === (addPackageCoachName || '').toLowerCase() ||
                  c.id === addPackageCoachName
              );

              const grossBase = addPackageAmount
                ? Number(addPackageAmount)
                : (addPkgObj ? resolveInzanPackagePrice(addPkgObj, client).effectivePrice : 0);
              const pricingCalc = calculatePricing({
                grossAmount: grossBase,
                discountType: addPackagePricing.discountType,
                discountValue: addPackagePricing.discountValue ? Number(addPackagePricing.discountValue) : undefined,
                amountPaid: addPackagePricing.amountPaid !== '' ? Number(addPackagePricing.amountPaid) : undefined,
                discountReasonText: addPackagePricing.discountReasonText || addPackagePricing.discountExplanation,
              });
              const syncedTenders: PaymentTenderLeg[] =
                addPackageTenders.length >= 2
                  ? addPackageTenders
                  : [
                      {
                        method: (addPackageTenders[0]?.method || addPackageMethod || 'Cash') as any,
                        amount: pricingCalc.amountPaid,
                        ...(addPackageTenders[0]?.instapayRef
                          ? { instapayRef: addPackageTenders[0].instapayRef }
                          : addPackageInstapayRef
                            ? { instapayRef: addPackageInstapayRef }
                            : {}),
                      },
                    ];

              const updateAddPaidNow = (nextPaid: number) => {
                const clamped = Math.max(0, Math.min(pricingCalc.netAmount, Math.round(nextPaid * 100) / 100));
                setAddPackagePricing((prev) => ({
                  ...prev,
                  amountPaid: String(clamped),
                  allowPartialPayment: clamped < pricingCalc.netAmount,
                }));
                if (addPackageTenders.length < 2) {
                  setAddPackageTenders((prev) => [
                    {
                      method: (prev[0]?.method || addPackageMethod || 'Cash') as any,
                      amount: clamped,
                      ...(prev[0]?.instapayRef ? { instapayRef: prev[0].instapayRef } : {}),
                    },
                  ]);
                }
              };

              const selectedCorpObj = corporateCompanies.find((c) => c.id === addPackageCorporateId) || null;
              const addDiscBadge = formatActiveDiscountBadge({
                discountType: addPackagePricing.discountType,
                discountValue: addPackagePricing.discountValue,
                discountAmount: pricingCalc.discountAmount,
                corporateName: selectedCorpObj ? (selectedCorpObj.code || selectedCorpObj.name) : null,
              });

              return (
                <div className="py-2 space-y-4">
                  {/* Member Summary Strip */}
                  <div className="rounded-2xl border border-border/70 bg-muted/40 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm">
                    <span>
                      Member: <strong className="text-foreground font-extrabold">{client.name}</strong>{' '}
                      <span className="font-mono text-muted-foreground">
                        (#{getPreferredMemberCode(client, true) || client.memberId || 'N/A'})
                      </span>
                    </span>
                    <span>
                      Status: <strong className="text-foreground font-bold">{client.status || 'Active'}</strong>
                    </span>
                  </div>

                  {/* Step 1: Choose Package & Start Date */}
                  <DadProofStepCard
                    stepNumber={1}
                    title="Step 1: Choose Package & Start Date"
                    subtitle="Select the package below — price, sessions, and expiry fill in automatically"
                  >
                    <CascadingPackageSelector
                      compact
                      packages={dedupedVisiblePackages}
                      selectedPackageName={addPackageName}
                      initialCategory={client.memberCategory || client.category || 'Adults'}
                      initialBranch={client.branch || 'All Branches'}
                      branches={branches}
                      onPackageSelect={(selPkg) => {
                        if (selPkg) {
                          setAddPackageName(selPkg.name);
                          const resolved = resolveInzanPackagePrice(selPkg, client);
                          setAddPackageAmount(String(resolved.effectivePrice));
                          setAddPackagePricing((prev) => ({ ...prev, amountPaid: '', allowPartialPayment: false }));
                          setAddPackageTenders([
                            { method: addPackageTenders[0]?.method || 'Cash', amount: resolved.effectivePrice },
                          ]);
                        } else {
                          setAddPackageName('');
                        }
                      }}
                    />

                    {addPkgObj && !eligibility.allowed && (
                      <div className="text-xs bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 p-3 rounded-xl font-semibold">
                        ⚠️ <strong>Primary Membership Required:</strong> {eligibility.reason}
                      </div>
                    )}
                    {addPkgObj && getUpgradableAccountPrefix(client) && isPrimaryGymMembershipPackage(addPkgObj) && (
                      <div className="text-xs bg-emerald-500/10 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 p-3 rounded-xl font-medium">
                        ✨ <strong>Auto-Upgrade to Gym Member:</strong> Completing this purchase will assign a new Numeric Gym Member <strong>#ID</strong>, preserve <strong>#{getPreferredMemberCode(client) || client.memberId}</strong> in secondary barcodes, and unlock <strong>Member Rates</strong> on future SGF &amp; Class packages.
                      </div>
                    )}
                    {isAlreadyActive && (
                      <div className="text-xs bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 p-3 rounded-xl font-medium">
                        ℹ️ Member already has an active cycle of this package. Confirming will extend/renew their package.
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                            Start Date
                          </Label>
                          <button
                            type="button"
                            onClick={() => setAddPackageStartDate(todayStr)}
                            className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                              addPackageStartDate === todayStr
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-background text-muted-foreground border-border hover:text-foreground'
                            }`}
                          >
                            Start Today
                          </button>
                        </div>
                        <Input
                          type="date"
                          className="h-12 rounded-xl font-semibold"
                          value={addPackageStartDate}
                          onChange={(e) => setAddPackageStartDate(e.target.value)}
                        />
                      </div>

                      <div className="space-y-2">
                        <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                          Package Price (LE)
                        </Label>
                        <Input
                          type="number"
                          placeholder="Amount in LE"
                          className="h-12 rounded-xl font-mono font-black text-base"
                          value={addPackageAmount}
                          onChange={(e) => setAddPackageAmount(e.target.value)}
                        />
                      </div>
                    </div>
                  </DadProofStepCard>

                  {/* Step 2: Instructor / Coach (Auto-shown ONLY when SGF or PT package is picked) */}
                  {showAddCoachStep && (
                    <DadProofStepCard
                      stepNumber={2}
                      accent={isAddSgf ? 'amber' : 'default'}
                      title={
                        isAddSgf
                          ? 'Step 2: Choose SGF Instructor (Required) *'
                          : 'Step 2: Choose Assigned Coach (PT)'
                      }
                      subtitle={
                        isAddSgf
                          ? 'Required for every SGF package — showing SGF instructors only'
                          : 'Select the INZAN PT coach assigned to this package'
                      }
                      rightSlot={
                        isAddSgf ? (
                          <Badge variant="outline" className="text-xs font-bold border-amber-500/50 text-amber-600 dark:text-amber-300">
                            SGF Academy Only
                          </Badge>
                        ) : undefined
                      }
                    >
                      <Select
                        value={validSelectedCoach ? validSelectedCoach.name : 'unassigned'}
                        onValueChange={(val) =>
                          setAddPackageCoachName(val === 'unassigned' ? '' : val || '')
                        }
                      >
                        <SelectTrigger className="h-12 rounded-xl bg-background text-base font-bold">
                          <SelectValue
                            placeholder={
                              isAddSgf
                                ? 'Click here to select SGF Instructor *'
                                : 'Click here to select INZAN Coach'
                            }
                          >
                            {validSelectedCoach
                              ? validSelectedCoach.name
                              : isAddSgf
                                ? 'Click here to select SGF Instructor *'
                                : 'Click here to select INZAN Coach'}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {!isAddSgf && <SelectItem value="unassigned">Unassigned</SelectItem>}
                          {coachPool.map((c) => (
                            <SelectItem key={c.id} value={c.name} className="py-2.5 text-sm font-semibold">
                              {c.name}
                              {!isAddSgf && c.branch ? ` (${c.branch})` : ''}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </DadProofStepCard>
                  )}

                  {/* Step 2/3: Payment & Method */}
                  <DadProofStepCard
                    stepNumber={showAddCoachStep ? 3 : 2}
                    title={`Step ${showAddCoachStep ? 3 : 2}: Enter Paid Amount & Payment Method`}
                    subtitle="Tap Paid in Full or 50% Deposit, then tap Cash, Visa, or InstaPay"
                  >
                    <label className="flex items-center gap-2.5 cursor-pointer text-xs sm:text-sm font-bold">
                      <Checkbox
                        checked={addPackageRecordPayment}
                        onCheckedChange={(checked) => setAddPackageRecordPayment(!!checked)}
                        className="h-5 w-5"
                      />
                      <span>Record Payment in Financials (Recommended)</span>
                    </label>

                    {addPackageRecordPayment && (
                      <DadProofPaymentSummaryAndMethods
                        grossAmount={grossBase}
                        netAmount={pricingCalc.netAmount}
                        discountAmount={pricingCalc.discountAmount}
                        paidNow={pricingCalc.amountPaid}
                        paidInputValue={
                          addPackagePricing.amountPaid === '' ? pricingCalc.netAmount : addPackagePricing.amountPaid
                        }
                        remainingBalance={pricingCalc.remainingBalance}
                        onPaidNowChange={updateAddPaidNow}
                        tenders={syncedTenders}
                        onTendersChange={(nextLegs) => {
                          setAddPackageTenders(nextLegs);
                          if (nextLegs[0]?.method) setAddPackageMethod(nextLegs[0].method);
                          const ipnRef = nextLegs.find((l) => l.method === 'Instapay' && l.instapayRef)?.instapayRef;
                          setAddPackageInstapayRef(ipnRef || '');
                        }}
                        installmentCount={addPackageInstallmentCount}
                        onInstallmentCountChange={setAddPackageInstallmentCount}
                        firstInstallmentDueDate={addPackageFirstDueDate}
                        onFirstInstallmentDueDateChange={setAddPackageFirstDueDate}
                        showInstallments
                        walletBalance={Number((client as any)?.walletBalance || 0)}
                        sessionsLabel={
                          addPkgObj
                            ? addPkgObj.sessions === 0
                              ? 'Unlimited'
                              : String(addPkgObj.sessions)
                            : '—'
                        }
                        endDateLabel={endDate}
                        canApplyDiscount={canApplyDiscount}
                        onConvertRemainingToDiscount={() => {
                          const nextDisc =
                            Math.round((pricingCalc.discountAmount + pricingCalc.remainingBalance) * 100) / 100;
                          setAddPackagePricing((prev) => ({
                            ...prev,
                            discountType: 'amount',
                            discountValue: String(nextDisc),
                            amountPaid: '',
                            allowPartialPayment: false,
                          }));
                        }}
                        paidInputId="addpkg-paid-input"
                      />
                    )}
                  </DadProofStepCard>

                  {/* Collapsible Drawer 1: Discount or Corporate Deal */}
                  {addPackageRecordPayment && (
                    <PosOptionalExtrasDrawer
                      title="Need a Discount or Corporate Deal? Click here"
                      clickHint="Click here to apply a Percentage / Fixed Discount or Corporate Partner deal"
                      icon={<Tag className="h-5 w-5" />}
                      isActive={Boolean(
                        (addPackagePricing.discountType && addPackagePricing.discountType !== 'none') ||
                        addPackageCorporateId
                      )}
                      badges={addDiscBadge ? [{ label: addDiscBadge, tone: 'amber' }] : []}
                    >
                      <CorporateDealSelector
                        companies={corporateCompanies}
                        selectedCompanyId={addPackageCorporateId}
                        onSelectCompany={(comp) => {
                          setAddPackageCorporateId(comp?.id || '');
                          applyCorporateDealToPricing(comp, setAddPackagePricing);
                        }}
                        onOpenManager={() => setIsCorporateManagerOpen(true)}
                      />
                      <PricingDiscountControls
                        grossAmount={grossBase}
                        value={addPackagePricing}
                        onChange={setAddPackagePricing}
                        canApplyDiscount={canApplyDiscount}
                        showAmountPaid={false}
                        hideSummaryCards
                        showReason
                        idPrefix="add-package"
                      />
                    </PosOptionalExtrasDrawer>
                  )}

                  {/* Collapsible Drawer 2: National ID, Sales Rep & Receipt Note */}
                  <PosOptionalExtrasDrawer
                    title="National ID, Sales Rep & Receipt Note"
                    clickHint="Click here to view or edit Sales Rep, Receipt Serial / Notes, or National ID"
                    icon={<User className="h-5 w-5" />}
                    badges={[
                      {
                        label: `Sales Rep: ${selectedRepLabel}${isRepLocked && !canReassign ? ' 🔒' : ''}`,
                        tone: 'primary',
                      },
                      ...(addPackageNotes.trim() ? [{ label: 'Note Added', tone: 'amber' as const }] : []),
                      ...(addPackageNationalId.trim() || client.nationalId
                        ? [{ label: 'ID on File', tone: 'emerald' as const }]
                        : []),
                    ]}
                  >
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <Label className="text-sm font-bold">Sales Representative</Label>
                          {isRepLocked && (
                            <Badge variant="outline" className="text-[10px] text-amber-500 border-amber-500/30">
                              🔒 Locked to Assigned Rep
                            </Badge>
                          )}
                        </div>
                        <Select
                          value={addPackageSalesRep}
                          disabled={isRepLocked && !canReassign}
                          onValueChange={(val) => val && setAddPackageSalesRep(val)}
                        >
                          <SelectTrigger className="h-12 rounded-xl disabled:opacity-70 disabled:cursor-not-allowed">
                            <SelectValue placeholder="Select Sales Rep">{selectedRepLabel}</SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="unassigned">Unassigned</SelectItem>
                            {!hasSelectedUser && (
                              <SelectItem value={addPackageSalesRep}>{selectedRepLabel}</SelectItem>
                            )}
                            {selectableReps.map((rep) => (
                              <SelectItem key={rep.id} value={rep.id}>
                                {rep.name || rep.email || 'Unknown User'}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {isRepLocked && !canReassign && (
                          <p className="text-[11px] text-muted-foreground">
                            Member is locked to assigned sales rep. Only the Sales Manager can reassign.
                          </p>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-sm font-bold">Notes / Receipt Ref (Optional)</Label>
                        <Input
                          placeholder="Optional notes or receipt #"
                          className="h-12 rounded-xl"
                          value={addPackageNotes}
                          onChange={(e) => setAddPackageNotes(e.target.value)}
                        />
                      </div>

                      <NationalIdVerificationControl
                        client={client}
                        nationalId={addPackageNationalId}
                        onNationalIdChange={setAddPackageNationalId}
                        scanUrl={addPackageIdScanUrl}
                        onScanUrlChange={setAddPackageIdScanUrl}
                        idPrefix="addpkg-natid"
                        required={false}
                        requireIdNumber={false}
                      />
                    </div>
                  </PosOptionalExtrasDrawer>
                </div>
              );
            })()
          ) : (
          <div className="py-3">
            {addPackageDialogClientId && (() => {
              const client = findMemberById(addPackageDialogClientId);
              return client ? (
                <div className="text-xs text-muted-foreground bg-muted/40 p-3 rounded-2xl flex flex-wrap items-center justify-between gap-2 mb-4 border border-border/40">
                  <span>Member: <strong className="text-foreground font-semibold">{client.name}</strong> (#{client.memberId || 'N/A'})</span>
                  <span>Branch: <strong className="text-foreground font-semibold">{client.branch || 'General'}</strong></span>
                </div>
              ) : null;
            })()}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Left Column: Package selection & Pricing */}
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <Label className="text-sm font-semibold">Select Package</Label>
                  {(() => {
                    const addClient = addPackageDialogClientId ? findMemberById(addPackageDialogClientId) : null;
                    return (
                      <CascadingPackageSelector
                        compact
                        packages={dedupedVisiblePackages}
                        selectedPackageName={addPackageName}
                        initialCategory={addClient?.memberCategory || addClient?.category || 'Adults'}
                        initialBranch={addClient?.branch || 'All Branches'}
                        branches={branches}
                        onPackageSelect={(pkg) => {
                          if (pkg) {
                            setAddPackageName(pkg.name);
                            setAddPackageAmount(String(pkg.price));
                          } else {
                            setAddPackageName('');
                          }
                        }}
                      />
                    );
                  })()}
                </div>

                <div className="space-y-1.5">
                  <Label className="text-sm font-semibold">Start Date</Label>
                  <Input
                    type="date"
                    className="h-11 rounded-xl"
                    value={addPackageStartDate}
                    onChange={e => setAddPackageStartDate(e.target.value)}
                  />
                </div>

                {addPackageName && addPackageStartDate && (() => {
                  const pkg = packages.find(p => p.name === addPackageName);
                  if (!pkg) return null;
                  const endDate = safeFormatDate(safeAddDays(addPackageStartDate, pkg.expiryDays), 'dd MMM yyyy');
                  const client = findMemberById(addPackageDialogClientId);
                  const isAlreadyActive = (client?.packages || []).some(p => p.status === 'Active' && p.packageName === pkg.name);

                  return (
                    <div className="rounded-2xl bg-muted/30 border border-border/50 p-4 text-sm space-y-2">
                      {isAlreadyActive && (
                        <div className="text-xs bg-amber-500/10 text-amber-600 dark:text-amber-400 p-2.5 rounded-xl font-medium mb-1">
                          ℹ️ Note: Member already has an active cycle of this package. Adding this will register a Renewal and extend their membership.
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Standard Price:</span>
                        <span className="font-semibold font-mono">{pkg.price.toLocaleString()} LE</span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">Hierarchy / Category:</span>
                        <span className="font-semibold">
                          [{getEffectivePackageHierarchy(pkg)}] • {getEffectivePackageCategory(pkg)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">Sessions:</span>
                        <span className="font-semibold">{pkg.sessions === 0 ? 'Unlimited' : pkg.sessions}</span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">Expires:</span>
                        <span className="font-semibold">{endDate}</span>
                      </div>
                    </div>
                  );
                })()}

                <div className="space-y-1.5">
                  <Label className="text-sm font-semibold">Applicable Charge (LE)</Label>
                  <Input
                    type="number"
                    placeholder="Amount in LE"
                    className="h-11 rounded-xl font-mono font-bold text-base"
                    value={addPackageAmount}
                    onChange={e => setAddPackageAmount(e.target.value)}
                  />
                  <p className="text-[10px] text-muted-foreground">Base price before discount. Defaults to the selected package price.</p>
                </div>

                {addPackageRecordPayment && (
                  <PricingDiscountControls
                    grossAmount={addPackageAmount ? Number(addPackageAmount) : (packages.find(p => p.name === addPackageName)?.price || 0)}
                    value={addPackagePricing}
                    onChange={setAddPackagePricing}
                    canApplyDiscount={canApplyDiscount}
                    showAmountPaid
                    hideSummaryCards
                    showReason
                    idPrefix="add-package"
                  />
                )}
              </div>

              {/* Right Column: Coach assignment & Payment settlement */}
              <div className="space-y-4">
                {addPackageName && isPtPackageSelection(addPackageName) && (() => {
                  const validSelected = availableCoaches.find(
                    (c) =>
                      c.name.toLowerCase() === (addPackageCoachName || '').toLowerCase() ||
                      c.id === addPackageCoachName
                  );
                  return (
                    <div className="space-y-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3">
                      <Label className="text-sm font-semibold">Assigned Coach (PT)</Label>
                      <Select
                        value={validSelected ? validSelected.name : 'unassigned'}
                        onValueChange={(val) =>
                          setAddPackageCoachName(val === 'unassigned' ? '' : val || '')
                        }
                      >
                        <SelectTrigger className="h-11 rounded-xl bg-background">
                          <SelectValue placeholder="Select Coach">
                            {validSelected ? validSelected.name : 'Select Coach'}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="unassigned">Unassigned</SelectItem>
                          {availableCoaches.map((c) => (
                            <SelectItem key={c.id} value={c.name}>
                              {c.name}
                              {c.branch ? ` (${c.branch})` : ''}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  );
                })()}

                <div className="rounded-2xl border border-border/50 bg-muted/20 p-4 space-y-3.5">
                  <label className="flex items-center gap-2.5 cursor-pointer text-xs font-semibold">
                    <Checkbox
                      checked={addPackageRecordPayment}
                      onCheckedChange={(checked) => setAddPackageRecordPayment(!!checked)}
                      className="h-4 w-4"
                    />
                    <span>Record Payment Document in Financials</span>
                  </label>

                  {addPackageRecordPayment && (() => {
                    const grossBase = addPackageAmount ? Number(addPackageAmount) : (packages.find(p => p.name === addPackageName)?.price || 0);
                    const pricingCalc = calculatePricing({
                      grossAmount: grossBase,
                      discountType: addPackagePricing.discountType,
                      discountValue: addPackagePricing.discountValue ? Number(addPackagePricing.discountValue) : undefined,
                      amountPaid: addPackagePricing.amountPaid ? Number(addPackagePricing.amountPaid) : undefined,
                      discountReasonText: addPackagePricing.discountReasonText || addPackagePricing.discountExplanation,
                    });
                    const targetClientObj = findMemberById(addPackageDialogClientId);
                    const syncedTenders: PaymentTenderLeg[] =
                      addPackageTenders.length >= 2
                        ? addPackageTenders
                        : [
                            {
                              method: (addPackageTenders[0]?.method || addPackageMethod || 'Cash') as any,
                              amount: pricingCalc.amountPaid,
                              ...(addPackageTenders[0]?.instapayRef ? { instapayRef: addPackageTenders[0].instapayRef } : {}),
                            },
                          ];
                    return (
                    <div className="space-y-3.5 pt-1">
                      <SplitTenderBuilder
                        totalDue={pricingCalc.netAmount}
                        paidNow={pricingCalc.amountPaid}
                        onPaidNowChange={(nextPaid) =>
                          setAddPackagePricing((prev) => ({
                            ...prev,
                            amountPaid: nextPaid < pricingCalc.netAmount ? String(nextPaid) : '',
                            allowPartialPayment: nextPaid < pricingCalc.netAmount,
                          }))
                        }
                        tenders={syncedTenders}
                        onTendersChange={(nextLegs) => {
                          setAddPackageTenders(nextLegs);
                          if (nextLegs[0]?.method) setAddPackageMethod(nextLegs[0].method);
                          const ipnRef = nextLegs.find((l) => l.method === 'Instapay' && l.instapayRef)?.instapayRef;
                          setAddPackageInstapayRef(ipnRef || '');
                        }}
                        installmentCount={addPackageInstallmentCount}
                        onInstallmentCountChange={setAddPackageInstallmentCount}
                        firstInstallmentDueDate={addPackageFirstDueDate}
                        onFirstInstallmentDueDateChange={setAddPackageFirstDueDate}
                        showInstallments
                        walletBalance={Number((targetClientObj as any)?.walletBalance || 0)}
                      />

                      {(() => {
                        const client = findMemberById(addPackageDialogClientId);
                        const resolvedClientRep = resolveClientSalesRep(client, users, currentUser);
                        const selectableReps = users.filter(
                          u =>
                            (isAssignableSalesUser(u) && u.status !== 'nonworking') ||
                            u.id === addPackageSalesRep ||
                            (currentUser && u.id === currentUser.id && u.role !== 'client')
                        );
                        const hasSelectedUser = addPackageSalesRep === 'unassigned' || selectableReps.some(u => u.id === addPackageSalesRep);
                        const selectedRepLabel = formatCleanSalesRepLabel(
                          addPackageSalesRep === 'unassigned'
                            ? 'Unassigned'
                            : (users.find(u => u.id === addPackageSalesRep)?.name ||
                                users.find(u => u.id === addPackageSalesRep)?.email ||
                                (addPackageSalesRep === resolvedClientRep.repId ? resolvedClientRep.repName : addPackageSalesRep))
                        );
                        return (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <Label className="text-sm font-semibold">Sales Representative</Label>
                            </div>
                            <Select
                              value={addPackageSalesRep}
                              onValueChange={(val) => val && setAddPackageSalesRep(val)}
                            >
                              <SelectTrigger className="h-11 rounded-xl">
                                <SelectValue placeholder="Select Sales Rep">
                                  {selectedRepLabel}
                                </SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="unassigned">Unassigned</SelectItem>
                                {!hasSelectedUser && (
                                  <SelectItem value={addPackageSalesRep}>{selectedRepLabel}</SelectItem>
                                )}
                                {selectableReps.map(rep => (
                                  <SelectItem key={rep.id} value={rep.id}>{rep.name || rep.email || 'Unknown User'}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        );
                      })()}

                      <div className="space-y-1.5">
                        <Label className="text-sm font-semibold">Notes / Receipt Ref</Label>
                        <Input
                          placeholder="Optional notes or receipt #"
                          className="h-11 rounded-xl"
                          value={addPackageNotes}
                          onChange={e => setAddPackageNotes(e.target.value)}
                        />
                      </div>
                    </div>
                    );
                  })()}
                </div>
              </div>
            </div>
          </div>
          )}

          <ActionProgressBar
            active={isSubmittingMemberAction}
            label={memberActionLabel}
            sublabel="Please wait — do not click twice…"
            compact
            className="mt-3"
          />
          <div className="flex flex-col-reverse sm:flex-row gap-3 pt-4 border-t mt-3">
            <Button
              variant="outline"
              disabled={isSubmittingMemberAction}
              className={`rounded-xl font-bold ${isInzanTenant ? 'sm:w-36 h-14 text-base' : 'flex-1 h-11'}`}
              onClick={() => { 
                setAddPackageDialogClientId(null); 
                setAddPackageName(''); 
                setAddPackageStartDate(format(new Date(), 'yyyy-MM-dd')); 
                setAddPackageAmount('');
                setAddPackageMethod('Cash'); 
                setAddPackageSalesRep('unassigned'); 
                setAddPackagePricing(DEFAULT_PRICING_STATE);
              }}
            >
              Cancel
            </Button>
            <Button
              className={`flex-1 rounded-xl font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm ${isInzanTenant ? 'h-14 text-base sm:text-lg' : 'h-11'}`}
              disabled={!addPackageName || isSubmittingMemberAction}
              onClick={handleAddPackageToMember}
            >
              {isSubmittingMemberAction
                ? 'Processing…'
                : isInzanTenant
                  ? 'Complete & Add Package'
                  : 'Confirm & Add Package'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {!activeClient && upcomingBirthdays.length > 0 && (
        <Card className="border-pink-200 dark:border-pink-900">
          <CardHeader className="bg-pink-50 dark:bg-pink-900/20 pb-4">
            <CardTitle className="flex items-center justify-between text-pink-600 dark:text-pink-400">
              <span className="flex items-center">
                <Gift className="mr-2 h-5 w-5" />
                Upcoming Birthdays (Give Discounts/Points!)
              </span>
              <Badge variant="outline" className="border-pink-500/40 text-pink-600 dark:text-pink-400 font-bold">
                {upcomingBirthdays.length} Members
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-4">
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {upcomingBirthdays.map(client => (
                <div
                  key={client.id}
                  onClick={() => setActiveClientId((client as any).mergedInto || client.id)}
                  className="flex items-center justify-between p-3.5 border border-border rounded-xl cursor-pointer hover:border-pink-500/60 hover:bg-pink-500/5 transition-all group"
                  title="Click to open member profile"
                >
                  <div className="min-w-0 pr-2">
                    <div className="flex items-center gap-2">
                      <p className="font-bold text-sm text-foreground group-hover:text-pink-600 dark:group-hover:text-pink-400 group-hover:underline truncate">
                        {client.name}
                      </p>
                      {getPreferredMemberCode(client, isInzanTenant) && (
                        <Badge variant="secondary" className="text-[10px] font-mono px-1.5 py-0 h-4 shrink-0">
                          #{getPreferredMemberCode(client, isInzanTenant)}
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5 flex items-center gap-2">
                      <span className="text-pink-600 dark:text-pink-400 font-semibold">
                        🎂 {client.dateOfBirth ? safeFormatDate(client.dateOfBirth, 'MMMM do', '') : ''}
                      </span>
                      {client.phone && (
                        <span className="font-mono text-[11px] opacity-80">• {client.phone}</span>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation();
                        setWhatsAppClient(client);
                      }}
                      className="h-8 text-xs font-bold text-pink-600 border-pink-200 dark:border-pink-800 hover:bg-pink-50 dark:hover:bg-pink-950/50"
                    >
                      Send Offer
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <SimpleSaleWizardModal
        open={simpleWizardOpen}
        onOpenChange={setSimpleWizardOpen}
        initialClient={simpleWizardClient}
        modeLabel={isInzanTenant ? 'Add Package & Payment (Simple Mode)' : 'Fast Sale & Enrollment (Simple Mode)'}
        onSwitchToAdvanced={(cid) => {
          setSimpleWizardOpen(false);
          const targetId = cid || simpleWizardClient?.id;
          if (targetId) {
            setAddPackageDialogClientId(targetId);
            setAddPackageName('');
            setAddPackageStartDate(format(new Date(), 'yyyy-MM-dd'));
            setAddPackageAmount('');
            setAddPackageMethod('Cash');
            setAddPackageRecordPayment(true);
          } else {
            setIsNewMemberOpen(true);
          }
        }}
        onSuccess={(cid) => setActiveClientId(cid)}
      />
    </div>
  );
}

export default React.memo(Clients);

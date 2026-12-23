import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useAppData, useAppNavigationActions, useHeaderSearchActions } from './context';
import { useLanguage } from './contexts/LanguageContext';
import { SALES_NAME_MAPPING, toCanonical, isAssignableSalesUser, resolveClientSalesRep } from './constants';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { format, parseISO, addDays } from 'date-fns';
import { safeFormatDate, safeAddDays, toValidDate, safeIsoDate, getGymDateString } from './utils/dateUtils';
import { Payment, Client, RefundDetails, PaymentTenderLeg } from './types';
import SimpleSaleWizardModal from './components/simple/SimpleSaleWizardModal';
import { BlacklistQuickButton } from './components/BlacklistActionTools';
import { SplitTenderBuilder } from './components/SplitTenderBuilder';
import {
  aggregateTenderTotals,
  buildPaymentTenderPayload,
  formatMethodShortLabel,
  getPaymentTenderColumns,
  normalizePaymentTenders,
  paymentIncludesMethod,
} from './utils/paymentTenders';
import { isUnifiedSinglePosMode, resolveEffectiveUiMode } from './utils/uiMode';
import { buildAvailableCoachesList, buildSgfInstructorsList } from './utils/coachDirectory';
import { isSgfAcademyPackageName } from './utils/sgfScope';
import { resolveInzanPackagePrice } from './utils/inzanPricingEngine';
import {
  PosOptionalExtrasDrawer,
  DadProofStepCard,
  DadProofPaymentSummaryAndMethods,
  formatCleanSalesRepLabel,
  formatActiveDiscountBadge,
} from './components/PosOptionalExtrasDrawer';
import { resolveUserDisplay } from './utils/resolveUserDisplay';
import { calculatePricing, computeFixedDiscountFromTargetPrice, formatCurrencyAmount, getEffectivePaymentCollected, buildSyncedPaymentAmountUpdates, buildSyncedEditPaymentUpdates, resolveUpgradePreviousPaymentSummary, resolveSelectedUpgradeCredit, type UpgradeCreditMode } from './utils/pricing';
import PricingDiscountControls, { QUICK_DISCOUNT_REASONS, DEFAULT_PRICING_STATE, validateDiscountJustification, validatePartialOrDiscountChoice, type PricingControlsState } from './components/PricingDiscountControls';
import { rankPackagesForSearch } from './utils/packageSearch';
import { addDoc, collection } from 'firebase/firestore';
import { formatCairoDateTime } from './utils/inzanNote2Helpers';
import { getEgyptDate } from './utils';
import { holdPayment, releasePayment, getHoldStatusInfo } from './utils/holdUtils';
import { Plus, DollarSign, CreditCard, Banknote, FileText, Smartphone, Printer, Search, Trash2, ChevronLeft, ChevronRight, User, UserPlus, Pause, Play, TrendingUp, Receipt, RotateCcw, Tag, MoreHorizontal, SlidersHorizontal, X, Sparkles } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Checkbox } from '@/components/ui/checkbox';
import { AlertDialog } from './components/AlertDialog';
import { PaymentCategory, PAYMENT_CATEGORIES, resolvePaymentCategory } from './utils/paymentCategories';
import { createApprovalRequest } from './services/approvalService';
import CascadingPackageSelector from './components/CascadingPackageSelector';
import {
  canReassignMemberSalesRep,
  isFinanceOrAccountantUser,
  isGeneralManagerOrCEO,
  isPaymentEditableByStaff,
  isStrictlyScopedSalesRep,
  filterPaymentsToUser,
  getRevenueScopeForUser,
  isPaymentInRevenueScope,
} from './utils/permissions';
import { validateMembershipEligibility } from './utils/membershipRules';
import { resolvePaymentBranch, normalizeBranchName, isVirtualBranch } from './utils/branchUtils';
import { matchesPhoneSearch } from './utils/phoneUtils';
import { matchesFuzzyNameSearch, scoreNameMatch } from './utils/fuzzyNameSearch';
import { rankClientsForPicker, RankedClientMatch } from './utils/memberSearch';
import { lookupExactClientById } from './utils/clientRemoteLookup';
import { toCanonicalBranchId, MEMBER_CATEGORIES, MemberCategory } from './utils/memberCategories';
import { isTenantInzan, isValidNationalIdOrPassport, isValidEgyptianMobile } from './utils/inzanOrg';
import { db, getTenantId } from './firebase';
import { fetchPaymentsPageD1, isD1AdapterActive, type PaymentsPageD1Response } from './lib/d1FirestoreAdapter';
import { uploadTenantAsset } from './services/storageService';
import { addAuditLog } from './services/auditService';
import { useOperationId } from './hooks/useOperationId';
import { ActionProgressBar } from './components/ui/ActionProgressBar';
import { ShieldAlert, Paperclip, MessageCircle, CheckCircle, Clock, Download, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { calculateSplitTenderRemaining, splitInstallmentsEvenly } from './utils/installmentSplitter';
import { buildWhatsAppPaymentReceiptUrl, buildWhatsAppPackageContractMessage, notifyPaymentWithWhatsAppReceipt, openWhatsAppUrl } from './utils/whatsappTemplates';
import {
  validateOrExtractInstapayRef,
  calculateBnplSchedule,
  buildWhatsAppPaymentLinkUrl,
  generateEgyptianEtaTaxCsv,
} from './utils/egyptianPayments';
import { ShiftHandoverDialog } from './components/ShiftHandoverDialog';
import { SalesPaymentSheetPanel } from './components/sales/SalesPaymentSheetPanel';
import {
  checkDuplicatePayment,
  isExcludedDuplicatePayment,
  isPlaceholderInstructorName,
} from './utils/duplicateEntryValidation';
import {
  DuplicateEntryWarning,
  isDuplicateGateSatisfied,
  logDuplicateOverrideAudit,
} from './components/DuplicateEntryWarning';
import { evaluatePaymentIncomplete } from './utils/incompleteRecords';

function Payments({
  isSimpleMode: propSimpleMode,
  openRecordPaymentNonce = 0,
}: {
  isSimpleMode?: boolean;
  openRecordPaymentNonce?: number;
} = {}) {
  const { t, language, isRtl } = useLanguage();
  const {
    clients,
    allClients,
    users,
    updateClient,
    addClient,
    currentUser,
    previewRole,
    branding,
    canDeletePayments,
    branches,
    processPaymentTransaction,
    features,
    packages,
    coaches,
    payments,
    addPayment,
    deletePayment,
    updatePayment,
    fetchExpiredMembers,
    expiredLoaded,
    loadingExpired,
    fetchHistoricalPayments,
    historicalPaymentsLoaded,
    loadingHistoricalPayments,
    can,
  } = useAppData();
  const { setActiveTab, setActiveClientId } = useAppNavigationActions();
  const { clearHeaderSearch } = useHeaderSearchActions();
  const userByIdMap = React.useMemo(() => new Map(users.map(u => [u.id, u])), [users]);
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
  const [isNewPaymentOpen, setIsNewPaymentOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('action') === 'record-payment' || params.get('newPayment') === '1';
  });

  useEffect(() => {
    if (openRecordPaymentNonce > 0) {
      setIsNewPaymentOpen(true);
    }
  }, [openRecordPaymentNonce]);

  // Sync Record Payment full-screen page with browser URL history (Back / Forward buttons)
  const isPopStatePaymentRef = useRef(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isPopStatePaymentRef.current) {
      isPopStatePaymentRef.current = false;
      return;
    }
    const url = new URL(window.location.href);
    const currentAction = url.searchParams.get('action') || '';
    const nextAction = isNewPaymentOpen ? 'record-payment' : '';
    if (currentAction !== nextAction) {
      if (nextAction) url.searchParams.set('action', nextAction);
      else url.searchParams.delete('action');
      window.history.pushState({ tab: 'payments', action: nextAction }, '', url.toString());
    }
  }, [isNewPaymentOpen]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      const shouldOpen = params.get('action') === 'record-payment';
      isPopStatePaymentRef.current = true;
      setIsNewPaymentOpen(shouldOpen);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const [isShiftHandoverOpen, setIsShiftHandoverOpen] = useState(false);
  const [bnplMonths, setBnplMonths] = useState<3 | 6 | 9 | 12>(6);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  const isInzan = isTenantInzan(branding?.companyName) || getTenantId() === 'inzanathletics';
  const availableCoaches = React.useMemo(
    () => buildAvailableCoachesList(coaches || [], users || [], isInzan),
    [coaches, users, isInzan]
  );
  const sgfInstructors = React.useMemo(
    () => (isInzan ? buildSgfInstructorsList(coaches || [], users || [], currentUser) : []),
    [coaches, users, currentUser, isInzan]
  );
  const simpleModeEnabled = features?.simpleModeSwitcher ?? isInzan;
  const showTenderBreakdown = features?.paymentsTenderBreakdown ?? isInzan;
  const resolvedSimpleMode = React.useMemo(() => {
    if (isUnifiedSinglePosMode(isInzan)) return false;
    if (!simpleModeEnabled) return false;
    if (typeof propSimpleMode === 'boolean') return propSimpleMode;
    try {
      const saved = currentUser?.id ? localStorage.getItem(`inzan_ui_mode_${currentUser.id}`) : null;
      if (!isInzan) {
        const isAdminOrMgr = ['super_admin', 'crm_admin', 'admin', 'manager'].includes(currentUser?.role || '');
        if (!isAdminOrMgr) return true;
        return saved === 'simple';
      }
      return resolveEffectiveUiMode(currentUser, saved) === 'simple';
    } catch {
      return isInzan ? resolveEffectiveUiMode(currentUser, null) === 'simple' : false;
    }
  }, [simpleModeEnabled, isInzan, propSimpleMode, currentUser]);
  const [simplePaymentOpen, setSimplePaymentOpen] = useState(false);
  const [simpleWizardClient, setSimpleWizardClient] = useState<Client | null>(null);
  const [hasOpenedAdvancedPos, setHasOpenedAdvancedPos] = useState<boolean>(isNewPaymentOpen);
  useEffect(() => {
    if (isNewPaymentOpen && !hasOpenedAdvancedPos) {
      setHasOpenedAdvancedPos(true);
    }
  }, [isNewPaymentOpen, hasOpenedAdvancedPos]);
  // Pre-warm Advanced POS off the critical frame while Simple Mode is open so the very first mode switch is instant
  useEffect(() => {
    if (!simplePaymentOpen || hasOpenedAdvancedPos) return;
    const timer = window.setTimeout(() => {
      React.startTransition(() => setHasOpenedAdvancedPos(true));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [simplePaymentOpen, hasOpenedAdvancedPos]);
  const showSplitTender = features?.splitTenderPayments !== undefined ? features.splitTenderPayments : true;
  const showCorporateDiscounts = features?.corporateDiscounts !== undefined ? features.corporateDiscounts : isInzan;
  const isCurrentUserAdmin = currentUser?.role === 'admin' || currentUser?.role === 'super_admin' || currentUser?.role === 'crm_admin';
  const isSalesManager = canReassignMemberSalesRep(currentUser);

  // RedGITS v17.12 Parity: Unlimited N-Way Split Payment + Dynamic Installment Schedule Builder State
  const [useSplitTender, setUseSplitTender] = useState(false);
  const [secondaryMethod, setSecondaryMethod] = useState<Payment['method']>('Credit Card');
  const [primaryTenderAmount, setPrimaryTenderAmount] = useState('');
  const [paymentTenders, setPaymentTenders] = useState<PaymentTenderLeg[]>([{ method: 'Cash', amount: 0 }]);
  const [installmentCount, setInstallmentCount] = useState(2);
  const [firstInstallmentDueDate, setFirstInstallmentDueDate] = useState(() => format(addDays(new Date(), 30), 'yyyy-MM-dd'));

  // Corporate Discount Verification State
  const [discountReason, setDiscountReason] = useState<'Standard' | 'Corporate' | 'Referral' | 'Promotional'>('Standard');
  const [discountReasonText, setDiscountReasonText] = useState<string>('');
  const [corporateProofUrl, setCorporateProofUrl] = useState<string>('');
  const [corporateProofFileName, setCorporateProofFileName] = useState<string>('');
  const [isUploadingCorporateProof, setIsUploadingCorporateProof] = useState<boolean>(false);
  const [isSubmittingPayment, setIsSubmittingPayment] = useState<boolean>(false);
  const [submittingPaymentLabel, setSubmittingPaymentLabel] = useState<string>('Processing payment…');
  const isSubmittingPaymentRef = useRef<boolean>(false);

  // Pre-Payment Verification Gate (National ID) State
  const [inlineNationalId, setInlineNationalId] = useState<string>('');
  const [newClientNationalId, setNewClientNationalId] = useState<string>('');
  const [isSavingNationalId, setIsSavingNationalId] = useState<boolean>(false);

  // Sales Rep Reassign Confirmation Dialog State
  const [salesReassignConfirmOpen, setSalesReassignConfirmOpen] = useState<boolean>(false);
  const [pendingSalesName, setPendingSalesName] = useState<string>('');
  const [reassignPaymentTarget, setReassignPaymentTarget] = useState<{ isEdit: boolean; oldName: string; newName: string; paymentId?: string } | null>(null);
  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null);
  const [showPaymentSheet, setShowPaymentSheet] = useState(false);
  const [editPaymentDate, setEditPaymentDate] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editOriginalGross, setEditOriginalGross] = useState('');
  const [editAutoDiscountEnabled, setEditAutoDiscountEnabled] = useState(true);
  const [editDiscountReason, setEditDiscountReason] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editBranch, setEditBranch] = useState('');
  const [editMethod, setEditMethod] = useState<Payment['method']>('Cash');
  const [editTenders, setEditTenders] = useState<PaymentTenderLeg[]>([{ method: 'Cash', amount: 0 }]);
  const [editSalesName, setEditSalesName] = useState('');
  const [editCoachName, setEditCoachName] = useState('');
  const [editClientName, setEditClientName] = useState('');
  const [editClientPhone, setEditClientPhone] = useState('');
  const [alertOpen, setAlertOpen] = useState(false);
  const [alertTitle, setAlertTitle] = useState('');
  const [alertDescription, setAlertDescription] = useState('');
  
  const [isRefundDialogOpen, setIsRefundDialogOpen] = useState(false);
  const [refundPaymentId, setRefundPaymentId] = useState<string | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundMethod, setRefundMethod] = useState<'Original Method' | 'Cash' | 'Bank Transfer'>('Original Method');
  
  const [clientId, setClientId] = useState('');
  const [clientSearch, setClientSearch] = useState('');
  const [clientDropdownOpen, setClientDropdownOpen] = useState(false);
  const [activeClientIndex, setActiveClientIndex] = useState(0);
  const [remoteMatchedClients, setRemoteMatchedClients] = useState<Client[]>([]);
  const [searchingRemoteClients, setSearchingRemoteClients] = useState(false);
  const clientDropdownRef = useRef<HTMLDivElement>(null);

  const searchableClients = React.useMemo(() => {
    const byId = new Map<string, Client>();
    for (const list of [clients, allClients || [], remoteMatchedClients]) {
      for (const c of list) {
        if (c?.id && !byId.has(c.id)) {
          byId.set(c.id, c);
        }
      }
    }
    return Array.from(byId.values());
  }, [clients, allClients, remoteMatchedClients]);

  const findClientById = React.useCallback(
    (id?: string | null) => {
      if (!id) return undefined;
      return searchableClients.find((c) => c.id === id);
    },
    [searchableClients]
  );

  // New member inline creation
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [newClientName, setNewClientName] = useState('');
  const [newClientPhone, setNewClientPhone] = useState('');
  const [newClientBranch, setNewClientBranch] = useState('');
  const [newClientLinked, setNewClientLinked] = useState(false);
  const [newClientGender, setNewClientGender] = useState<'Male' | 'Female' | 'Other' | 'Prefer not to say'>('Male');
  const [newClientCategory, setNewClientCategory] = useState<MemberCategory>('Adults');
  const [pendingNewPhone, setPendingNewPhone] = useState<string | null>(null);
  const [isWalkInGuest, setIsWalkInGuest] = useState(false);
  const [guestClientName, setGuestClientName] = useState('');
  const [paymentBranch, setPaymentBranch] = useState('');

  useEffect(() => {
    if (!pendingNewPhone) return;
    const found = findClientById(clientId) || searchableClients.find(c => c.phone === pendingNewPhone || matchesPhoneSearch(c.phone, pendingNewPhone));
    if (found) {
      setClientId(found.id);
      setClientSearch(`${found.name}${found.phone ? ` (${found.phone})` : ''}`);
      setPendingNewPhone(null);
    }
  }, [searchableClients, clientId, findClientById, pendingNewPhone]);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<Payment['method']>('Cash');
  const [instapayRef, setInstapayRef] = useState('');
  const [packageType, setPackageType] = useState('');
  const [customPackage, setCustomPackage] = useState('');
  const [coachName, setCoachName] = useState('');
  const [customCoachName, setCustomCoachName] = useState('');
  const [notes, setNotes] = useState('');
  const [recordedById, setRecordedById] = useState('');
  const [paymentDate, setPaymentDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [startDate, setStartDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [endDate, setEndDate] = useState('');
  const [salesName, setSalesName] = useState('');

  const [searchTerm, setSearchTerm] = useState('');
  const [filterMethod, setFilterMethod] = useState('All');
  const [filterBranch, setFilterBranch] = useState('All');
  const [filterSalesName, setFilterSalesName] = useState('All');
  const [filterPackage, setFilterPackage] = useState('All');
  const [filterCoach, setFilterCoach] = useState('All');
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');
  const [filterDuplicatesMode, setFilterDuplicatesMode] = useState<'exclude' | 'only' | 'all'>('exclude');
  const [filterIncompleteOnly, setFilterIncompleteOnly] = useState(false);
  const [paymentDupOverrideReason, setPaymentDupOverrideReason] = useState('');
  const [paymentDupOverrideNote, setPaymentDupOverrideNote] = useState('');
  const [sortConfig, setSortConfig] = useState<{key: keyof Payment | 'date', direction: 'asc' | 'desc'}>({key: 'date', direction: 'desc'});
  const [discountType, setDiscountType] = useState<'percentage' | 'amount' | ''>('');
  const [discountInputMode, setDiscountInputMode] = useState<'none' | 'percentage' | 'amount' | 'target_price'>('none');
  const [targetFinalPrice, setTargetFinalPrice] = useState('');
  const [discountValue, setDiscountValue] = useState('');
  const [discountedAmount, setDiscountedAmount] = useState('');
  const [amountPaid, setAmountPaid] = useState('');
  const [allowPartialPayment, setAllowPartialPayment] = useState(false);
  const [paymentCategory, setPaymentCategory] = useState<PaymentCategory>('Memberships');
  const [overridePaymentCategory, setOverridePaymentCategory] = useState(false);
  const [receiptNumber, setReceiptNumber] = useState('');
  const [isMemberOnHold, setIsMemberOnHold] = useState(false);

  // Server-side D1 historical pagination state (hooks resolved below after revenueScope/isRep)
  const [serverArchiveMode, setServerArchiveMode] = useState(false);
  const [serverPaymentsPage, setServerPaymentsPage] = useState<PaymentsPageD1Response<Payment> | null>(null);
  const [loadingServerPayments, setLoadingServerPayments] = useState(false);

  const uniqueUpgradePackages = React.useMemo(() => {
    const seen = new Set<string>();
    return visiblePackages.filter((pkg) => {
      const k = (pkg.name || '').trim();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [visiblePackages]);

  // Hold feature state
  const [isHoldDialogOpen, setIsHoldDialogOpen] = useState(false);
  const [holdPaymentId, setHoldPaymentId] = useState<string | null>(null);
  const [holdReason, setHoldReason] = useState('');
  const [filterShowOnlyHeld, setFilterShowOnlyHeld] = useState(false);

  // Upgrade feature state
  const [isUpgradeDialogOpen, setIsUpgradeDialogOpen] = useState(false);
  const [upgradePaymentId, setUpgradePaymentId] = useState<string | null>(null);
  const [upgradePackageType, setUpgradePackageType] = useState('');
  const [upgradeMethod, setUpgradeMethod] = useState<Payment['method']>('Cash');
  const [upgradeInstapayRef, setUpgradeInstapayRef] = useState('');
  const [upgradeTenders, setUpgradeTenders] = useState<PaymentTenderLeg[]>([{ method: 'Cash', amount: 0 }]);
  const [upgradeInstallmentCount, setUpgradeInstallmentCount] = useState(2);
  const [upgradeFirstDueDate, setUpgradeFirstDueDate] = useState(() => format(addDays(new Date(), 30), 'yyyy-MM-dd'));
  const [upgradeNotes, setUpgradeNotes] = useState('');
  const [upgradeStartDate, setUpgradeStartDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [upgradeCreditMode, setUpgradeCreditMode] = useState<UpgradeCreditMode>('full_paid');
  const [upgradeCustomCredit, setUpgradeCustomCredit] = useState('');
  const [upgradePricing, setUpgradePricing] = useState<PricingControlsState>(DEFAULT_PRICING_STATE);

  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 50;

  // Stable operation ids for payment flows (reset when each dialog opens)
  const { operationId: newPaymentOperationId, resetOperationId: resetNewPaymentOperationId } = useOperationId();
  const { operationId: upgradeOperationId, resetOperationId: resetUpgradeOperationId } = useOperationId();

  useEffect(() => { if (isNewPaymentOpen) resetNewPaymentOperationId(); }, [isNewPaymentOpen, resetNewPaymentOperationId]);
  useEffect(() => { if (isUpgradeDialogOpen) resetUpgradeOperationId(); }, [isUpgradeDialogOpen, resetUpgradeOperationId]);

  // Warn before navigating away when the new-payment form has unsaved data
  const isFormDirty = isNewPaymentOpen && (clientSearch.trim() !== '' || amount.trim() !== '' || amountPaid.trim() !== '');

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isFormDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isFormDirty]);

  const canDeletePayment = canDeletePayments;
  const canReconcilePayments = can('payments.reconcile') || can('payments.edit');

  const adminUsers = React.useMemo(
    () =>
      users.filter(u => {
        if (u.status === 'nonworking') return false;
        const role = (u.role || '').trim().toLowerCase();
        // Admins only: admin, super_admin, crm_admin, plus manager (e.g. Atef Strike)
        return ['admin', 'super_admin', 'crm_admin', 'manager'].includes(role);
      }),
    [users]
  );

  const salesRepUsers = React.useMemo(
    () =>
      users
        .filter(u => {
          if (u.status === 'nonworking') return false;
          const role = (u.role || '').trim().toLowerCase();
          if (isInzan) {
            return isAssignableSalesUser(u);
          }
          // Sales reps only: rep, sales_rep, sales, plus manager (Atef Strike)
          return ['rep', 'sales_rep', 'sales', 'manager'].includes(role);
        })
        .sort((a, b) => (a.status === 'working' ? -1 : 1) - (b.status === 'working' ? -1 : 1)),
    [users, isInzan]
  );

  const uniqueSalesNames = React.useMemo(() => {
    const nameMap = new Map<string, string>();

    const addName = (rawName: string) => {
      if (!rawName) return;
      const trimmed = rawName.trim();
      if (!trimmed) return;
      // Preserve full name for Sama Mahmoud so she is distinct from Admin Sama Hany,
      // while normalizing other aliases ("El Goo" → "Youssef Emad", "mostafa Mahmoud" → "Mustafa Mahmoud").
      const cleanName =
        trimmed.toLowerCase() === 'sama mahmoud' ? 'Sama Mahmoud' : toCanonical(trimmed);
      const dedupeKey = toCanonical(trimmed).toLowerCase();
      if (!nameMap.has(dedupeKey)) {
        nameMap.set(dedupeKey, cleanName);
      } else {
        const existing = nameMap.get(dedupeKey)!;
        if (
          cleanName.length > 0 &&
          existing.length > 0 &&
          cleanName !== existing &&
          cleanName.charAt(0) === cleanName.charAt(0).toUpperCase() &&
          existing.charAt(0) !== existing.charAt(0).toUpperCase()
        ) {
          nameMap.set(dedupeKey, cleanName);
        }
      }
    };

    salesRepUsers.forEach(u => addName(u.name || u.email || u.id));
    return Array.from(nameMap.values()).sort((a, b) => a.localeCompare(b));
  }, [salesRepUsers]);

  useEffect(() => {
    if (adminUsers.length > 0 && (!recordedById || !adminUsers.some(u => u.id === recordedById))) {
      const currentAdmin = adminUsers.find(u => u.id === currentUser?.id);
      setRecordedById(currentAdmin?.id || adminUsers[0]?.id || '');
    }
  }, [adminUsers, currentUser?.id, recordedById]);

  useEffect(() => {
    if (clientId) {
      const client = findClientById(clientId);
      const resolvedRep = resolveClientSalesRep(client, users, currentUser);
      if (resolvedRep.repId !== 'unassigned') {
        const canonicalResolved = toCanonical(resolvedRep.repName).toLowerCase();
        const matchedRepName = uniqueSalesNames.find(
          n =>
            toCanonical(n).toLowerCase() === canonicalResolved ||
            n.toLowerCase() === resolvedRep.repName.trim().toLowerCase()
        );
        setSalesName(matchedRepName || resolvedRep.repName || '');
      } else {
        setSalesName('');
      }
    }
  }, [clientId, clients, users, currentUser, uniqueSalesNames]);

  const handleDeletePayment = async (id: string) => {
    const payment = payments.find(p => p.id === id);
    if (payment?.isOnHold) {
      setAlertTitle('Cannot Delete');
      setAlertDescription('This payment is on hold and cannot be deleted. Release the hold first.');
      setAlertOpen(true);
      return;
    }
    const confirmMessage = payment?.packageType && payment?.clientId && !['WALK-IN-GUEST', 'GUEST', 'GUEST-LEAD'].includes(payment.clientId)
      ? `Are you sure you want to delete this payment record? Its linked package ("${payment.packageType}") will also be removed from ${payment.clientName || payment.client_name || 'the member'}'s profile. This action cannot be undone.`
      : 'Are you sure you want to delete this payment record? This action cannot be undone.';
    if (window.confirm(confirmMessage)) {
      try {
        await deletePayment(id);
      } catch (error) {
        setAlertTitle('Delete Failed');
        setAlertDescription(
          error instanceof Error
            ? error.message
            : 'Permission denied. You may not have the required role, or your session needs to be refreshed. Try logging out and back in.'
        );
        setAlertOpen(true);
      }
    }
  };

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (clientDropdownRef.current && !clientDropdownRef.current.contains(e.target as Node)) {
        setClientDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const canApplyDiscount = can('payments.apply_discount') || isCurrentUserAdmin || currentUser?.role === 'manager';
  const canProcessRefund =
    can('payments.refund') &&
    (isFinanceOrAccountantUser(currentUser) || currentUser?.role === 'super_admin');
  const pricingBreakdown = calculatePricing({
    grossAmount: amount ? Number(amount) : 0,
    discountType: discountType || 'none',
    discountValue: discountValue ? Number(discountValue) : undefined,
    amountPaid: amountPaid ? Number(amountPaid) : undefined,
    discountReasonText: discountReasonText,
  });

  const handleDiscountChipClick = (chip: string) => {
    const current = (discountReasonText || '').trim();
    let nextText = '';
    if (!current) {
      nextText = chip;
    } else {
      const existingChip = QUICK_DISCOUNT_REASONS.find(
        (c) => current === c || current.startsWith(`${c} - `) || current.startsWith(`${c}: `)
      );
      if (existingChip) {
        if (existingChip === chip) return;
        if (current === existingChip) {
          nextText = chip;
        } else if (current.startsWith(`${existingChip} - `)) {
          nextText = `${chip} - ${current.slice(existingChip.length + 3)}`;
        } else if (current.startsWith(`${existingChip}: `)) {
          nextText = `${chip}: ${current.slice(existingChip.length + 2)}`;
        } else {
          nextText = `${chip} - ${current}`;
        }
      } else {
        nextText = `${chip} - ${current}`;
      }
    }
    setDiscountReasonText(nextText);
  };

  useEffect(() => {
    if (pricingBreakdown.netAmount >= 0 && (pricingBreakdown.valid || pricingBreakdown.discountAmount > 0)) {
      setDiscountedAmount(pricingBreakdown.netAmount.toFixed(2));
    } else if (pricingBreakdown.valid) {
      setDiscountedAmount(pricingBreakdown.netAmount.toFixed(2));
    } else {
      setDiscountedAmount('');
    }
  }, [pricingBreakdown.netAmount, pricingBreakdown.valid, pricingBreakdown.discountAmount]);

  const handleCreateNewClient = async () => {
    if (!newClientName.trim() || !newClientPhone.trim()) return;
    await addClient({
      id: Math.random().toString(36).substr(2, 9),
      name: newClientName.trim(),
      phone: newClientPhone.trim(),
      status: 'Active',
      branch: newClientBranch || undefined,
      stage: 'Converted',
      comments: [],
      interactions: [],
      assignedTo: currentUser?.role === 'rep' ? currentUser.id : undefined,
      startDate: new Date().toISOString(),
      linkedAccount: newClientLinked || undefined,
      gender: newClientGender,
      memberCategory: newClientCategory,
      nationalId: newClientNationalId.trim() || undefined,
    } as any);
    setPendingNewPhone(newClientPhone.trim());
    setIsCreatingNew(false);
    setClientDropdownOpen(false);
    setNewClientName('');
    setNewClientPhone('');
    setNewClientBranch('');
    setNewClientLinked(false);
    setNewClientGender('Male');
    setNewClientCategory('Adults');
    setNewClientNationalId('');
  };

  const handlePackageChange = (val: string | null) => {
    if (!val) return;
    setPackageType(val);
    const pkg = packages.find(p => p.name === val);
    if (pkg) {
      setAmount(pkg.price.toString());
      setPaymentCategory(resolvePaymentCategory(pkg.name, pkg.category));
      setOverridePaymentCategory(false);
      if (startDate) {
        const end = safeAddDays(startDate, pkg.expiryDays);
        setEndDate(safeFormatDate(end, 'yyyy-MM-dd', ''));
      }
    }
  };

  const handleAddPayment = async () => {
    if (isSubmittingPaymentRef.current) return;
    isSubmittingPaymentRef.current = true;
    setSubmittingPaymentLabel('Recording transaction & updating membership…');
    setIsSubmittingPayment(true);
    try {
      const finalPackageType = packageType === 'Custom' ? customPackage : packageType;
    const isGuest = clientId === 'WALK-IN-GUEST' || isWalkInGuest;
    const resolvedGuestName = (guestClientName || clientSearch).trim();
    const selectedClient = !isGuest ? findClientById(clientId) || null : null;

    // National ID is optional; do not block payments when missing.
    if (isInzan && !isGuest && !isValidEgyptianMobile(selectedClient?.phone)) {
      setAlertTitle('Valid Mobile Number Required');
      setAlertDescription('Inzan policy requires a valid Egyptian mobile number (+201XXXXXXXXX) on the member profile before payment.');
      setAlertOpen(true);
      return;
    }

    // Inzan Corporate Discount Document Gate
    if (isInzan && discountReason === 'Corporate' && !corporateProofUrl) {
      setAlertTitle('Corporate Proof Document Required');
      setAlertDescription('Corporate discounts require an attached copy of the member’s work badge or corporate ID. Please attach the verification proof before proceeding.');
      setAlertOpen(true);
      return;
    }

    if (!isGuest && !clientId && !resolvedGuestName) {
      setAlertTitle('Missing Information');
      setAlertDescription('Please select a client or enter a walk-in guest name.');
      setAlertOpen(true);
      return;
    }

    if (isGuest && !resolvedGuestName) {
      setAlertTitle('Missing Information');
      setAlertDescription('Please enter the client or guest name for this payment.');
      setAlertOpen(true);
      return;
    }

    if (!amount || !finalPackageType) {
      setAlertTitle('Missing Information');
      setAlertDescription('Please enter an amount and select a package type.');
      setAlertOpen(true);
      return;
    }

    if (!paymentDate || !startDate) {
      setAlertTitle('Missing Information');
      setAlertDescription('Please select both payment date and start date.');
      setAlertOpen(true);
      return;
    }

    // Validate dates can be parsed
    const paymentDateObj = new Date(paymentDate);
    const startDateObj = new Date(startDate);
    if (isNaN(paymentDateObj.getTime()) || isNaN(startDateObj.getTime())) {
      setAlertTitle('Invalid Date');
      setAlertDescription('Please enter valid dates for payment and start dates.');
      setAlertOpen(true);
      return;
    }

    if (endDate) {
      const endDateObj = new Date(endDate);
      if (isNaN(endDateObj.getTime())) {
        setAlertTitle('Invalid Date');
        setAlertDescription('Please enter a valid end date.');
        setAlertOpen(true);
        return;
      }
    }

    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setAlertTitle('Invalid Amount');
      setAlertDescription('The payment amount must be greater than zero. Free payments are not permitted.');
      setAlertOpen(true);
      return;
    }

    const effectiveLegs: PaymentTenderLeg[] =
      paymentTenders.length >= 2
        ? paymentTenders.filter((l) => Number(l.amount) > 0)
        : useSplitTender
          ? [
              {
                method,
                amount: Math.min(pricingBreakdown.amountPaid, Math.max(0, parseFloat(primaryTenderAmount) || 0)),
                instapayRef: method === 'Instapay' ? instapayRef : undefined,
              },
              {
                method: secondaryMethod,
                amount: calculateSplitTenderRemaining(
                  pricingBreakdown.amountPaid,
                  Math.min(pricingBreakdown.amountPaid, Math.max(0, parseFloat(primaryTenderAmount) || 0))
                ).remainingDebt,
                instapayRef: secondaryMethod === 'Instapay' ? instapayRef : undefined,
              },
            ].filter((l) => l.amount > 0)
          : [
              {
                method: (paymentTenders[0]?.method || method) as Payment['method'],
                amount: pricingBreakdown.amountPaid,
                instapayRef:
                  (paymentTenders[0]?.method || method) === 'Instapay'
                    ? (paymentTenders[0]?.instapayRef || instapayRef)
                    : undefined,
              },
            ];

    if (paymentTenders.length >= 2) {
      const splitSum = effectiveLegs.reduce((s, l) => s + Number(l.amount || 0), 0);
      if (Math.abs(splitSum - pricingBreakdown.amountPaid) > 0.5) {
        setAlertTitle('Split Total Mismatch');
        setAlertDescription(
          `Split payment methods total (${splitSum.toLocaleString()} LE) must equal Paid Today (${pricingBreakdown.amountPaid.toLocaleString()} LE). Click "Fill" or "Split Evenly".`
        );
        setAlertOpen(true);
        return;
      }
    }

    const tenderPayload = buildPaymentTenderPayload(
      effectiveLegs,
      method,
      pricingBreakdown.amountPaid,
      instapayRef
    );

    if (tenderPayload.instapayRef && !/^\d{10,16}$/.test(tenderPayload.instapayRef)) {
      setAlertTitle('Invalid Reference');
      setAlertDescription('Please enter a valid 10-16 digit Instapay reference number.');
      setAlertOpen(true);
      return;
    }

    const finalCategory: PaymentCategory = packageType === 'Custom' ? resolvePaymentCategory(customPackage) : paymentCategory;
    const isPT = finalCategory === 'PT';
    const resolvedCoachName = coachName === '__custom__' ? customCoachName.trim() : coachName;
    const matchedPkgForSgf = packages.find((p) => p.name === finalPackageType);
    const isSgfPkgPayment =
      isInzan && isSgfAcademyPackageName(finalPackageType, matchedPkgForSgf?.category || finalCategory);
    if ((isPT || isSgfPkgPayment) && !resolvedCoachName) {
      setAlertTitle('Missing Information');
      setAlertDescription(
        isSgfPkgPayment
          ? 'Instructor is required for every SGF payment.'
          : 'Please select or enter a coach for this PT package.'
      );
      setAlertOpen(true);
      return;
    }

    const liveDupMatches = checkDuplicatePayment(
      {
        clientId: isGuest ? undefined : clientId,
        memberId: selectedClient?.memberId,
        clientName: selectedClient?.name || resolvedGuestName,
        amount: pricingBreakdown.amountPaid || parseFloat(amount) || 0,
        date: paymentDate,
        packageType: finalPackageType,
        instapayRef: tenderPayload.instapayRef,
        receiptSerial: receiptNumber.trim() || undefined,
      },
      payments
    );
    if (
      !isDuplicateGateSatisfied({
        matches: liveDupMatches,
        overrideMode: 'payment_reason',
        overrideReason: paymentDupOverrideReason,
      })
    ) {
      setAlertTitle('Duplicate Payment Detected');
      setAlertDescription(
        'A matching payment already exists. Review the warning above and select an override reason (installment, correction, or second package) before saving.'
      );
      setAlertOpen(true);
      return;
    }

    if (!pricingBreakdown.valid) {
      setAlertTitle('Invalid Pricing');
      setAlertDescription(pricingBreakdown.error || 'Please check the discount and amount values.');
      setAlertOpen(true);
      return;
    }

    if (discountType && !canApplyDiscount) {
      setAlertTitle('Not Authorised');
      setAlertDescription('You do not have permission to apply a discount.');
      setAlertOpen(true);
      return;
    }

    const partialOrDiscountCheck = validatePartialOrDiscountChoice(
      {
        ...DEFAULT_PRICING_STATE,
        discountType: (discountType || 'none') as any,
        discountValue,
        amountPaid,
        allowPartialPayment,
      },
      pricingBreakdown
    );
    if (!partialOrDiscountCheck.valid) {
      setAlertTitle('Underpayment / Discount Required');
      setAlertDescription(
        partialOrDiscountCheck.error ||
          'Please either click "Apply as Discount" or confirm "Partial Payment (Unpaid Debt)" before saving.'
      );
      setAlertOpen(true);
      return;
    }

    const finalAmount = pricingBreakdown.netAmount;

    const salesRepUser = salesRepUsers.find(u => {
      const name = u.name || u.email || u.id;
      return toCanonical(name).toLowerCase() === toCanonical(salesName).toLowerCase();
    });
    const salesRepId = salesRepUser ? salesRepUser.id : undefined;

    try {
      const selectedClient = !isGuest ? findClientById(clientId) || null : null;
      const pkg = packages.find(p => p.name === packageType);

      if (isInzan && !isGuest && selectedClient && pkg) {
        const eligibility = validateMembershipEligibility(selectedClient, pkg);
        if (!eligibility.allowed) {
          setAlertTitle('Primary Membership Required');
          setAlertDescription(eligibility.reason || 'An active primary gym membership is required for this package.');
          setAlertOpen(true);
          return;
        }
      }

      // Sales rep locking rule (Inzan only):
      // "When a sales rep is assigned to a member they will always be locked to them even when renewing.
      // The only person that can change a member that is assigned to a sales rep is the sales manager only."
      const resolvedClientRep = resolveClientSalesRep(selectedClient, users, currentUser);
      const clientRepId = resolvedClientRep.hasAssignedRep ? resolvedClientRep.repId : undefined;
      const validClientRepUser = clientRepId ? salesRepUsers.find(u => u.id === clientRepId) : undefined;
      const isClientRepLocked = isInzan && resolvedClientRep.hasAssignedRep;
      const canReassignRep = isInzan ? canReassignMemberSalesRep(currentUser) : true;

      const effectiveSalesRepId = (isClientRepLocked && !canReassignRep) ? resolvedClientRep.repId : (salesRepId || validClientRepUser?.id || '');
      const effectiveSalesName = (isClientRepLocked && !canReassignRep)
        ? resolvedClientRep.repName
        : (salesName || (resolvedClientRep.hasAssignedRep ? resolvedClientRep.repName : ''));

      const effectiveClientName = isGuest ? resolvedGuestName : (selectedClient?.name || resolvedGuestName);

      // Check for existing active packages with same type -> seamlessly process as Renewal cycle
      const existingActivePackage = (selectedClient?.packages || []).find(
        p => p.status === 'Active' && p.packageName === finalPackageType
      );
      const isRenewalPayment = !isGuest && !!existingActivePackage;

      const rawBranchCandidate = (!isVirtualBranch(paymentBranch) ? paymentBranch : '') ||
        (!isVirtualBranch(newClientBranch) ? newClientBranch : '') ||
        (!isVirtualBranch(selectedClient?.branch) ? selectedClient?.branch : '') ||
        (!isVirtualBranch(currentUser?.branch) ? currentUser?.branch : '') ||
        (branches.length > 0 ? branches[0] : 'Maxim Compound');
      const effectiveBranch = normalizeBranchName(rawBranchCandidate) || (branches.length > 0 ? branches[0] : 'Maxim Compound');

      const effectiveLegs: PaymentTenderLeg[] =
        paymentTenders.length >= 2
          ? paymentTenders.filter((l) => Number(l.amount) > 0)
          : useSplitTender
            ? [
                {
                  method,
                  amount: Math.min(pricingBreakdown.amountPaid, Math.max(0, parseFloat(primaryTenderAmount) || 0)),
                  instapayRef: method === 'Instapay' ? instapayRef : undefined,
                },
                {
                  method: secondaryMethod,
                  amount: calculateSplitTenderRemaining(
                    pricingBreakdown.amountPaid,
                    Math.min(pricingBreakdown.amountPaid, Math.max(0, parseFloat(primaryTenderAmount) || 0))
                  ).remainingDebt,
                  instapayRef: secondaryMethod === 'Instapay' ? instapayRef : undefined,
                },
              ].filter((l) => l.amount > 0)
            : [
                {
                  method: (paymentTenders[0]?.method || method) as Payment['method'],
                  amount: pricingBreakdown.amountPaid,
                  instapayRef:
                    (paymentTenders[0]?.method || method) === 'Instapay'
                      ? (paymentTenders[0]?.instapayRef || instapayRef)
                      : undefined,
                },
              ];

      const tenderPayload = buildPaymentTenderPayload(
        effectiveLegs,
        method,
        pricingBreakdown.amountPaid,
        instapayRef
      );

      const generatedInstallments =
        pricingBreakdown.remainingBalance > 0
          ? splitInstallmentsEvenly(
              pricingBreakdown.remainingBalance,
              installmentCount,
              firstInstallmentDueDate || format(addDays(new Date(), 30), 'yyyy-MM-dd'),
              30
            ).map((inst) => ({
              id: `inst_${inst.index}_${Date.now()}`,
              amount: inst.amount,
              dueDate: inst.dueDate,
              status: 'pending' as const,
            }))
          : undefined;

      const matchedPaymentCoach = (isSgfPkgPayment ? sgfInstructors : availableCoaches).find(
        (c) => c.name.toLowerCase() === (resolvedCoachName || '').toLowerCase() || c.id === resolvedCoachName
      );

      await processPaymentTransaction({
        clientId: isGuest ? 'WALK-IN-GUEST' : clientId,
        clientName: effectiveClientName,
        clientBranch: effectiveBranch,
        branch: effectiveBranch,
        branchId: toCanonicalBranchId(effectiveBranch) || undefined,
        clientStatus: isGuest ? 'Active' : selectedClient?.status,
        clientPackages: selectedClient?.packages,
        isGuest,
        amount: finalAmount,
        originalAmount: parseFloat(amount),
        amount_paid: pricingBreakdown.amountPaid,
        method: tenderPayload.method,
        instapayRef: tenderPayload.instapayRef,
        packageType: finalPackageType,
        packageCategory: finalCategory,
        coachId: (isPT || isSgfPkgPayment) ? matchedPaymentCoach?.id : undefined,
        coachName: (isPT || isSgfPkgPayment) ? resolvedCoachName : undefined,
        ...(isSgfPkgPayment && resolvedCoachName ? { instructorName: resolvedCoachName, academyScope: 'sgf' } : {}),
        ...(liveDupMatches.length > 0 && paymentDupOverrideReason
          ? {
              duplicateOverrideReason: paymentDupOverrideReason,
              duplicateOverrideNote: paymentDupOverrideNote.trim() || undefined,
            }
          : {}),
        notes: `${notes || ''}${tenderPayload.splitNoteSuffix}`.trim(),
        receiptSerial: receiptNumber.trim() || undefined,
        sales_rep_id: effectiveSalesRepId || '',
        salesName: effectiveSalesName || '',
        recordedBy: recordedById || currentUser?.id || '',
        recordedByName: userByIdMap.get(recordedById || currentUser?.id || '')?.name || '',
        paymentDate: safeIsoDate(paymentDate, true),
        startDate: safeIsoDate(startDate, true),
        endDate: endDate ? safeIsoDate(endDate) : undefined,
        discountType: discountType ? (discountType as 'percentage' | 'amount') : undefined,
        discountValue: discountValue ? parseFloat(discountValue) : undefined,
        discountedAmount: finalAmount,
        isMemberOnHold,
        systemPackage: pkg,
        isRenewal: isRenewalPayment,
        previousPackageName: isRenewalPayment ? finalPackageType : undefined,
        corporateProofUrl: discountReason === 'Corporate' ? corporateProofUrl : undefined,
        discountReason: discountReason !== 'Standard' ? discountReason : undefined,
        discountReasonText: discountType && pricingBreakdown.discountAmount > 0 ? discountReasonText.trim() : undefined,
        installments: generatedInstallments,
        secondaryMethod: tenderPayload.secondaryMethod,
        primaryTenderAmount: tenderPayload.primaryTenderAmount,
        secondaryTenderAmount: tenderPayload.secondaryTenderAmount,
        paymentTenders: tenderPayload.paymentTenders,
        operationId: newPaymentOperationId
      });
      if (liveDupMatches.length > 0) {
        await logDuplicateOverrideAudit({
          entityType: 'payment',
          entityId: newPaymentOperationId,
          staffId: currentUser?.id,
          staffName: currentUser?.name || currentUser?.email,
          reason: paymentDupOverrideReason,
          note: paymentDupOverrideNote.trim() || undefined,
          matches: liveDupMatches,
        });
      }
      setPaymentDupOverrideReason('');
      setPaymentDupOverrideNote('');
      if (isInzan && !isGuest && clientId && discountReason === 'Corporate' && corporateProofUrl) {
        await updateClient(clientId, { corporateProofUrl } as Partial<Client>);
      }
      if (isInzan && currentUser && !isGeneralManagerOrCEO(currentUser)) {
        const grossPrice = parseFloat(amount) || 0;
        const discountPct = grossPrice > 0 ? Math.round((pricingBreakdown.discountAmount / grossPrice) * 100) : 0;
        if (finalAmount <= 0 && grossPrice > 0) {
          createApprovalRequest(
            'complimentary_membership',
            {
              subject: `${effectiveClientName} — ${finalPackageType} [Complimentary 0 LE]`,
              paymentId: newPaymentOperationId,
              clientId: clientId || 'WALK-IN-GUEST',
              packageType: finalPackageType,
              amount: 0,
              originalAmount: grossPrice,
            },
            discountReasonText.trim() || `Complimentary ${finalPackageType} recorded by ${currentUser.name || 'Staff'}`,
            currentUser.id,
            currentUser.name || 'Staff',
            currentUser.role,
            clientId || newPaymentOperationId,
            'client',
            'General Manager'
          ).catch(() => {});
        } else if (pricingBreakdown.discountAmount > 0 && (discountPct >= 15 || discountReason === 'Promotional')) {
          createApprovalRequest(
            'discount',
            {
              subject: `${effectiveClientName} — ${finalPackageType} [${discountPct}% Discount]`,
              paymentId: newPaymentOperationId,
              originalAmount: grossPrice,
              discountPercentage: discountPct,
              newAmount: finalAmount,
              amount: finalAmount,
            },
            discountReasonText.trim() || `${discountReason} discount (${discountPct}%) applied at POS`,
            currentUser.id,
            currentUser.name || 'Staff',
            currentUser.role,
            newPaymentOperationId,
            'payment',
            'Sales Manager'
          ).catch(() => {});
        }
      }
      if (!isGuest && selectedClient) {
        notifyPaymentWithWhatsAppReceipt({
          title: `Payment recorded for ${effectiveClientName}`,
          description: `${finalPackageType} • ${pricingBreakdown.amountPaid.toLocaleString()} LE (${method})`,
          clubName: branding?.companyName || (isInzan ? 'Inzan Athletics' : 'Strike Boxing Club'),
          client: selectedClient,
          payment: {
            id: newPaymentOperationId,
            clientId,
            client_name: effectiveClientName,
            amount: finalAmount,
            originalAmount: parseFloat(amount),
            amount_paid: pricingBreakdown.amountPaid,
            discountedAmount: finalAmount,
            method,
            receiptSerial: receiptNumber.trim() || undefined,
            packageType: finalPackageType,
            date: safeIsoDate(paymentDate, true),
            created_at: new Date().toISOString(),
          },
        });
      }
    } catch (error) {
      console.error('Error processing payment:', error);
      setAlertTitle('Error');
      setAlertDescription(error instanceof Error ? error.message : 'Failed to record payment. Please try again.');
      setAlertOpen(true);
      return;
    }

      setIsNewPaymentOpen(false);
      setIsCreatingNew(false);
      setIsWalkInGuest(false);
      setGuestClientName('');
      setPaymentBranch('');
      // Reset form
      setClientId('');
      setClientSearch('');
      setAmount('');
      setMethod('Cash');
      setInstapayRef('');
      setPackageType('');
      setCustomPackage('');
      setCoachName('');
      setCustomCoachName('');
      setNotes('');
      setPaymentDate(format(new Date(), 'yyyy-MM-dd'));
      setStartDate(format(new Date(), 'yyyy-MM-dd'));
      setEndDate('');
      const currentAdmin = adminUsers.find(u => u.id === currentUser?.id);
      setRecordedById(currentAdmin?.id || adminUsers[0]?.id || '');
      setSalesName('');
      setDiscountType('');
      setDiscountInputMode('none');
      setTargetFinalPrice('');
      setDiscountValue('');
      setDiscountedAmount('');
      setAmountPaid('');
      setAllowPartialPayment(false);
      setPaymentCategory('Memberships');
      setOverridePaymentCategory(false);
      setReceiptNumber('');
      setIsMemberOnHold(false);
      setDiscountReason('Standard');
      setDiscountReasonText('');
      setCorporateProofUrl('');
      setCorporateProofFileName('');
      setInlineNationalId('');
      setNewClientNationalId('');
      setUseSplitTender(false);
      setPrimaryTenderAmount('');
      setSecondaryMethod('Credit Card');
      setPaymentTenders([{ method: 'Cash', amount: 0 }]);
      setInstallmentCount(2);
    } finally {
      isSubmittingPaymentRef.current = false;
      setIsSubmittingPayment(false);
    }
  };

  const handleHoldPayment = async () => {
    if (!holdPaymentId || !holdReason.trim()) {
      setAlertTitle('Missing Information');
      setAlertDescription('Please provide a reason for holding the payment.');
      setAlertOpen(true);
      return;
    }

    try {
      const payment = payments.find(p => p.id === holdPaymentId);
      if (!payment) return;

      await holdPayment(
        holdPaymentId,
        payment.clientId,
        payment.client_name,
        holdReason,
        currentUser?.id || '',
        currentUser?.name || ''
      );

      setIsHoldDialogOpen(false);
      setHoldPaymentId(null);
      setHoldReason('');

      setAlertTitle('Success');
      setAlertDescription(`Payment for ${payment.client_name} has been placed on hold. Member status updated to Hold.`);
      setAlertOpen(true);
    } catch (error) {
      console.error('Error holding payment:', error);
      setAlertTitle('Error');
      setAlertDescription('Failed to place payment on hold.');
      setAlertOpen(true);
    }
  };

  const handleReleasePayment = async (paymentId: string) => {
    try {
      const payment = payments.find(p => p.id === paymentId);
      if (!payment) return;

      await releasePayment(
        paymentId,
        payment.clientId,
        payment.client_name,
        currentUser?.id || '',
        currentUser?.name || ''
      );

      setAlertTitle('Success');
      setAlertDescription(`Payment for ${payment.client_name} has been released from hold. Member status updated to Active.`);
      setAlertOpen(true);
    } catch (error) {
      console.error('Error releasing payment:', error);
      setAlertTitle('Error');
      setAlertDescription('Failed to release payment from hold.');
      setAlertOpen(true);
    }
  };

  const handleUpgradePackage = async () => {
    if (isSubmittingPaymentRef.current) return;
    if (!upgradePaymentId || !upgradePackageType) {
      setAlertTitle('Missing Information');
      setAlertDescription('Please select a package and date.');
      setAlertOpen(true);
      return;
    }
    const badUpgradeIpn = upgradeTenders.find((l) => l.method === 'Instapay' && l.instapayRef && !/^\d{12}$/.test(l.instapayRef));
    if (badUpgradeIpn || (upgradeMethod === 'Instapay' && upgradeInstapayRef && !/^\d{12}$/.test(upgradeInstapayRef))) {
      setAlertTitle('Invalid Reference');
      setAlertDescription('Please enter a valid 12-digit Instapay reference number.');
      setAlertOpen(true);
      return;
    }

    const discCheck = validateDiscountJustification(upgradePricing);
    if (!discCheck.valid) {
      setAlertTitle('Invalid Discount');
      setAlertDescription(discCheck.error || 'Please provide a valid discount reason.');
      setAlertOpen(true);
      return;
    }

    const payment = payments.find(p => p.id === upgradePaymentId);
    const client = clients.find(c => c.id === payment?.clientId);
    const pkg = packages.find(p => p.name === upgradePackageType);
    if (!payment || !client || !pkg) return;

    const upgradeClientPayments = payments.filter(
      (p) => p.clientId === client.id && !p.deleted_at && (!p.status || p.status === 'paid')
    );
    const upgradeSummary = resolveUpgradePreviousPaymentSummary({
      clientPackages: client.packages,
      clientPackageType: client.packageType || payment.packageType,
      clientPayments: upgradeClientPayments,
      systemPackages: packages,
      upgradeDateStr: upgradeStartDate,
    });
    const upgradeCredit = resolveSelectedUpgradeCredit(
      upgradeSummary,
      upgradeCreditMode,
      upgradeCustomCredit
    );
    const grossAmount = Number(pkg.price) || 0;
    const upgradePricingResult = calculatePricing({
      grossAmount,
      upgradeCredit,
      discountType: upgradePricing.discountType,
      discountValue: upgradePricing.discountValue ? Number(upgradePricing.discountValue) : undefined,
      amountPaid: upgradePricing.amountPaid ? Number(upgradePricing.amountPaid) : undefined,
      discountReasonText: upgradePricing.discountReasonText || upgradePricing.discountExplanation,
    });
    if (!upgradePricingResult.valid) {
      setAlertTitle('Invalid Pricing');
      setAlertDescription(upgradePricingResult.error || 'Invalid pricing breakdown.');
      setAlertOpen(true);
      return;
    }
    if (upgradeTenders.length >= 2) {
      const splitSum = upgradeTenders.filter((l) => Number(l.amount) > 0).reduce((s, l) => s + Number(l.amount || 0), 0);
      if (Math.abs(splitSum - upgradePricingResult.amountPaid) > 0.5) {
        setAlertTitle('Split Payment Mismatch');
        setAlertDescription(`Split payment methods total (${splitSum.toLocaleString()} LE) must equal Paid Amount (${upgradePricingResult.amountPaid.toLocaleString()} LE).`);
        setAlertOpen(true);
        return;
      }
    }
    const upgradePartialCheck = validatePartialOrDiscountChoice(upgradePricing, upgradePricingResult);
    if (!upgradePartialCheck.valid) {
      setAlertTitle('Underpayment / Discount Required');
      setAlertDescription(
        upgradePartialCheck.error ||
          'Please either click "Apply as Discount" or confirm "Partial Payment (Unpaid Debt)" before saving.'
      );
      setAlertOpen(true);
      return;
    }

    isSubmittingPaymentRef.current = true;
    setSubmittingPaymentLabel('Processing package upgrade…');
    setIsSubmittingPayment(true);
    try {
      const clientBranchNorm = normalizeBranchName(client.branch);
      const prevPkgName = upgradeSummary.currentPackageName || upgradeSummary.currentPkg?.packageName || payment.packageType;

      const effectiveUpgradeLegs: PaymentTenderLeg[] =
        upgradeTenders.length >= 2
          ? upgradeTenders.filter((l) => Number(l.amount) > 0)
          : [
              {
                method: (upgradeTenders[0]?.method || upgradeMethod || 'Cash') as Payment['method'],
                amount: upgradePricingResult.amountPaid,
                instapayRef: upgradeTenders[0]?.instapayRef || upgradeInstapayRef || undefined,
              },
            ];
      const upgradeTenderPayload = buildPaymentTenderPayload(
        effectiveUpgradeLegs,
        (effectiveUpgradeLegs[0]?.method || upgradeMethod || 'Cash') as Payment['method'],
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
        clientBranch: clientBranchNorm,
        branch: clientBranchNorm,
        branchId: toCanonicalBranchId(clientBranchNorm) || undefined,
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
        packageCategory: resolvePaymentCategory(pkg.name, pkg.category),
        sales_rep_id: payment.sales_rep_id,
        salesName: payment.salesName || '',
        recordedBy: currentUser?.id || '',
        recordedByName: currentUser?.name || '',
        paymentDate: safeIsoDate(upgradeStartDate, true),
        startDate: safeIsoDate(upgradeStartDate, true),
        systemPackage: pkg,
        previousPackageName: prevPkgName,
        isUpgradePayment: true,
        upgradeCredit,
        discountType: upgradePricing.discountType === 'none' ? undefined : upgradePricing.discountType,
        discountValue: upgradePricing.discountType === 'none' ? undefined : Number(upgradePricing.discountValue),
        discountedAmount: upgradePricingResult.netAmount,
        discountReason: upgradePricing.discountReason !== 'Standard' ? upgradePricing.discountReason : undefined,
        discountReasonText: upgradePricing.discountType !== 'none' ? (upgradePricing.discountReasonText || upgradePricing.discountExplanation) : undefined,
        discountExplanation: upgradePricing.discountType !== 'none' ? (upgradePricing.discountExplanation || upgradePricing.discountReasonText) : undefined,
        operationId: upgradeOperationId
      });

      if (isInzan) {
        await addDoc(collection(db, 'upgrades'), {
          clientId: client.id,
          clientName: client.name,
          memberId: client.memberId || '',
          fromPackage: prevPkgName || 'Previous Package',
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
          branch: clientBranchNorm || client.branch || '',
          salesName: payment.salesName || currentUser?.name || 'Staff',
          createdBy: currentUser?.name || 'Staff',
          date: new Date().toISOString(),
        });
      }

      setIsUpgradeDialogOpen(false);
      setUpgradePaymentId(null);
      setUpgradePackageType('');
      setUpgradeMethod('Cash');
      setUpgradeInstapayRef('');
      setUpgradeTenders([{ method: 'Cash', amount: 0 }]);
      setUpgradeInstallmentCount(2);
      setUpgradeNotes('');
      setUpgradeStartDate(format(new Date(), 'yyyy-MM-dd'));
      setUpgradeCreditMode('full_paid');
      setUpgradeCustomCredit('');
      setUpgradePricing(DEFAULT_PRICING_STATE);

      setAlertTitle('Success');
      setAlertDescription(`${client.name} has been upgraded to ${pkg.name}. Upgrade difference collected: ${upgradePricingResult.amountPaid.toLocaleString()} LE (Credit applied: ${upgradeCredit.toLocaleString()} LE).`);
      setAlertOpen(true);

      notifyPaymentWithWhatsAppReceipt({
        title: `Upgraded ${client.name} to ${pkg.name}`,
        description: `Collected ${upgradePricingResult.amountPaid.toLocaleString()} LE (Credit: ${upgradeCredit.toLocaleString()} LE)`,
        clubName: branding?.companyName || (isInzan ? 'Inzan Athletics' : 'Strike Boxing Club'),
        client,
        payment: {
          id: upgradeOperationId,
          clientId: client.id,
          client_name: client.name,
          amount: upgradePricingResult.netAmount,
          originalAmount: grossAmount,
          amount_paid: upgradePricingResult.amountPaid,
          discountedAmount: upgradePricingResult.netAmount,
          method: upgradeMethod,
          packageType: pkg.name,
          date: safeIsoDate(upgradeStartDate, true),
          created_at: new Date().toISOString(),
        },
      });
    } catch (error) {
      console.error('Error upgrading package:', error);
      setAlertTitle('Error');
      setAlertDescription(error instanceof Error ? error.message : 'Failed to upgrade package. Please try again.');
      setAlertOpen(true);
    } finally {
      isSubmittingPaymentRef.current = false;
      setIsSubmittingPayment(false);
    }
  };

  const handleRequestRefund = async () => {
    if (!refundPaymentId || !currentUser) return;
    if (!canProcessRefund) {
      setAlertTitle('Accounting Access Only');
      setAlertDescription('Refunds can only be processed by the Accounting / Finance team.');
      setAlertOpen(true);
      return;
    }
    
    const payment = payments.find(p => p.id === refundPaymentId);
    if (!payment) return;

    const parsedAmount = parseFloat(refundAmount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setAlertTitle('Invalid Amount');
      setAlertDescription('Please enter a valid refund amount greater than 0.');
      setAlertOpen(true);
      return;
    }

    if (parsedAmount > payment.amount) {
      setAlertTitle('Invalid Amount');
      setAlertDescription(`Refund amount cannot exceed the original payment amount of ${payment.amount} LE.`);
      setAlertOpen(true);
      return;
    }

    if (!refundReason.trim()) {
      setAlertTitle('Reason Required');
      setAlertDescription('Please provide a reason for the refund request.');
      setAlertOpen(true);
      return;
    }

    const effectiveMethod = refundMethod === 'Original Method' ? payment.method : refundMethod;
    const client = resolvePaymentClient(payment);
    const clientDisplayName = 
      client?.name || 
      payment.clientName || 
      payment.client_name || 
      payment.guestName || 
      (payment as any).guest_name || 
      'Walk-in Guest';
    
    try {
      const refundDetails: RefundDetails = {
        paymentId: payment.id,
        amount: parsedAmount,
        refundMethod: effectiveMethod,
      };
      const paidDate = toValidDate(payment.created_at || payment.date);
      const hoursSincePayment = paidDate
        ? Math.max(0, Math.round(((Date.now() - paidDate.getTime()) / 3600000) * 10) / 10)
        : 999;
      const within72HoursPolicy = hoursSincePayment <= 72;

      await createApprovalRequest(
        'refund',
        {
          ...refundDetails,
          subject: `${clientDisplayName} — ${payment.packageType || 'Membership'} Refund`,
          clientId: payment.clientId,
          clientName: clientDisplayName,
          packageType: payment.packageType,
          originalAmount: payment.amount,
          originalMethod: payment.method,
          entitlementId: payment.linkedEntitlementId,
          paymentDate: payment.date || payment.created_at,
          hoursSincePayment,
          within72HoursPolicy,
        },
        refundReason.trim(),
        currentUser.id,
        currentUser.name || 'Staff',
        currentUser.role,
        payment.id,
        'payment',
        'Department Manager'
      );
      
      setIsRefundDialogOpen(false);
      setRefundPaymentId(null);
      setRefundReason('');
      setRefundAmount('');
      
      setAlertTitle('Refund Request Submitted');
      setAlertDescription('Refund request has been submitted for manager approval.');
      setAlertOpen(true);
    } catch (err: any) {
      setAlertTitle('Error');
      setAlertDescription(err.message || 'Failed to submit refund request.');
      setAlertOpen(true);
    }
  };

  const printInvoice = (payment: Payment, client: any) => {
    const win = window.open('', '_blank');
    if (!win) {
      setAlertTitle('Popups Blocked');
      setAlertDescription('Please allow popups to print invoices.');
      setAlertOpen(true);
      return;
    }

    const isArabic = language === 'ar';
    
    const labelBilledTo = isArabic ? 'المستلم' : 'Billed To';
    const labelMemberId = isArabic ? 'رقم العضوية' : 'Member ID';
    const labelBranch = isArabic ? 'الفرع' : 'Branch';
    const labelReceiptNo = isArabic ? 'رقم الإيصال' : 'Receipt No.';
    const labelDate = isArabic ? 'التاريخ' : 'Date';
    const labelPaymentMethod = isArabic ? 'طريقة الدفع' : 'Payment Method';
    const labelDescription = isArabic ? 'البيان / الباقة' : 'Description';
    const labelAmount = isArabic ? 'القيمة' : 'Amount';
    const labelTotalPaid = isArabic ? 'إجمالي المدفوع' : 'Total Paid';
    const labelThankYou = isArabic ? 'شكراً لثقتكم بنا!' : 'Thank you for your business!';
    const labelReceiptTitle = isArabic ? 'إيصال دفع' : 'Payment Receipt';
    const labelCoachName = isArabic ? 'المدرب' : 'Coach';

    const invoiceTenders = normalizePaymentTenders(payment);
    // Localize payment method
    let displayMethod =
      invoiceTenders.length >= 2
        ? invoiceTenders.map((l) => `${formatMethodShortLabel(l.method)} ${l.amount.toLocaleString()} LE`).join(' + ')
        : payment.method;
    if (isArabic && invoiceTenders.length <= 1) {
      switch (payment.method) {
        case 'Cash': displayMethod = 'نقداً' as any; break;
        case 'Credit Card': displayMethod = 'فيزا / كارت' as any; break;
        case 'Bank Transfer': displayMethod = 'تحويل بنكي' as any; break;
        case 'Instapay': displayMethod = 'إنستاباي' as any; break;
        default: displayMethod = 'أخرى' as any;
      }
    }

    const formattedDate = isArabic 
      ? (toValidDate(payment.created_at || payment.date)?.toLocaleDateString('ar-EG', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' }) || '—')
      : formatCairoDateTime(payment.created_at || payment.date);

    win.document.write(`
      <html dir="${isRtl ? 'rtl' : 'ltr'}" lang="${language}">
        <head>
          <title>${isArabic ? 'فاتورة' : 'Invoice'} - ${payment.id.substring(0, 8).toUpperCase()}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;700;900&family=Inter:wght@400;500;600;700&display=swap');
            body { 
              font-family: ${isArabic ? "'Cairo', sans-serif" : "'Inter', 'Helvetica Neue', sans-serif"}; 
              padding: 40px; 
              color: #1f2937; 
              background-color: #fff;
            }
            .header { 
              display: flex; 
              justify-content: space-between; 
              align-items: center; 
              border-bottom: 2px solid #f3f4f6; 
              padding-bottom: 20px; 
              margin-bottom: 30px; 
              flex-direction: ${isRtl ? 'row-reverse' : 'row'};
            }
            .logo { font-size: 24px; font-weight: 800; color: #000; }
            .logo img { max-height: 50px; object-fit: contain; }
            .invoice-title { font-size: 20px; font-weight: 900; color: #111827; text-transform: uppercase; letter-spacing: 1px; }
            .details { display: flex; justify-content: space-between; margin-bottom: 40px; flex-direction: ${isRtl ? 'row-reverse' : 'row'}; }
            .details-col { flex: 1; text-align: ${isRtl ? 'right' : 'left'}; }
            .details-col.align-end { text-align: ${isRtl ? 'left' : 'right'}; }
            .label { font-size: 11px; font-weight: 700; color: #9ca3af; text-transform: uppercase; margin-bottom: 4px; }
            .value { font-size: 15px; font-weight: 600; color: #374151; margin-bottom: 15px; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 30px; }
            th { text-align: ${isRtl ? 'right' : 'left'}; padding: 12px; border-bottom: 2px solid #f3f4f6; color: #4b5563; font-size: 12px; font-weight: 700; text-transform: uppercase; }
            td { padding: 14px 12px; border-bottom: 1px solid #f3f4f6; font-size: 14px; color: #4b5563; text-align: ${isRtl ? 'right' : 'left'}; }
            .total-row td { font-weight: 800; font-size: 18px; color: #111827; border-top: 2px solid #e5e7eb; border-bottom: none; }
            .text-end { text-align: ${isRtl ? 'left' : 'right'}; }
            .footer { margin-top: 60px; text-align: center; color: #9ca3af; font-size: 12px; font-weight: 500; }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="logo"><img src="${branding.logoUrl || '/strikelogo.png'}" alt="${branding.companyName}" /></div>
            <div class="invoice-title">${labelReceiptTitle}</div>
          </div>
          
          <div class="details">
            <div class="details-col">
              <div class="label">${labelBilledTo}</div>
              <div class="value">${client?.name || 'Unknown Client'}</div>
              <div class="label">${labelMemberId}</div>
              <div class="value">${client?.memberId ? '#' + client.memberId : 'N/A'}</div>
              <div class="label">${labelBranch}</div>
              <div class="value">${resolvePaymentBranch(payment, client) !== 'Unknown' ? resolvePaymentBranch(payment, client) : 'N/A'}</div>
            </div>
            <div class="details-col align-end">
              <div class="label">${labelReceiptNo}</div>
              <div class="value">${(payment.receiptSerial || payment.id.substring(0, 8).toUpperCase())}</div>
              <div class="label">${labelDate}</div>
              <div class="value">${formattedDate}</div>
              <div class="label">${labelPaymentMethod}</div>
              <div class="value">${displayMethod} ${payment.instapayRef ? '(Ref: ' + payment.instapayRef + ')' : ''}</div>
            </div>
          </div>
          
          <table>
            <thead>
              <tr>
                <th>${labelDescription}</th>
                <th class="text-end">${labelAmount}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  ${payment.packageType}
                  ${payment.coachName ? `<br><span style="font-size: 12px; color: #888;">${labelCoachName}: ${payment.coachName}</span>` : ''}
                </td>
                <td class="text-end">${(payment.originalAmount && payment.originalAmount > payment.amount ? payment.originalAmount : payment.amount).toLocaleString()} LE</td>
              </tr>
              ${((payment.discountValue && payment.discountValue > 0) || (payment.originalAmount && payment.originalAmount > payment.amount)) ? `
              <tr style="color: #d97706; font-size: 12px;">
                <td>Discount ${payment.discountReason && payment.discountReason !== 'Standard' ? '(' + payment.discountReason + ')' : ''} ${payment.discountType === 'percentage' && payment.discountValue ? '(' + payment.discountValue + '%)' : ''}</td>
                <td class="text-end">- ${((payment.originalAmount || payment.amount) - payment.amount).toLocaleString()} LE</td>
              </tr>` : ''}
              <tr class="total-row">
                <td class="text-end">${labelTotalPaid}</td>
                <td class="text-end">${getEffectivePaymentCollected(payment).toLocaleString()} LE</td>
              </tr>
              ${(payment.remainingBalance && payment.remainingBalance > 0) ? `
              <tr style="color: #dc2626; font-size: 12px;">
                <td class="text-end">Remaining Debt</td>
                <td class="text-end">${payment.remainingBalance.toLocaleString()} LE</td>
              </tr>` : ''}
            </tbody>
          </table>
          
          <div class="footer">
            ${labelThankYou}<br>
            ${branding.companyName}
          </div>
          
          <script>
            window.onload = function() {
              window.print();
              setTimeout(function() { window.close(); }, 500);
            };
          </script>
        </body>
      </html>
    `);
    win.document.close();
  };

  const printThermal80mmReceipt = (payment: Payment, client: any) => {
    const win = window.open('', '_blank', 'width=360,height=640');
    if (!win) {
      setAlertTitle('Popups Blocked');
      setAlertDescription('Please allow popups to print 80mm thermal receipts.');
      setAlertOpen(true);
      return;
    }

    const paidNow = getEffectivePaymentCollected(payment);
    const netTotal = Number(payment.amount) || 0;
    const remBalance = Math.max(0, netTotal - paidNow);
    const thermalTenders = normalizePaymentTenders(payment);
    const installmentsList: any[] = Array.isArray((payment as any).installments) ? (payment as any).installments : [];
    const cashierName = userByIdMap.get(payment.recordedBy || '')?.name || (payment as any).recordedByName || currentUser?.name || 'Reception';
    const branchLabel = resolvePaymentBranch(payment, client) !== 'Unknown' ? resolvePaymentBranch(payment, client) : 'MAIN';
    const serialNo = payment.receiptSerial || payment.id.substring(0, 8).toUpperCase();

    win.document.write(`
      <html>
        <head>
          <title>80mm Receipt - ${serialNo}</title>
          <style>
            @page { size: 80mm auto; margin: 0; }
            body {
              font-family: 'Courier New', Courier, monospace;
              width: 72mm;
              margin: 0 auto;
              padding: 4mm 2mm;
              font-size: 12px;
              color: #000;
              background: #fff;
            }
            .center { text-align: center; }
            .bold { font-weight: bold; }
            .line { border-top: 1px dashed #000; margin: 6px 0; }
            .row { display: flex; justify-content: space-between; margin: 3px 0; }
            .small { font-size: 10px; }
          </style>
        </head>
        <body>
          <div class="center bold" style="font-size: 15px;">${branding.companyName || 'MITRIXO GYM'}</div>
          <div class="center small">Branch: ${branchLabel} | 80mm POS Thermal Receipt</div>
          <div class="center small">Receipt #: ${serialNo}</div>
          <div class="center small">${formatCairoDateTime(payment.created_at || payment.date)}</div>
          <div class="line"></div>
          <div class="row"><span>Member:</span><span class="bold">${client?.name || payment.clientName || payment.client_name || 'Walk-in'}</span></div>
          <div class="row"><span>Member ID:</span><span>#${client?.memberId || (payment as any).memberId || 'N/A'}</span></div>
          <div class="row"><span>Cashier:</span><span>${cashierName}</span></div>
          ${payment.salesName ? `<div class="row"><span>Sales Rep:</span><span>${payment.salesName}</span></div>` : ''}
          <div class="line"></div>
          <div class="bold">${payment.packageType}</div>
          ${payment.coachName ? `<div class="small">Trainer: ${payment.coachName}</div>` : ''}
          ${(payment.originalAmount && payment.originalAmount > payment.amount) ? `<div class="row small"><span>Gross Catalog Price:</span><span>${payment.originalAmount.toLocaleString()} LE</span></div>` : ''}
          ${((payment.discountValue && payment.discountValue > 0) || (payment.originalAmount && payment.originalAmount > payment.amount)) ? `<div class="row small" style="color: #b45309;"><span>Discount ${payment.discountReason && payment.discountReason !== 'Standard' ? '(' + payment.discountReason + ')' : ''}:</span><span>- ${((payment.originalAmount || payment.amount) - payment.amount).toLocaleString()} LE ${payment.discountType === 'percentage' && payment.discountValue ? '(' + payment.discountValue + '%)' : ''}</span></div>` : ''}
          <div class="row"><span>Net Package Total:</span><span>${netTotal.toLocaleString()} LE</span></div>
          <div class="row bold"><span>PAID NOW:</span><span>${paidNow.toLocaleString()} LE</span></div>
          ${
            thermalTenders.length >= 2
              ? thermalTenders
                  .map(
                    (leg) =>
                      `<div class="row small"><span>- ${leg.method}${leg.instapayRef ? ' (' + leg.instapayRef + ')' : ''}:</span><span>${Number(leg.amount || 0).toLocaleString()} LE</span></div>`
                  )
                  .join('')
              : `<div class="row small"><span>Method:</span><span>${payment.method}${payment.instapayRef ? ' (' + payment.instapayRef + ')' : ''}</span></div>`
          }
          ${
            remBalance > 0
              ? `<div class="line"></div>
                 <div class="row bold"><span>REMAINING DEBT:</span><span>${remBalance.toLocaleString()} LE</span></div>
                 ${installmentsList
                   .map(
                     (inst, idx) =>
                       `<div class="row small"><span>Inst #${idx + 1} (${inst.dueDate}):</span><span>${Number(inst.amount).toLocaleString()} LE</span></div>`
                   )
                   .join('')}`
              : ''
          }
          <div class="line"></div>
          <div class="center small">Thank you for training with us!</div>
          <script>
            window.onload = function() {
              window.print();
              setTimeout(function() { window.close(); }, 500);
            };
          </script>
        </body>
      </html>
    `);
    win.document.close();
  };

  const printCashierShiftZReport = () => {
    const win = window.open('', '_blank', 'width=360,height=680');
    if (!win) {
      setAlertTitle('Popups Blocked');
      setAlertDescription('Please allow popups to print the Cashier Shift Z-Report.');
      setAlertOpen(true);
      return;
    }

    const todayStr = format(new Date(), 'yyyy-MM-dd');
    const sourcePayments =
      deferredFilterDateFrom || deferredFilterDateTo
        ? filteredPayments
        : filteredPayments.filter((p) => (p.date || '').substring(0, 10) === todayStr);

    const activePayments = sourcePayments.filter((p) => p.status !== 'refunded');
    const totalsByMethod: Record<string, number> = {
      Cash: 0,
      'Credit Card': 0,
      'Bank Transfer': 0,
      Instapay: 0,
      Other: 0,
    };

    let grandTotalCollected = 0;
    for (const p of activePayments) {
      const legs = normalizePaymentTenders(p);
      if (legs.length > 0) {
        for (const leg of legs) {
          totalsByMethod[leg.method] = (totalsByMethod[leg.method] || 0) + leg.amount;
          grandTotalCollected += leg.amount;
        }
      } else {
        const paidVal = getEffectivePaymentCollected(p);
        totalsByMethod[p.method] = (totalsByMethod[p.method] || 0) + paidVal;
        grandTotalCollected += paidVal;
      }
    }

    win.document.write(`
      <html>
        <head>
          <title>Shift Z-Report - ${todayStr}</title>
          <style>
            @page { size: 80mm auto; margin: 0; }
            body {
              font-family: 'Courier New', Courier, monospace;
              width: 72mm;
              margin: 0 auto;
              padding: 4mm 2mm;
              font-size: 12px;
              color: #000;
              background: #fff;
            }
            .center { text-align: center; }
            .bold { font-weight: bold; }
            .line { border-top: 1px dashed #000; margin: 6px 0; }
            .row { display: flex; justify-content: space-between; margin: 3px 0; }
            .small { font-size: 10px; }
          </style>
        </head>
        <body>
          <div class="center bold" style="font-size: 15px;">${branding.companyName || 'MITRIXO GYM'}</div>
          <div class="center bold">CASHIER SHIFT Z-REPORT (80MM)</div>
          <div class="center small">Date: ${todayStr} | Cashier: ${currentUser?.name || 'Admin'}</div>
          <div class="center small">Branch Filter: ${deferredFilterBranch}</div>
          <div class="line"></div>
          <div class="row"><span>Transactions Count:</span><span class="bold">${activePayments.length}</span></div>
          <div class="line"></div>
          ${Object.entries(totalsByMethod)
            .map(
              ([m, val]) =>
                `<div class="row"><span>${m}:</span><span class="bold">${val.toLocaleString()} LE</span></div>`
            )
            .join('')}
          <div class="line"></div>
          <div class="row bold" style="font-size: 14px;"><span>TOTAL COLLECTED:</span><span>${grandTotalCollected.toLocaleString()} LE</span></div>
          <div class="line"></div>
          <div class="small" style="margin-top: 14px;">Outgoing Cashier Sign: _______________</div>
          <div class="small" style="margin-top: 14px;">Incoming Cashier Sign: _______________</div>
          <script>
            window.onload = function() {
              window.print();
              setTimeout(function() { window.close(); }, 500);
            };
          </script>
        </body>
      </html>
    `);
    win.document.close();
  };

  const getMethodIcon = (method: Payment['method']) => {
    switch (method) {
      case 'Cash': return <Banknote className="h-4 w-4 mr-2 text-green-600" />;
      case 'Credit Card': return <CreditCard className="h-4 w-4 mr-2 text-blue-600" />;
      case 'Bank Transfer': return <FileText className="h-4 w-4 mr-2 text-purple-600" />;
      case 'Instapay': return <Smartphone className="h-4 w-4 mr-2 text-pink-600" />;
      default: return <DollarSign className="h-4 w-4 mr-2 text-gray-600" />;
    }
  };

  const renderStatusBadge = (status?: Payment['status']) => {
    const s = (status || 'paid').toLowerCase();
    switch (s) {
      case 'refunded':
        return (
          <Badge variant="outline" className="bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800 text-[11px] font-semibold">
            Refunded
          </Badge>
        );
      case 'pending':
        return (
          <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800 text-[11px] font-semibold">
            Pending
          </Badge>
        );
      case 'failed':
        return (
          <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800 text-[11px] font-semibold">
            Failed
          </Badge>
        );
      case 'paid':
      default:
        return (
          <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800 text-[11px] font-semibold">
            Paid
          </Badge>
        );
    }
  };

  const isRep = currentUser?.role === 'rep';

  const deferredSearchTerm = React.useDeferredValue(searchTerm);
  const deferredFilterMethod = React.useDeferredValue(filterMethod);
  const deferredFilterBranch = React.useDeferredValue(filterBranch);
  const deferredFilterPackage = React.useDeferredValue(filterPackage);
  const deferredFilterCoach = React.useDeferredValue(filterCoach);
  const deferredFilterDateFrom = React.useDeferredValue(filterDateFrom);
  const deferredFilterDateTo = React.useDeferredValue(filterDateTo);
  const deferredSortConfig = React.useDeferredValue(sortConfig);
  const deferredFilterShowOnlyHeld = React.useDeferredValue(filterShowOnlyHeld);
  const deferredFilterSalesName = React.useDeferredValue(filterSalesName);

  const { clientById, clientByMemberId, clientByPortalUserId, clientByPhone } = React.useMemo(() => {
    const byId = new Map<string, Client>();
    const byMemberId = new Map<string, Client>();
    const byPortalUserId = new Map<string, Client>();
    const byPhone = new Map<string, Client>();

    for (const c of clients) {
      if (c.id) {
        byId.set(c.id, c);
      }
      if (c.memberId) {
        const clean = String(c.memberId).replace(/^#/, '').trim().toLowerCase();
        if (clean) byMemberId.set(clean, c);
      }
      if (c.portalUserId) {
        byPortalUserId.set(c.portalUserId, c);
      }
      if (c.phone) {
        const digits = String(c.phone).replace(/\D/g, '').slice(-10);
        if (digits.length >= 8) byPhone.set(digits, c);
      }
    }

    return { clientById: byId, clientByMemberId: byMemberId, clientByPortalUserId: byPortalUserId, clientByPhone: byPhone };
  }, [clients]);

  const resolvePaymentClient = useCallback((payment: any): Client | undefined => {
    if (!payment) return undefined;
    if (payment.clientId === 'WALK-IN-GUEST' || payment.isGuest) return undefined;

    // 1. Direct match by document ID
    if (payment.clientId && typeof payment.clientId === 'string' && payment.clientId.trim()) {
      const byId = clientById.get(payment.clientId.trim());
      if (byId) return byId;
    }

    // 2. Match payment.memberId (or member_id) if explicitly provided
    const pMemberId = payment.memberId || payment.member_id;
    if (pMemberId) {
      const cleanMemberId = String(pMemberId).replace(/^#/, '').trim().toLowerCase();
      if (cleanMemberId) {
        const byMember = clientByMemberId.get(cleanMemberId);
        if (byMember) return byMember;
        const byId = clientById.get(cleanMemberId);
        if (byId) return byId;
      }
    }

    // 3. Fallback: payment.clientId might be a memberId, portalUserId, or phone
    if (payment.clientId && typeof payment.clientId === 'string' && payment.clientId.trim()) {
      const cleanId = payment.clientId.replace(/^#/, '').trim().toLowerCase();
      if (cleanId) {
        const byMember = clientByMemberId.get(cleanId);
        if (byMember) return byMember;
        const byPortal = clientByPortalUserId.get(payment.clientId.trim());
        if (byPortal) return byPortal;
        const rawDigits = payment.clientId.replace(/\D/g, '').slice(-10);
        if (rawDigits.length >= 8) {
          const byPhone = clientByPhone.get(rawDigits);
          if (byPhone) return byPhone;
        }
      }
    }

    return undefined;
  }, [clientById, clientByMemberId, clientByPortalUserId, clientByPhone]);

  const revenueScope = React.useMemo(() => getRevenueScopeForUser(currentUser), [currentUser]);

  const hasClientOnlyPaymentSubFilters =
    filterPackage !== 'All' ||
    filterCoach !== 'All' ||
    filterSalesName !== 'All' ||
    filterShowOnlyHeld;
  const thirtyDaysAgoStr = React.useMemo(
    () => new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    []
  );
  const isHistoricalDateRange = Boolean(filterDateFrom && filterDateFrom < thirtyDaysAgoStr);
  const canUseServerPaymentsD1 =
    isD1AdapterActive() &&
    !historicalPaymentsLoaded &&
    !isRep &&
    (!isInzan || revenueScope === 'all') &&
    !hasClientOnlyPaymentSubFilters;
  const useServerPagedPaymentsD1 =
    canUseServerPaymentsD1 && (serverArchiveMode || isHistoricalDateRange);

  // Load older payments only on demand; on D1, simple historical date filters stay in 50-row SQL pages
  useEffect(() => {
    if (!filterDateFrom || historicalPaymentsLoaded || loadingHistoricalPayments || !fetchHistoricalPayments) return;
    if (filterDateFrom < thirtyDaysAgoStr) {
      if (canUseServerPaymentsD1) return;
      fetchHistoricalPayments();
    }
  }, [filterDateFrom, thirtyDaysAgoStr, canUseServerPaymentsD1, historicalPaymentsLoaded, loadingHistoricalPayments, fetchHistoricalPayments]);

  const filteredPayments = React.useMemo(() => {
    let result = payments.filter(payment => {
      if (isInzan && revenueScope !== 'all' && !isPaymentInRevenueScope(payment, revenueScope)) {
        return false;
      }
      const client = resolvePaymentClient(payment);

      // Sales reps only see payments attributed to them.
      // Matches by sales_rep_id, canonical salesName, recordedBy, or assigned client.
      if ((isRep || isStrictlyScopedSalesRep(currentUser, previewRole)) && currentUser) {
        const repCanonical = currentUser.name ? toCanonical(currentUser.name).toLowerCase() : '';
        const paySalesCanonical = payment.salesName ? toCanonical(payment.salesName).toLowerCase() : '';
        const clientSalesCanonical = client?.salesName ? toCanonical(client.salesName).toLowerCase() : '';
        const ownPayment =
          (payment.sales_rep_id && payment.sales_rep_id === currentUser.id) ||
          (repCanonical && paySalesCanonical && paySalesCanonical === repCanonical) ||
          (payment.recordedBy && payment.recordedBy === currentUser.id) ||
          (!payment.sales_rep_id && !payment.salesName && client && (
            client.assignedTo === currentUser.id ||
            client.salesRep === currentUser.id ||
            (repCanonical && clientSalesCanonical === repCanonical)
          ));
        if (!ownPayment) return false;
      }

      // Search filter
      if (deferredSearchTerm) {
        const term = deferredSearchTerm.toLowerCase();
        const clientName = client?.name || payment.clientName || payment.client_name || payment.guestName || (payment as any).guest_name || '';
        const matchesName = matchesFuzzyNameSearch(clientName, term);
        const matchesId = String(client?.memberId || '').toLowerCase().includes(term) || String((payment as any).memberId || '').toLowerCase().includes(term);
        const matchesPhone = String(client?.phone || '').includes(term);
        const matchesAmount = payment.amount.toString().includes(term);
        const matchesRef = payment.instapayRef?.toLowerCase().includes(term);

        if (!matchesName && !matchesId && !matchesPhone && !matchesAmount && !matchesRef) return false;
      }

      // Method filter (matches single or split tender legs)
      if (!paymentIncludesMethod(payment, deferredFilterMethod)) return false;

      // Branch filter (via payment and client)
      if (deferredFilterBranch !== 'All') {
        const paymentBranch = resolvePaymentBranch(payment, client);
        if (paymentBranch !== deferredFilterBranch) return false;
      }

      // Sales name filter — canonicalize both sides so variants like "Maison Mohmed" match "Maison Mohamed"
      if (deferredFilterSalesName !== 'All') {
        const resolvedSalesName = resolveUserDisplay(payment.salesName, users, payment.salesName || '');
        const canonicalResolved = toCanonical(resolvedSalesName).toLowerCase();
        const canonicalFilter = toCanonical(deferredFilterSalesName).toLowerCase();
        if (canonicalResolved !== canonicalFilter) return false;
      }

      // Date filter (matched in Cairo gym timezone for parity with Dashboard & Shift reports)
      if (deferredFilterDateFrom || deferredFilterDateTo) {
        const payDateStr = getGymDateString(payment.date) || String(payment.date || '').substring(0, 10);
        if (deferredFilterDateFrom && payDateStr < deferredFilterDateFrom) return false;
        if (deferredFilterDateTo && payDateStr > deferredFilterDateTo) return false;
      }

      // Package filter
      if (deferredFilterPackage !== 'All' && payment.packageType !== deferredFilterPackage) return false;

      // Coach filter
      if (deferredFilterCoach !== 'All' && (payment.coachName || '').toLowerCase() !== deferredFilterCoach.toLowerCase()) return false;

      // Hold filter
      if (deferredFilterShowOnlyHeld && !payment.isOnHold) return false;

      // Flagged duplicate filter (Section C — excluded by default so totals are always clean)
      const isFlaggedDup = isExcludedDuplicatePayment(payment as any);
      if (filterDuplicatesMode === 'exclude' && isFlaggedDup) return false;
      if (filterDuplicatesMode === 'only' && !isFlaggedDup) return false;

      // Computed incomplete records filter (A10)
      if (filterIncompleteOnly && evaluatePaymentIncomplete(payment, { isInzan }).complete) return false;

      return true;
    });

    // Sorting
    result.sort((a, b) => {
      const { key, direction } = deferredSortConfig;
      if (key === 'date') {
        const dateA = new Date(a.date).getTime();
        const dateB = new Date(b.date).getTime();
        if (dateA !== dateB) {
          return direction === 'asc' ? dateA - dateB : dateB - dateA;
        }
        // Tiebreaker: use created_at so same-day payments appear in entry order
        const createdA = a.created_at ? new Date(a.created_at).getTime() : 0;
        const createdB = b.created_at ? new Date(b.created_at).getTime() : 0;
        return direction === 'asc' ? createdA - createdB : createdB - createdA;
      } else if (key === 'amount') {
        return direction === 'asc' ? a.amount - b.amount : b.amount - a.amount;
      }
      return 0;
    });

    return result;
  }, [payments, clients, deferredSearchTerm, deferredFilterMethod, deferredFilterBranch, deferredFilterPackage, deferredFilterCoach, deferredFilterDateFrom, deferredFilterDateTo, deferredSortConfig, isRep, currentUser, deferredFilterSalesName, deferredFilterShowOnlyHeld, filterDuplicatesMode, filterIncompleteOnly, isInzan, revenueScope, resolvePaymentClient]);

  // Unique package names from all payments (for filter dropdown)
  const uniquePackageNames = React.useMemo(() => {
    const names = new Set<string>();
    payments.forEach(p => { if (p.packageType) names.add(p.packageType); });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [payments]);

  // Unique coach names from all payments that have a coachName
  const uniqueCoachNames = React.useMemo(() => {
    const names = new Set<string>();
    payments.forEach(p => { if (p.coachName) names.add(p.coachName); });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [payments]);

  // PT Coach earnings from FILTERED payments
  const coachEarnings = React.useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of filteredPayments) {
      if (p.status === 'refunded') continue;
      if (p.coachName) {
        map[p.coachName] = (map[p.coachName] || 0) + getEffectivePaymentCollected(p);
      }
    }
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }, [filteredPayments]);

  useEffect(() => {
    setCurrentPage(1);
  }, [deferredSearchTerm, deferredFilterMethod, deferredFilterBranch, deferredFilterPackage, deferredFilterCoach, deferredFilterDateFrom, deferredFilterDateTo, deferredSortConfig, deferredFilterShowOnlyHeld, serverArchiveMode]);

  useEffect(() => {
    if (!useServerPagedPaymentsD1) {
      setLoadingServerPayments(false);
      return;
    }
    let cancelled = false;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setLoadingServerPayments(true);
    fetchPaymentsPageD1<Payment>(
      {
        page: currentPage,
        pageSize: itemsPerPage,
        dateFrom: deferredFilterDateFrom || undefined,
        dateTo: deferredFilterDateTo || undefined,
        q: deferredSearchTerm || undefined,
        branch: deferredFilterBranch !== 'All' ? deferredFilterBranch : undefined,
        method: deferredFilterMethod !== 'All' ? deferredFilterMethod : undefined,
        duplicatesMode: filterDuplicatesMode,
        salesRep: (isRep || isStrictlyScopedSalesRep(currentUser, previewRole)) && currentUser ? (currentUser.name || currentUser.id) : undefined,
      },
      controller?.signal
    )
      .then((res) => {
        if (!cancelled && res) {
          setServerPaymentsPage(res);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingServerPayments(false);
      });
    return () => {
      cancelled = true;
      controller?.abort();
    };
  }, [
    useServerPagedPaymentsD1,
    currentPage,
    itemsPerPage,
    deferredFilterDateFrom,
    deferredFilterDateTo,
    deferredSearchTerm,
    deferredFilterBranch,
    deferredFilterMethod,
    filterDuplicatesMode,
  ]);

  const totalPages = useServerPagedPaymentsD1
    ? (serverPaymentsPage?.totalPages ?? 1)
    : Math.ceil(filteredPayments.length / itemsPerPage);
  const paginatedPayments = useServerPagedPaymentsD1
    ? (serverPaymentsPage?.docs ?? [])
    : filteredPayments.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  const canViewBranchTotals = React.useMemo(() => {
    if (!currentUser) return false;
    if (['super_admin', 'crm_admin', 'manager'].includes(currentUser.role)) return true;
    const n = (currentUser.name || currentUser.email || '').toLowerCase();
    return ['michael', 'magd', 'shady'].some(k => n.includes(k));
  }, [currentUser]);

  const METHODS = ['Cash', 'Credit Card', 'Bank Transfer', 'Instapay', 'Other'] as const;

  const tenderTotals = React.useMemo(
    () => aggregateTenderTotals(filteredPayments),
    [filteredPayments]
  );

  const branchTotals = React.useMemo(() => {
    if (!canViewBranchTotals) return null;
    const clientMap = new Map(clients.map(c => [c.id, c]));
    const totals: Record<string, Record<string, number>> = {};
    for (const p of filteredPayments) {
      if (p.status === 'refunded') continue;
      const client = clientMap.get(p.clientId);
      const branch = resolvePaymentBranch(p, client);
      if (!totals[branch]) totals[branch] = { Cash: 0, 'Credit Card': 0, 'Bank Transfer': 0, Instapay: 0, Other: 0, Total: 0 };
      const row = totals[branch]!;
      const legs = normalizePaymentTenders(p);
      if (legs.length > 0) {
        for (const leg of legs) {
          const bucket = (METHODS as readonly string[]).includes(leg.method) ? leg.method : 'Other';
          row[bucket] = (row[bucket] || 0) + leg.amount;
          row.Total = (row.Total || 0) + leg.amount;
        }
      } else {
        const m = (METHODS as readonly string[]).includes(p.method) ? p.method : 'Other';
        const collected = getEffectivePaymentCollected(p);
        row[m] = (row[m] || 0) + collected;
        row.Total = (row.Total || 0) + collected;
      }
    }
    return totals;
  }, [canViewBranchTotals, filteredPayments, clients]);

  // Debounced exact-ID / barcode lookup against D1 archive so typing "#821" finds expired/unloaded members automatically
  useEffect(() => {
    if (!isNewPaymentOpen || !clientDropdownOpen || isCreatingNew) return;
    const clean = clientSearch.trim().replace(/^#/, '');
    if (clean.length < 1) {
      setRemoteMatchedClients([]);
      return;
    }
    const localPool = [...clients, ...(allClients || [])];
    const hasLocalExact = localPool.some((c) => {
      if ((c as any).isDeleted || (c as any).mergedInto) return false;
      const lowerClean = clean.toLowerCase();
      return (
        String(c.memberId || '').toLowerCase() === lowerClean ||
        String(c.leadId || '').toLowerCase() === lowerClean ||
        String(c.barcode || '').toLowerCase() === lowerClean
      );
    });
    if (hasLocalExact) return;

    let cancelled = false;
    setSearchingRemoteClients(true);
    const timer = window.setTimeout(async () => {
      try {
        const hits = await lookupExactClientById(clean);
        if (!cancelled && hits.length > 0) {
          setRemoteMatchedClients((prev) => {
            const byId = new Map(prev.map((p) => [p.id, p]));
            for (const h of hits) byId.set(h.id, h);
            return Array.from(byId.values());
          });
        }
      } catch {
        // Silent fallback to local list
      } finally {
        if (!cancelled) setSearchingRemoteClients(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isNewPaymentOpen, clientDropdownOpen, isCreatingNew, clientSearch, clients, allClients]);

  // Memoized smart client search & CascadingPackageSelector callbacks for instant, lag-free Record Payment page
  const deferredClientSearch = React.useDeferredValue(clientSearch);
  const matchedDropdownClients: RankedClientMatch<Client>[] = React.useMemo(() => {
    if (!isNewPaymentOpen || !clientDropdownOpen || isCreatingNew) return [];
    return rankClientsForPicker(searchableClients, deferredClientSearch, 40);
  }, [isNewPaymentOpen, clientDropdownOpen, isCreatingNew, deferredClientSearch, searchableClients]);

  useEffect(() => {
    setActiveClientIndex(0);
  }, [deferredClientSearch, matchedDropdownClients.length]);

  const handleSelectPickerClient = useCallback(
    (client: Client) => {
      setClientId(client.id);
      setIsWalkInGuest(false);
      setGuestClientName('');
      setClientSearch(`${client.name}${client.memberId ? ` (#${client.memberId})` : ''}${client.phone ? ` · ${client.phone}` : ''}`);
      if (client.branch) setPaymentBranch(client.branch);
      const resolvedRep = resolveClientSalesRep(client, users, currentUser);
      if (resolvedRep.repName) setSalesName(resolvedRep.repName);
      setInlineNationalId(client.nationalId || (client as any).nationalIdOrPassport || (client as any).passport || '');
      setClientDropdownOpen(false);
    },
    [users, currentUser]
  );

  const handleCascadeCategoryChange = useCallback(
    (cat: MemberCategory) => {
      if (isCreatingNew) setNewClientCategory(cat);
    },
    [isCreatingNew]
  );

  const handleCascadeBranchChange = useCallback(
    (b: string) => {
      if (isCreatingNew) setNewClientBranch(b);
      if (b && b !== 'All Branches') setPaymentBranch(b);
    },
    [isCreatingNew]
  );

  const handleCascadePackageSelect = useCallback(
    (pkg: any, isPt: boolean) => {
      if (!pkg) {
        setPackageType('Custom');
        return;
      }
      setPackageType(pkg.name);
      const selClient = !isWalkInGuest && clientId ? findClientById(clientId) || null : null;
      const effectivePrice = isInzan
        ? resolveInzanPackagePrice(pkg, selClient).effectivePrice
        : pkg.price;
      setAmount(effectivePrice.toString());
      setPaymentCategory(isPt ? 'PT' : resolvePaymentCategory(pkg.name, pkg.category));
      setOverridePaymentCategory(false);
      setStartDate((prevStart) => {
        if (prevStart) {
          const end = safeAddDays(prevStart, pkg.expiryDays);
          setEndDate(safeFormatDate(end, 'yyyy-MM-dd', ''));
        }
        return prevStart;
      });
    },
    [isInzan, isWalkInGuest, clientId, findClientById]
  );

  // Inzan pre-payment verification gate: payment stays blocked until member data is complete.
  const inzanGateIssues: string[] = (() => {
    if (!isInzan) return [];
    const issues: string[] = [];
    const guestMode = clientId === 'WALK-IN-GUEST' || isWalkInGuest;
    const gateClient = !guestMode && clientId ? findClientById(clientId) || null : null;
    if (!guestMode && !gateClient) { issues.push('Select or create a member'); return issues; }
    const name = guestMode ? (guestClientName || clientSearch).trim() : (gateClient?.name || '').trim();
    if (name.length < 2) issues.push('Full name');
    if (!guestMode && !isValidEgyptianMobile(gateClient?.phone)) issues.push('Valid Egyptian mobile number (+201XXXXXXXXX)');
    if (discountReason === 'Corporate' && !corporateProofUrl) issues.push('Corporate proof document is required to apply corporate pricing');
    return issues;
  })();

  return (
    <>
      {hasOpenedAdvancedPos && (
        <div
          className={
            isNewPaymentOpen
              ? 'fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-5'
              : 'hidden'
          }
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsNewPaymentOpen(false);
          }}
        >
        <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-2xl border border-border bg-card shadow-2xl space-y-5 pb-6 px-3 sm:px-5">
        {/* Solid Sticky Modal Header Bar */}
        <div className="sticky top-0 z-30 -mx-3 sm:-mx-5 flex flex-wrap items-center justify-between gap-4 border-b border-border bg-card px-5 py-4 shadow-sm rounded-t-2xl">
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsNewPaymentOpen(false)}
              className="gap-2 rounded-xl font-bold border-border/80 hover:bg-muted"
            >
              <ChevronLeft className="h-4 w-4" />
              Close
            </Button>
            <div>
              <h2 className="text-xl md:text-2xl font-extrabold tracking-tight flex items-center gap-2.5">
                <CreditCard className="h-6 w-6 text-primary" />
                {t('payments.record_payment')}
              </h2>
              <p className="text-xs text-muted-foreground hidden sm:block">
                Record a new membership, PT, SGF, or walk-in payment
              </p>
            </div>
          </div>

          {/* Live Financial Summary Badges (Unified Single-Mode POS on INZAN) */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1.5 text-xs">
              <span className="text-muted-foreground font-semibold mr-1.5">Net Due:</span>
              <span className="font-mono font-extrabold text-emerald-600 dark:text-emerald-400">
                {pricingBreakdown.netAmount.toLocaleString()} LE
              </span>
            </div>
            <div className="rounded-xl border border-primary/30 bg-primary/10 px-3.5 py-1.5 text-xs">
              <span className="text-muted-foreground font-semibold mr-1.5">Paid Today:</span>
              <span className="font-mono font-extrabold text-primary">
                {pricingBreakdown.amountPaid.toLocaleString()} LE
              </span>
            </div>
            {pricingBreakdown.remainingBalance > 0 && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-1.5 text-xs">
                <span className="text-muted-foreground font-semibold mr-1.5">Remaining:</span>
                <span className="font-mono font-extrabold text-amber-600 dark:text-amber-400">
                  {pricingBreakdown.remainingBalance.toLocaleString()} LE
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Full-Screen POS Form Card */}
        <div className="rounded-3xl border border-border dark:border-white/10 bg-card dark:bg-card/60 p-5 md:p-8 shadow-xl">
          {isInzan ? (() => {
            const currentSelectedClient = !isWalkInGuest && clientId ? findClientById(clientId) || null : null;
            const currentPkgObj = packages.find((p) => p.name === packageType) || null;
            const finalPkgName = packageType === 'Custom' ? customPackage : packageType;
            const isSgfPkg = Boolean(
              finalPkgName &&
                isSgfAcademyPackageName(finalPkgName, currentPkgObj?.category || paymentCategory)
            );
            const isPtPkg = !isSgfPkg && paymentCategory === 'PT';
            const showCoachStep = Boolean(finalPkgName && (isSgfPkg || isPtPkg));
            const coachPool = isSgfPkg ? sgfInstructors : availableCoaches;

            const currentMemberMatchingPkg = currentSelectedClient?.packageType
              ? visiblePackages.find(
                  (p) => p.name.trim().toLowerCase() === String(currentSelectedClient.packageType || '').trim().toLowerCase()
                )
              : undefined;
            const currentMemberMatchPrice = currentMemberMatchingPkg
              ? resolveInzanPackagePrice(currentMemberMatchingPkg, currentSelectedClient).effectivePrice
              : 0;

            const todayStr = format(new Date(), 'yyyy-MM-dd');
            const expStr = currentSelectedClient?.membershipExpiry
              ? String(currentSelectedClient.membershipExpiry).slice(0, 10)
              : '';
            const isExpFuture = Boolean(expStr && expStr > todayStr);

            const walletBal = Number((currentSelectedClient as any)?.walletBalance || 0);
            const syncedLegs: PaymentTenderLeg[] =
              paymentTenders.length >= 2
                ? paymentTenders
                : [
                    {
                      method: (paymentTenders[0]?.method || method) as Payment['method'],
                      amount: pricingBreakdown.amountPaid,
                      ...(paymentTenders[0]?.instapayRef || instapayRef
                        ? { instapayRef: paymentTenders[0]?.instapayRef || instapayRef }
                        : {}),
                    },
                  ];

            const resolvedClientRep = resolveClientSalesRep(currentSelectedClient, users, currentUser);
            const isRepLockedForForm = Boolean(
              currentSelectedClient?.assignedTo || currentSelectedClient?.salesRep
            );
            const isRepFieldDisabled = isRepLockedForForm && !isSalesManager;
            const cleanSalesRepSummary = formatCleanSalesRepLabel(
              salesName || resolvedClientRep.repName || 'Unassigned'
            );

            const posDiscBadge = formatActiveDiscountBadge({
              discountType: discountType || null,
              discountValue,
              discountAmount: pricingBreakdown.discountAmount,
              corporateName: discountReason === 'Corporate' ? 'Corporate Partner' : null,
            });

            const updatePosPaidNow = (nextPaid: number) => {
              const clamped = Math.max(0, Math.min(pricingBreakdown.netAmount, Math.round(nextPaid * 100) / 100));
              if (clamped < pricingBreakdown.netAmount) {
                setAllowPartialPayment(true);
                setAmountPaid(String(clamped));
              } else {
                setAllowPartialPayment(false);
                setAmountPaid('');
              }
              if (paymentTenders.length < 2) {
                setPaymentTenders((prev) => [
                  {
                    method: (prev[0]?.method || method) as Payment['method'],
                    amount: clamped,
                    ...(prev[0]?.instapayRef ? { instapayRef: prev[0].instapayRef } : {}),
                  },
                ]);
              }
            };

            return (
              <div className="max-w-4xl mx-auto space-y-5">
                {/* Step 1: Select Member & Package */}
                <DadProofStepCard
                  stepNumber={1}
                  title="Step 1: Select Member & Choose Package"
                  subtitle="Search by Member #ID, Name, or Phone, then choose their package below"
                >
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                        Member (or Walk-In Guest) *
                      </Label>
                      <div className="relative" ref={clientDropdownRef}>
                        <div className="relative">
                          <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground pointer-events-none" />
                          <Input
                            className="h-14 rounded-2xl bg-background border-input shadow-xs pl-12 pr-11 text-base sm:text-lg font-semibold focus-visible:ring-primary"
                            placeholder="Type Member ID (e.g. 821), Name, or Phone..."
                            value={clientSearch}
                            onChange={(e) => {
                              setClientSearch(e.target.value);
                              setClientDropdownOpen(true);
                              if (!e.target.value) setClientId('');
                            }}
                            onFocus={() => setClientDropdownOpen(true)}
                            onKeyDown={(e) => {
                              if (!clientDropdownOpen || isCreatingNew || matchedDropdownClients.length === 0) {
                                if (e.key === 'Escape') setClientDropdownOpen(false);
                                return;
                              }
                              if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                setActiveClientIndex((i) => Math.min(i + 1, matchedDropdownClients.length - 1));
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                setActiveClientIndex((i) => Math.max(i - 1, 0));
                              } else if (e.key === 'Enter') {
                                e.preventDefault();
                                const chosen = matchedDropdownClients[activeClientIndex] || matchedDropdownClients[0];
                                if (chosen) handleSelectPickerClient(chosen.client);
                              } else if (e.key === 'Escape') {
                                setClientDropdownOpen(false);
                              }
                            }}
                          />
                          {clientSearch && (
                            <button
                              type="button"
                              aria-label="Clear selected client"
                              onClick={() => {
                                setClientSearch('');
                                setClientId('');
                                setIsWalkInGuest(false);
                                setGuestClientName('');
                                setClientDropdownOpen(true);
                              }}
                              className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          )}
                        </div>

                        {clientDropdownOpen && (
                          <div className="absolute z-50 mt-1 w-full rounded-2xl border border-border bg-popover shadow-2xl overflow-hidden">
                            {isCreatingNew ? (
                              <div className="p-5 space-y-3">
                                <p className="text-sm font-bold flex items-center gap-2">
                                  <UserPlus className="h-4 w-4 text-primary" />
                                  {t('members.add_member')}
                                </p>
                                <Input
                                  placeholder={`${t('leads.table.name')} *`}
                                  className="h-11 rounded-xl text-sm bg-background"
                                  value={newClientName}
                                  onChange={(e) => setNewClientName(e.target.value)}
                                  autoFocus
                                />
                                <Input
                                  placeholder={`${t('leads.table.phone')} *`}
                                  className="h-11 rounded-xl text-sm bg-background"
                                  value={newClientPhone}
                                  onChange={(e) => setNewClientPhone(e.target.value)}
                                />
                                <select
                                  className="flex h-11 w-full rounded-xl border border-input bg-background px-3 py-1.5 text-sm"
                                  value={newClientGender}
                                  onChange={(e) => setNewClientGender(e.target.value as any)}
                                >
                                  <option value="Male">Male</option>
                                  <option value="Female">Female</option>
                                  <option value="Other">Other</option>
                                  <option value="Prefer not to say">Prefer not to say</option>
                                </select>
                                <select
                                  className="flex h-11 w-full rounded-xl border border-input bg-background px-3 py-1.5 text-sm"
                                  value={newClientCategory}
                                  onChange={(e) => setNewClientCategory(e.target.value as any)}
                                >
                                  {MEMBER_CATEGORIES.map((cat) => (
                                    <option key={cat} value={cat}>
                                      {cat}
                                    </option>
                                  ))}
                                </select>
                                <Input
                                  placeholder="National ID or Passport (Optional)"
                                  className="h-11 rounded-xl text-sm bg-background"
                                  value={newClientNationalId}
                                  onChange={(e) => setNewClientNationalId(e.target.value)}
                                />
                                <label className="flex items-center gap-2 cursor-pointer text-xs text-muted-foreground">
                                  <Checkbox
                                    checked={newClientLinked}
                                    onCheckedChange={(c) => setNewClientLinked(!!c)}
                                  />
                                  {t('members.linked_family_account')}
                                </label>
                                <div className="flex gap-2 pt-1">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="flex-1 h-11 rounded-xl"
                                    onMouseDown={() => setIsCreatingNew(false)}
                                  >
                                    {t('common.cancel')}
                                  </Button>
                                  <Button
                                    size="sm"
                                    className="flex-1 h-11 rounded-xl font-bold"
                                    onMouseDown={handleCreateNewClient}
                                    disabled={!newClientName.trim() || !newClientPhone.trim()}
                                  >
                                    {t('common.create_and_select')}
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="w-full text-left px-5 py-3.5 hover:bg-primary/10 transition-colors flex items-center gap-3 border-b border-border cursor-pointer"
                                  onMouseDown={() => setIsCreatingNew(true)}
                                >
                                  <UserPlus className="h-4 w-4 text-primary shrink-0" />
                                  <span className="text-sm font-bold text-primary">
                                    + Click Here to Create &amp; Select a New Member
                                  </span>
                                </button>
                                {clientSearch.trim().length > 0 && (
                                  <button
                                    type="button"
                                    className="w-full text-left px-5 py-3.5 hover:bg-emerald-500/10 transition-colors flex items-center gap-3 border-b border-border cursor-pointer"
                                    onMouseDown={() => {
                                      setClientId('WALK-IN-GUEST');
                                      setGuestClientName(clientSearch.trim());
                                      setIsWalkInGuest(true);
                                      setClientSearch(clientSearch.trim());
                                      if (!paymentBranch)
                                        setPaymentBranch(
                                          currentUser?.branch || (branches.length > 0 ? branches[0] : '') || ''
                                        );
                                      setClientDropdownOpen(false);
                                    }}
                                  >
                                    <User className="h-4 w-4 text-emerald-500 shrink-0" />
                                    <span className="text-sm font-bold text-emerald-600 dark:text-emerald-500">
                                      Record as Walk-In / Drop Session Guest: &ldquo;{clientSearch.trim()}&rdquo;
                                    </span>
                                  </button>
                                )}
                                {searchingRemoteClients && (
                                  <div className="px-5 py-1.5 text-[11px] text-muted-foreground border-b border-border bg-muted/40">
                                    Checking member archive for exact ID match…
                                  </div>
                                )}
                                <div className="max-h-[280px] overflow-y-auto custom-scrollbar divide-y divide-border/50">
                                  {matchedDropdownClients.length === 0 ? (
                                    <div className="px-5 py-4 text-sm text-muted-foreground text-center">
                                      {t('members.no_members')}
                                    </div>
                                  ) : (
                                    matchedDropdownClients.map(({ client, exact, matchReason }, idx) => {
                                      const isHighlighted = idx === activeClientIndex;
                                      const isExactIdMatch = exact && matchReason.toLowerCase().includes('id');
                                      return (
                                        <button
                                          key={client.id}
                                          type="button"
                                          className={`w-full text-left px-5 py-3 transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                                            isHighlighted ? 'bg-primary/10' : 'hover:bg-muted/60'
                                          }`}
                                          onMouseDown={() => handleSelectPickerClient(client)}
                                        >
                                          <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2 flex-wrap">
                                              <span className="font-bold text-sm text-foreground truncate">
                                                {client.name}
                                              </span>
                                              {client.memberId && (
                                                <span
                                                  className={`text-[11px] font-mono px-1.5 py-0.5 rounded border ${
                                                    isExactIdMatch
                                                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40 font-bold'
                                                      : 'bg-muted text-foreground/80 border-border'
                                                  }`}
                                                >
                                                  #{client.memberId}
                                                </span>
                                              )}
                                            </div>
                                            <div className="text-xs text-muted-foreground mt-0.5">
                                              {[
                                                client.phone,
                                                client.packageType,
                                                client.status && client.status !== 'Active' ? client.status : null,
                                              ]
                                                .filter(Boolean)
                                                .join(' · ')}
                                            </div>
                                          </div>
                                          {client.status === 'Expired' && (
                                            <Badge
                                              variant="outline"
                                              className="text-[10px] shrink-0 border-amber-500/40 text-amber-600 dark:text-amber-400"
                                            >
                                              Expired
                                            </Badge>
                                          )}
                                        </button>
                                      );
                                    })
                                  )}
                                </div>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {currentMemberMatchingPkg && (
                      packageType === currentMemberMatchingPkg.name ? (
                        <div className="w-full min-h-[52px] px-4 py-3 rounded-2xl border-2 border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-extrabold text-sm sm:text-base flex items-center justify-between gap-2">
                          <span>✓ Selected Same Package: {currentMemberMatchingPkg.name}</span>
                          <span className="font-mono font-black">
                            {currentMemberMatchPrice.toLocaleString()} LE
                          </span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            handleCascadePackageSelect(
                              currentMemberMatchingPkg,
                              resolvePaymentCategory(currentMemberMatchingPkg.name, currentMemberMatchingPkg.category) === 'PT'
                            )
                          }
                          className="w-full min-h-[56px] px-4 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm sm:text-base shadow-md transition flex flex-wrap items-center justify-center gap-2 cursor-pointer"
                        >
                          <RotateCcw className="h-5 w-5 shrink-0" />
                          <span>
                            Click Here: Renew Same Package — {currentMemberMatchingPkg.name} ({currentMemberMatchPrice.toLocaleString()} LE)
                          </span>
                        </button>
                      )
                    )}

                    <CascadingPackageSelector
                      packages={visiblePackages}
                      selectedPackageName={packageType}
                      initialCategory={
                        currentSelectedClient?.memberCategory ||
                        currentSelectedClient?.category ||
                        (isCreatingNew ? newClientCategory : 'Adults')
                      }
                      initialBranch={
                        paymentBranch ||
                        currentSelectedClient?.branch ||
                        (isCreatingNew ? newClientBranch : 'All Branches')
                      }
                      branches={branches}
                      onCategoryChange={handleCascadeCategoryChange}
                      onBranchChange={handleCascadeBranchChange}
                      onPackageSelect={handleCascadePackageSelect}
                    />

                    {packageType === 'Custom' && (
                      <div className="space-y-2">
                        <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                          {t('payments.custom_package_name')}
                        </Label>
                        <Input
                          placeholder="e.g., 5 S GT Adults"
                          className="h-12 rounded-xl bg-background text-base font-semibold"
                          value={customPackage}
                          onChange={(e) => setCustomPackage(e.target.value)}
                        />
                      </div>
                    )}

                    {(() => {
                      const eligibility =
                        !isWalkInGuest && currentSelectedClient && currentPkgObj
                          ? validateMembershipEligibility(currentSelectedClient, currentPkgObj)
                          : { allowed: true, reason: '' };
                      if (eligibility.allowed) return null;
                      return (
                        <div className="p-3 bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 rounded-2xl text-xs font-semibold flex items-center gap-2">
                          <ShieldAlert className="h-4 w-4 shrink-0 text-rose-500" />
                          <span>
                            <strong>Primary Membership Required:</strong> {eligibility.reason}
                          </span>
                        </div>
                      );
                    })()}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                            Start Date
                          </Label>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setStartDate(todayStr);
                                if (currentPkgObj) {
                                  const end = safeAddDays(todayStr, currentPkgObj.expiryDays);
                                  setEndDate(safeFormatDate(end, 'yyyy-MM-dd', ''));
                                }
                              }}
                              className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                                startDate === todayStr
                                  ? 'bg-primary text-primary-foreground border-primary'
                                  : 'bg-background text-muted-foreground border-border hover:text-foreground'
                              }`}
                            >
                              Today
                            </button>
                            {isExpFuture && (
                              <button
                                type="button"
                                onClick={() => {
                                  setStartDate(expStr);
                                  if (currentPkgObj) {
                                    const end = safeAddDays(expStr, currentPkgObj.expiryDays);
                                    setEndDate(safeFormatDate(end, 'yyyy-MM-dd', ''));
                                  }
                                }}
                                className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                                  startDate === expStr
                                    ? 'bg-emerald-600 text-white border-emerald-600'
                                    : 'bg-background text-muted-foreground border-border hover:text-foreground'
                                }`}
                              >
                                After Expiry ({safeFormatDate(expStr, 'dd MMM')})
                              </button>
                            )}
                          </div>
                        </div>
                        <Input
                          type="date"
                          className="h-12 rounded-xl bg-background font-semibold"
                          value={startDate}
                          onChange={(e) => {
                            setStartDate(e.target.value);
                            if (currentPkgObj && e.target.value) {
                              const end = safeAddDays(e.target.value, currentPkgObj.expiryDays);
                              setEndDate(safeFormatDate(end, 'yyyy-MM-dd', ''));
                            }
                          }}
                        />
                      </div>

                      <div className="space-y-2">
                        <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                          Package Price (LE) *
                        </Label>
                        <div className="relative">
                          <Input
                            type="number"
                            placeholder="0"
                            className="h-12 rounded-xl bg-background pl-10 pr-4 text-lg font-mono font-black text-emerald-600 dark:text-emerald-400"
                            value={amount}
                            onChange={(e) => {
                              setAmount(e.target.value);
                              setAllowPartialPayment(false);
                            }}
                          />
                          <DollarSign className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        </div>
                      </div>
                    </div>
                  </div>
                </DadProofStepCard>

                {/* Step 2: Instructor / Coach (Auto-shown ONLY when SGF or PT package is picked) */}
                {showCoachStep && (
                  <DadProofStepCard
                    stepNumber={2}
                    accent={isSgfPkg ? 'amber' : 'default'}
                    title={
                      isSgfPkg
                        ? 'Step 2: Choose SGF Instructor (Required) *'
                        : 'Step 2: Choose Assigned Coach (PT)'
                    }
                    subtitle={
                      isSgfPkg
                        ? 'Required for every SGF payment — showing SGF instructors only'
                        : 'Select the INZAN PT coach assigned to this package'
                    }
                    rightSlot={
                      isSgfPkg ? (
                        <Badge
                          variant="outline"
                          className="text-xs font-bold border-amber-500/50 text-amber-600 dark:text-amber-300"
                        >
                          SGF Academy Only
                        </Badge>
                      ) : undefined
                    }
                  >
                    <Select
                      value={coachName}
                      onValueChange={(v) => {
                        if (!v) return;
                        setCoachName(v);
                        if (v !== '__custom__') setCustomCoachName('');
                      }}
                    >
                      <SelectTrigger className="h-12 rounded-xl bg-background text-base font-bold">
                        <SelectValue
                          placeholder={
                            isSgfPkg
                              ? 'Click here to select SGF Instructor *'
                              : 'Click here to select INZAN Coach *'
                          }
                        />
                      </SelectTrigger>
                      <SelectContent className="rounded-2xl">
                        {coachPool.map((coach) => (
                          <SelectItem
                            key={coach.id}
                            value={coach.name}
                            className="py-2.5 text-sm font-semibold"
                          >
                            {coach.name}
                            {!isSgfPkg && coach.branch ? ` (${coach.branch})` : ''}
                          </SelectItem>
                        ))}
                        {!isSgfPkg && (
                          <SelectItem value="__custom__" className="py-2.5 text-sm">
                            Manual Entry...
                          </SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                    {!isSgfPkg && coachName === '__custom__' && (
                      <Input
                        placeholder="Enter coach name"
                        className="h-12 rounded-xl bg-background mt-2 px-4"
                        value={customCoachName}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                          setCustomCoachName(e.target.value)
                        }
                      />
                    )}
                  </DadProofStepCard>
                )}

                {/* Step 2/3: Payment & Method */}
                <DadProofStepCard
                  stepNumber={showCoachStep ? 3 : 2}
                  title={`Step ${showCoachStep ? 3 : 2}: Enter Paid Amount & Payment Method`}
                  subtitle="Tap Paid in Full or 50% Deposit, then tap Cash, Visa, or InstaPay"
                >
                  <DadProofPaymentSummaryAndMethods
                    grossAmount={Number(amount) || 0}
                    netAmount={pricingBreakdown.netAmount}
                    discountAmount={pricingBreakdown.discountAmount}
                    paidNow={pricingBreakdown.amountPaid}
                    paidInputValue={amountPaid === '' ? pricingBreakdown.netAmount : amountPaid}
                    remainingBalance={pricingBreakdown.remainingBalance}
                    onPaidNowChange={updatePosPaidNow}
                    tenders={syncedLegs}
                    onTendersChange={(nextLegs) => {
                      setPaymentTenders(nextLegs);
                      if (nextLegs[0]?.method) setMethod(nextLegs[0].method);
                      if (nextLegs.length === 2) {
                        setUseSplitTender(true);
                        setPrimaryTenderAmount(String(nextLegs[0]?.amount || 0));
                        setSecondaryMethod(nextLegs[1]?.method || 'Credit Card');
                      } else {
                        setUseSplitTender(false);
                      }
                      const firstIpn = nextLegs.find((l) => l.method === 'Instapay' && l.instapayRef)?.instapayRef;
                      setInstapayRef(firstIpn || '');
                    }}
                    installmentCount={installmentCount}
                    onInstallmentCountChange={setInstallmentCount}
                    firstInstallmentDueDate={firstInstallmentDueDate}
                    onFirstInstallmentDueDateChange={setFirstInstallmentDueDate}
                    showInstallments
                    walletBalance={walletBal}
                    sessionsLabel={
                      currentPkgObj
                        ? currentPkgObj.sessions === 0
                          ? 'Unlimited'
                          : String(currentPkgObj.sessions)
                        : undefined
                    }
                    endDateLabel={endDate ? safeFormatDate(endDate, 'dd MMM yyyy') : undefined}
                    canApplyDiscount={canApplyDiscount}
                    onConvertRemainingToDiscount={() => {
                      const totalFixedDiscount =
                        Math.round((pricingBreakdown.discountAmount + pricingBreakdown.remainingBalance) * 100) / 100;
                      setDiscountInputMode('amount');
                      setTargetFinalPrice('');
                      setDiscountType('amount');
                      setDiscountValue(String(totalFixedDiscount));
                      setAmountPaid('');
                      setAllowPartialPayment(false);
                    }}
                    paidInputId="pos-dad-paid-input"
                    extraMethodFooter={
                      <>
                        {paymentTenders.some((l) => l.method === 'Instapay') && (
                          <div className="space-y-1.5 pt-1">
                            <div className="flex items-center justify-between">
                              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                Paste InstaPay SMS or 12-Digit Ref (Optional)
                              </Label>
                              {(() => {
                                const waLink = buildWhatsAppPaymentLinkUrl({
                                  clientName: currentSelectedClient?.name || guestClientName || 'Member',
                                  clientPhone: currentSelectedClient?.phone || newClientPhone,
                                  clubName: branding?.companyName || 'Inzan Athletics',
                                  packageName: packageType || 'Membership',
                                  amount: pricingBreakdown.amountPaid || Number(amount) || 0,
                                  method: 'Instapay',
                                });
                                return waLink ? (
                                  <a
                                    href={waLink}
                                    target="whatsapp_crm"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      openWhatsAppUrl(waLink);
                                    }}
                                    className="text-xs font-bold text-emerald-600 hover:underline flex items-center gap-1"
                                  >
                                    <MessageCircle className="h-3.5 w-3.5" />
                                    Send IPA via WhatsApp
                                  </a>
                                ) : null;
                              })()}
                            </div>
                            <Input
                              placeholder="Paste InstaPay SMS or 12-digit IPN Ref..."
                              className="h-12 rounded-xl bg-background font-mono text-sm"
                              value={instapayRef}
                              onChange={(e) => {
                                const rawVal = e.target.value;
                                const parsed = validateOrExtractInstapayRef(rawVal);
                                const cleanRef = parsed.valid
                                  ? parsed.normalizedRef
                                  : rawVal.replace(/\D/g, '').slice(0, 16);
                                setInstapayRef(cleanRef);
                                setPaymentTenders((prev) =>
                                  prev.map((l) => (l.method === 'Instapay' ? { ...l, instapayRef: cleanRef } : l))
                                );
                              }}
                            />
                          </div>
                        )}

                        {paymentTenders.some((l) =>
                          (['ValU', 'Sympl', 'Souhoola'] as const).includes(l.method as any)
                        ) && (
                          <div className="p-3.5 rounded-2xl border border-purple-500/30 bg-purple-500/5 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-extrabold uppercase text-purple-600 dark:text-purple-400">
                                {method} BNPL Plan
                              </span>
                              <div className="flex gap-1">
                                {([3, 6, 9, 12] as const).map((m) => (
                                  <button
                                    key={m}
                                    type="button"
                                    onClick={() => setBnplMonths(m)}
                                    className={`px-2 py-0.5 rounded text-[11px] font-bold border cursor-pointer ${
                                      bnplMonths === m
                                        ? 'bg-purple-600 text-white border-purple-600'
                                        : 'bg-background text-muted-foreground border-border'
                                    }`}
                                  >
                                    {m}M
                                  </button>
                                ))}
                              </div>
                            </div>
                            {(() => {
                              const plan = calculateBnplSchedule(
                                pricingBreakdown.amountPaid || Number(amount) || 0,
                                method as 'ValU' | 'Sympl' | 'Souhoola',
                                bnplMonths
                              );
                              const waBnplUrl = buildWhatsAppPaymentLinkUrl({
                                clientName: currentSelectedClient?.name || guestClientName || 'Member',
                                clientPhone: currentSelectedClient?.phone || newClientPhone,
                                clubName: branding?.companyName || 'Inzan Athletics',
                                packageName: packageType || 'Membership',
                                amount: pricingBreakdown.amountPaid || Number(amount) || 0,
                                method: method as 'ValU' | 'Sympl' | 'Souhoola',
                                bnplMonths,
                              });
                              return (
                                <div className="text-xs space-y-1">
                                  <div className="flex justify-between font-mono">
                                    <span className="text-muted-foreground">Est. Monthly Installment:</span>
                                    <span className="font-bold text-purple-600 dark:text-purple-400">
                                      {plan.monthlyInstallment.toLocaleString()} EGP / mo ({plan.months} mos)
                                    </span>
                                  </div>
                                  {waBnplUrl && (
                                    <a
                                      href={waBnplUrl}
                                      target="whatsapp_crm"
                                      onClick={(e) => {
                                        e.preventDefault();
                                        openWhatsAppUrl(waBnplUrl);
                                      }}
                                      className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 hover:underline pt-1"
                                    >
                                      <MessageCircle className="h-3.5 w-3.5" />
                                      Send {method} Checkout Link via WhatsApp
                                    </a>
                                  )}
                                </div>
                              );
                            })()}
                          </div>
                        )}
                      </>
                    }
                  />
                </DadProofStepCard>

                {/* Collapsible Drawer 1: Discount or Corporate Deal */}
                <PosOptionalExtrasDrawer
                  title="Need a Discount or Corporate Deal? Click here"
                  clickHint="Click here to apply Percentage / Fixed Discount or attach Corporate Partner proof"
                  icon={<Tag className="h-5 w-5" />}
                  isActive={Boolean(
                    discountInputMode !== 'none' || discountType || discountReason === 'Corporate'
                  )}
                  badges={posDiscBadge ? [{ label: posDiscBadge, tone: 'amber' }] : []}
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-2">
                      <Select
                        value={discountInputMode}
                        disabled={!canApplyDiscount}
                        onValueChange={(v) => {
                          const mode = v as 'none' | 'percentage' | 'amount' | 'target_price';
                          setDiscountInputMode(mode);
                          setAllowPartialPayment(false);
                          if (mode === 'none') {
                            setDiscountType('');
                            setDiscountValue('');
                            setTargetFinalPrice('');
                            setDiscountedAmount('');
                            setAmountPaid('');
                            setDiscountReasonText('');
                            setDiscountReason('Standard');
                          } else if (mode === 'target_price') {
                            setDiscountType('amount');
                            setTargetFinalPrice(
                              discountType === 'amount' && discountValue !== ''
                                ? String(pricingBreakdown.netAmount)
                                : ''
                            );
                          } else {
                            setTargetFinalPrice('');
                            setDiscountType(mode);
                            if (mode === 'percentage') {
                              setDiscountValue('');
                            }
                          }
                        }}
                      >
                        <SelectTrigger className="h-12 w-[175px] rounded-xl bg-background px-4 text-sm font-bold">
                          <SelectValue placeholder="No Discount" />
                        </SelectTrigger>
                        <SelectContent className="rounded-2xl">
                          <SelectItem value="none">No Discount</SelectItem>
                          <SelectItem value="target_price">Final Price (LE)</SelectItem>
                          <SelectItem value="amount">Fixed (LE)</SelectItem>
                          <SelectItem value="percentage">Percent (%)</SelectItem>
                        </SelectContent>
                      </Select>

                      {discountInputMode === 'target_price' && (
                        <Input
                          type="number"
                          min={0}
                          max={pricingBreakdown.chargeBeforeDiscount}
                          step={0.01}
                          placeholder="Final Price e.g. 4550"
                          className="flex-1 min-w-[140px] h-12 rounded-xl bg-background px-4 text-base font-bold text-emerald-600 font-mono"
                          value={targetFinalPrice}
                          disabled={!canApplyDiscount}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setTargetFinalPrice(raw);
                            setAllowPartialPayment(false);
                            setAmountPaid('');
                            setDiscountType('amount');
                            if (raw.trim() === '') {
                              setDiscountValue('');
                              return;
                            }
                            const parsed = Number(raw);
                            if (!Number.isFinite(parsed) || parsed < 0) return;
                            const { discountAmount: dAmt } = computeFixedDiscountFromTargetPrice(
                              pricingBreakdown.chargeBeforeDiscount,
                              parsed
                            );
                            setDiscountValue(String(dAmt));
                          }}
                        />
                      )}

                      {discountInputMode === 'percentage' && (
                        <Input
                          type="number"
                          placeholder="e.g. 15 (%)"
                          className="flex-1 min-w-[120px] h-12 rounded-xl bg-background px-4 text-base font-bold text-amber-600"
                          value={discountValue}
                          disabled={!canApplyDiscount}
                          onChange={(e) => {
                            setDiscountValue(e.target.value);
                            setAllowPartialPayment(false);
                          }}
                        />
                      )}

                      {discountInputMode === 'amount' && (
                        <>
                          <Input
                            type="number"
                            placeholder="Discount e.g. 500"
                            className="flex-1 min-w-[120px] h-12 rounded-xl bg-background px-4 text-base font-bold text-amber-600"
                            value={discountValue}
                            disabled={!canApplyDiscount}
                            onChange={(e) => {
                              setDiscountValue(e.target.value);
                              setTargetFinalPrice('');
                              setAllowPartialPayment(false);
                            }}
                          />
                          <Input
                            type="number"
                            placeholder="Or Final Price e.g. 4550"
                            className="flex-1 min-w-[140px] h-12 rounded-xl bg-background px-4 text-base font-bold text-emerald-600 font-mono"
                            value={
                              targetFinalPrice ||
                              (discountValue !== '' && Number.isFinite(Number(discountValue))
                                ? String(pricingBreakdown.netAmount)
                                : '')
                            }
                            disabled={!canApplyDiscount}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setTargetFinalPrice(raw);
                              setAllowPartialPayment(false);
                              setAmountPaid('');
                              if (raw.trim() === '') {
                                setDiscountValue('');
                                return;
                              }
                              const parsed = Number(raw);
                              if (!Number.isFinite(parsed) || parsed < 0) return;
                              const { discountAmount: dAmt } = computeFixedDiscountFromTargetPrice(
                                pricingBreakdown.chargeBeforeDiscount,
                                parsed
                              );
                              setDiscountValue(String(dAmt));
                            }}
                          />
                        </>
                      )}
                    </div>

                    {discountType && (
                      <div className="space-y-3 pt-2 border-t border-border/40">
                        <div className="space-y-1.5">
                          <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                            Discount Category
                          </Label>
                          <Select value={discountReason} onValueChange={(v: any) => setDiscountReason(v)}>
                            <SelectTrigger className="h-11 rounded-xl bg-background text-xs font-bold">
                              <SelectValue placeholder="Discount Category" />
                            </SelectTrigger>
                            <SelectContent className="rounded-xl">
                              <SelectItem value="Standard">Standard / Manager Discretion</SelectItem>
                              {showCorporateDiscounts && (
                                <SelectItem value="Corporate">Corporate Partner (Proof Required)</SelectItem>
                              )}
                              <SelectItem value="Referral">Member Referral</SelectItem>
                              <SelectItem value="Promotional">Seasonal / Promotional Campaign</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>

                        {Number(discountValue) > 0 && (
                          <div className="space-y-2.5 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
                            <div className="flex items-center justify-between">
                              <Label
                                htmlFor="payment-discount-reason-text"
                                className="text-xs font-bold flex items-center gap-1.5"
                              >
                                <span>Discount Reason / Justification</span>
                                <span className="text-rose-500 font-bold text-xs">* Required</span>
                              </Label>
                              {discountReasonText.trim().length >= 3 ? (
                                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-bold">
                                  ✓ Validated
                                </span>
                              ) : (
                                <span className="text-[11px] text-rose-500 font-bold">Reason Required</span>
                              )}
                            </div>

                            <div className="flex flex-wrap gap-1.5">
                              {QUICK_DISCOUNT_REASONS.map((chip) => {
                                const text = discountReasonText.trim();
                                const isSelected =
                                  text === chip || text.startsWith(`${chip} - `) || text.startsWith(`${chip}: `);
                                return (
                                  <button
                                    key={chip}
                                    type="button"
                                    onClick={() => handleDiscountChipClick(chip)}
                                    className={`text-xs px-3 py-1.5 rounded-full border transition-all font-bold cursor-pointer ${
                                      isSelected
                                        ? 'bg-amber-500 text-white border-amber-600 shadow-xs'
                                        : 'bg-background hover:bg-muted border-border text-foreground'
                                    }`}
                                  >
                                    {chip}
                                  </button>
                                );
                              })}
                            </div>

                            <Input
                              id="payment-discount-reason-text"
                              type="text"
                              placeholder="e.g. Approved by GM for CIB employee"
                              className={`h-11 rounded-xl bg-background text-sm ${
                                !discountReasonText || discountReasonText.trim().length < 3
                                  ? 'border-rose-500/70 ring-1 ring-rose-500/30'
                                  : 'border-emerald-500/50'
                              }`}
                              value={discountReasonText}
                              onChange={(e) => setDiscountReasonText(e.target.value)}
                            />
                          </div>
                        )}

                        {discountReason === 'Corporate' && (
                          <div className="p-3.5 rounded-xl border border-primary/30 bg-primary/5 text-xs space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-primary flex items-center gap-1.5">
                                <Paperclip className="h-3.5 w-3.5" />
                                Corporate Verification Document *
                              </span>
                              {corporateProofUrl && (
                                <Badge className="bg-emerald-500 text-white text-[10px]">Proof Attached</Badge>
                              )}
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                              Upload National ID or Corporate Work Badge (Image / PDF). Required to authorize corporate pricing.
                            </p>
                            <Input
                              type="file"
                              accept=".png,.jpg,.jpeg,.pdf"
                              disabled={isUploadingCorporateProof}
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                if (!file) return;
                                const okType =
                                  /^image\/(png|jpe?g)$/.test(file.type) || file.type === 'application/pdf';
                                if (!okType || file.size > 5 * 1024 * 1024) {
                                  setAlertTitle('Invalid Document');
                                  setAlertDescription('Upload a PNG, JPG or PDF file up to 5MB.');
                                  setAlertOpen(true);
                                  e.target.value = '';
                                  return;
                                }
                                setIsUploadingCorporateProof(true);
                                try {
                                  const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '');
                                  const path = `corporate_proofs/${clientId || 'guest'}_${Date.now()}_${cleanName}`;
                                  const url = await uploadTenantAsset(path, file, {
                                    contentType: file.type,
                                    kind: 'document',
                                    fileName: file.name,
                                  });
                                  setCorporateProofUrl(url);
                                  setCorporateProofFileName(file.name);
                                } catch (err: any) {
                                  console.error('Upload proof failed:', err);
                                  setAlertTitle('Upload Failed');
                                  setAlertDescription(err?.message || 'Failed to upload document.');
                                  setAlertOpen(true);
                                } finally {
                                  setIsUploadingCorporateProof(false);
                                }
                              }}
                              className="h-10 text-xs bg-background"
                            />
                            {corporateProofFileName && (
                              <p className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                                Attached: {corporateProofFileName}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </PosOptionalExtrasDrawer>

                {/* Collapsible Drawer 2: National ID, Sales Rep, Dates & Receipt Note */}
                <PosOptionalExtrasDrawer
                  title="National ID, Sales Rep & Receipt Note"
                  clickHint="Click here to view or edit Sales Rep, Receipt #, Internal Note, National ID, or Payment Date"
                  icon={<User className="h-5 w-5" />}
                  badges={[
                    {
                      label: `Sales Rep: ${cleanSalesRepSummary}${
                        isRepLockedForForm && !isSalesManager ? ' 🔒' : ''
                      }`,
                      tone: 'primary',
                    },
                    ...(receiptNumber.trim()
                      ? [{ label: `Receipt: ${receiptNumber.trim()}`, tone: 'amber' as const }]
                      : []),
                    ...(notes.trim() ? [{ label: 'Note Added', tone: 'muted' as const }] : []),
                    ...(currentSelectedClient?.nationalId?.trim()
                      ? [{ label: 'ID on File', tone: 'emerald' as const }]
                      : []),
                  ]}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                          {t('payments.sales_person')}
                        </Label>
                        {isRepLockedForForm && !isSalesManager ? (
                          <Badge variant="outline" className="text-[10px] text-amber-500 border-amber-500/30">
                            🔒 Locked to Assigned Rep
                          </Badge>
                        ) : isSalesManager && isRepLockedForForm ? (
                          <Badge variant="outline" className="text-[10px] text-emerald-500 border-emerald-500/30">
                            Sales Manager Authority
                          </Badge>
                        ) : null}
                      </div>
                      <Select
                        value={salesName}
                        disabled={isRepFieldDisabled}
                        onValueChange={(v) => {
                          if (!v) return;
                          if (isSalesManager && salesName && salesName !== v) {
                            setPendingSalesName(v);
                            setReassignPaymentTarget({ isEdit: false, oldName: salesName, newName: v });
                            setSalesReassignConfirmOpen(true);
                          } else {
                            setSalesName(v);
                          }
                        }}
                      >
                        <SelectTrigger className="h-12 rounded-xl bg-background font-semibold disabled:opacity-60 disabled:cursor-not-allowed">
                          <SelectValue placeholder="For commission" />
                        </SelectTrigger>
                        <SelectContent className="rounded-2xl">
                          {uniqueSalesNames.map((name: string) => (
                            <SelectItem key={name} value={name}>
                              {name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                        {t('payments.receipt_no')} (Optional)
                      </Label>
                      <Input
                        placeholder="Optional receipt / invoice #"
                        className="h-12 rounded-xl bg-background"
                        value={receiptNumber}
                        onChange={(e) => setReceiptNumber(e.target.value)}
                      />
                    </div>

                    <div className="space-y-1.5 sm:col-span-2">
                      <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                        {t('payments.internal_notes')} (Optional)
                      </Label>
                      <Input
                        placeholder="Add descriptive notes for this transaction..."
                        className="h-12 rounded-xl bg-background"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                      />
                    </div>

                    {clientId && clientId !== 'WALK-IN-GUEST' && !currentSelectedClient?.nationalId?.trim() && (
                      <div className="sm:col-span-2 p-3.5 rounded-xl border border-border bg-muted/30 text-xs space-y-2">
                        <div className="flex items-center justify-between gap-2 font-bold text-foreground">
                          <span>Optional: Add National ID / Passport to Member Profile</span>
                          <span className="text-[11px] text-muted-foreground font-normal">
                            Not required to complete payment
                          </span>
                        </div>
                        <div className="flex gap-2">
                          <Input
                            placeholder="Egyptian National ID (14 digits) or Passport..."
                            value={inlineNationalId}
                            onChange={(e) => setInlineNationalId(e.target.value)}
                            className="h-11 text-sm bg-background"
                          />
                          <Button
                            size="sm"
                            type="button"
                            variant="outline"
                            disabled={!inlineNationalId.trim() || isSavingNationalId}
                            onClick={async () => {
                              if (clientId && inlineNationalId.trim()) {
                                setIsSavingNationalId(true);
                                try {
                                  await updateClient(clientId, { nationalId: inlineNationalId.trim() });
                                  setAlertTitle('Saved');
                                  setAlertDescription('National ID saved to member profile.');
                                  setAlertOpen(true);
                                } finally {
                                  setIsSavingNationalId(false);
                                }
                              }
                            }}
                            className="h-11 px-4 text-xs font-bold shrink-0 rounded-xl"
                          >
                            {isSavingNationalId ? 'Saving...' : 'Save ID'}
                          </Button>
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                        {t('payments.payment_date')}
                      </Label>
                      <Input
                        type="date"
                        className="h-12 rounded-xl bg-background"
                        value={paymentDate}
                        max={format(new Date(), 'yyyy-MM-dd')}
                        onChange={(e) => setPaymentDate(e.target.value)}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                        {t('payments.end_date')}
                      </Label>
                      <Input
                        type="date"
                        className="h-12 rounded-xl bg-background"
                        value={endDate}
                        onChange={(e) => setEndDate(e.target.value)}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                        Accounting Category
                      </Label>
                      <Select
                        value={paymentCategory}
                        onValueChange={(v) => {
                          if (!v) return;
                          setOverridePaymentCategory(true);
                          setPaymentCategory(v as PaymentCategory);
                        }}
                      >
                        <SelectTrigger className="h-12 rounded-xl bg-background">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="rounded-2xl">
                          {PAYMENT_CATEGORIES.map((cat) => (
                            <SelectItem key={cat} value={cat}>
                              {cat}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                        {t('payments.recorded_by')}
                      </Label>
                      <Select value={recordedById} onValueChange={(v) => v && setRecordedById(v)}>
                        <SelectTrigger className="h-12 rounded-xl bg-background">
                          <SelectValue placeholder="Staff member">
                            {adminUsers.find((u) => u.id === recordedById)?.name || undefined}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent className="rounded-2xl">
                          {adminUsers.map((u) => (
                            <SelectItem key={u.id} value={u.id}>
                              {u.name || u.email}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </PosOptionalExtrasDrawer>
              </div>
            );
          })() : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-6 md:gap-x-8 gap-y-5 md:gap-y-6">
            <div className="md:col-span-2 lg:col-span-3 bg-primary/5 border border-primary/20 rounded-2xl p-4 text-xs text-muted-foreground flex items-start gap-3">
              <Receipt className="h-5 w-5 text-primary shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold text-foreground text-sm">Payment &amp; Entitlement Transaction Integrity</div>
                <div>Selecting a package and recording payment executes an atomic transaction that registers the financial receipt, updates the member package status, and creates the exact service entitlement for booking. Partial payments preserve remaining balances, while Inzan members require a valid Egyptian mobile number before completion (National ID is optional).</div>
              </div>
            </div>

            <div className="space-y-3 lg:col-span-2">
              <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('payments.table.client')}</Label>
              <div className="relative" ref={clientDropdownRef}>
                <div className="relative">
                  <Search className="absolute left-5 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground pointer-events-none" />
                  <Input
                    className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 border-input dark:border-white/10 shadow-xs pl-14 pr-11 text-lg focus-visible:ring-primary"
                    placeholder="Type Member ID (e.g. 821), Name, or Phone..."
                    value={clientSearch}
                    onChange={e => {
                      setClientSearch(e.target.value);
                      setClientDropdownOpen(true);
                      if (!e.target.value) setClientId('');
                    }}
                    onFocus={() => setClientDropdownOpen(true)}
                    onKeyDown={(e) => {
                      if (!clientDropdownOpen || isCreatingNew || matchedDropdownClients.length === 0) {
                        if (e.key === 'Escape') setClientDropdownOpen(false);
                        return;
                      }
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setActiveClientIndex((i) => Math.min(i + 1, matchedDropdownClients.length - 1));
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setActiveClientIndex((i) => Math.max(i - 1, 0));
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        const chosen = matchedDropdownClients[activeClientIndex] || matchedDropdownClients[0];
                        if (chosen) handleSelectPickerClient(chosen.client);
                      } else if (e.key === 'Escape') {
                        setClientDropdownOpen(false);
                      }
                    }}
                  />
                  {clientSearch && (
                    <button
                      type="button"
                      aria-label="Clear selected client"
                      onClick={() => {
                        setClientSearch('');
                        setClientId('');
                        setIsWalkInGuest(false);
                        setGuestClientName('');
                        setClientDropdownOpen(true);
                      }}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                {clientDropdownOpen && (
                  <div className="absolute z-50 mt-1 w-full rounded-2xl border border-border dark:border-white/10 bg-popover shadow-2xl overflow-hidden">
                    {isCreatingNew ? (
                      <div className="p-5 space-y-3">
                        <p className="text-sm font-bold flex items-center gap-2"><UserPlus className="h-4 w-4 text-primary" />{t('members.add_member')}</p>
                        <Input
                          placeholder={`${t('leads.table.name')} *`}
                          className="h-10 rounded-xl text-sm bg-background dark:bg-background/60"
                          value={newClientName}
                          onChange={e => setNewClientName(e.target.value)}
                          autoFocus
                        />
                        <Input
                          placeholder={`${t('leads.table.phone')} *`}
                          className="h-10 rounded-xl text-sm bg-background dark:bg-background/60"
                          value={newClientPhone}
                          onChange={e => setNewClientPhone(e.target.value)}
                        />
                        <select
                          className="flex h-10 w-full rounded-xl border border-input bg-background dark:bg-background/60 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                          value={newClientBranch}
                          onChange={e => setNewClientBranch(e.target.value)}
                        >
                          <option value="">{t('leads.branch')}</option>
                          {branches.map(b => <option key={b} value={b}>{b}</option>)}
                        </select>
                        <select
                          className="flex h-10 w-full rounded-xl border border-input bg-background dark:bg-background/60 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                          value={newClientGender}
                          onChange={e => setNewClientGender(e.target.value as any)}
                        >
                          <option value="Male">Male</option>
                          <option value="Female">Female</option>
                          <option value="Other">Other</option>
                          <option value="Prefer not to say">Prefer not to say</option>
                        </select>
                        <select
                          className="flex h-10 w-full rounded-xl border border-input bg-background dark:bg-background/60 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                          value={newClientCategory}
                          onChange={e => setNewClientCategory(e.target.value as any)}
                        >
                          {MEMBER_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>{cat}</option>
                          ))}
                        </select>
                        {isInzan && (
                          <Input
                            placeholder="National ID or Passport (Optional)"
                            className="h-10 rounded-xl text-sm bg-background dark:bg-background/60"
                            value={newClientNationalId}
                            onChange={e => setNewClientNationalId(e.target.value)}
                          />
                        )}
                        <label className="flex items-center gap-2 cursor-pointer text-xs text-muted-foreground">
                          <Checkbox checked={newClientLinked} onCheckedChange={c => setNewClientLinked(!!c)} />
                          {t('members.linked_family_account')}
                        </label>
                        <div className="flex gap-2 pt-1">
                          <Button size="sm" variant="outline" className="flex-1 rounded-xl" onMouseDown={() => { setIsCreatingNew(false); }}>{t('common.cancel')}</Button>
                          <Button size="sm" className="flex-1 rounded-xl font-bold" onMouseDown={handleCreateNewClient} disabled={!newClientName.trim() || !newClientPhone.trim()}>
                            {t('common.create_and_select')}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="w-full text-left px-5 py-3 hover:bg-primary/10 transition-colors flex items-center gap-3 border-b border-border dark:border-white/10"
                          onMouseDown={() => { setIsCreatingNew(true); }}
                        >
                          <UserPlus className="h-4 w-4 text-primary shrink-0" />
                          <span className="text-sm font-semibold text-primary">{t('members.add_member')} — {t('common.create_and_select')}</span>
                        </button>
                        {clientSearch.trim().length > 0 && (
                          <button
                            type="button"
                            className="w-full text-left px-5 py-3 hover:bg-emerald-500/10 transition-colors flex items-center gap-3 border-b border-border dark:border-white/10"
                            onMouseDown={() => {
                              setClientId('WALK-IN-GUEST');
                              setGuestClientName(clientSearch.trim());
                              setIsWalkInGuest(true);
                              setClientSearch(clientSearch.trim());
                              if (!paymentBranch) setPaymentBranch(currentUser?.branch || (branches.length > 0 ? branches[0] : '') || '');
                              setClientDropdownOpen(false);
                            }}
                          >
                            <User className="h-4 w-4 text-emerald-500 shrink-0" />
                            <span className="text-sm font-semibold text-emerald-600 dark:text-emerald-500">
                              {(t('payments.record_as_guest') || 'Record as Walk-in / Drop Session Guest')}: "{clientSearch.trim()}"
                            </span>
                          </button>
                        )}
                        {searchingRemoteClients && (
                          <div className="px-5 py-1.5 text-[11px] text-muted-foreground border-b border-border dark:border-white/10 bg-muted/40">
                            Checking member archive for exact ID match…
                          </div>
                        )}
                        <div className="max-h-[280px] overflow-y-auto custom-scrollbar divide-y divide-border/50 dark:divide-white/5">
                          {matchedDropdownClients.length === 0 ? (
                            <div className="px-5 py-4 text-sm text-muted-foreground text-center">{t('members.no_members')}</div>
                          ) : (
                            matchedDropdownClients.map(({ client, exact, matchReason }, idx) => {
                              const isHighlighted = idx === activeClientIndex;
                              const isExactIdMatch = exact && matchReason.toLowerCase().includes('id');
                              return (
                                <button
                                  key={client.id}
                                  type="button"
                                  className={`w-full text-left px-5 py-3 transition-colors flex items-center justify-between gap-3 ${
                                    isHighlighted
                                      ? 'bg-primary/10 dark:bg-primary/15'
                                      : 'hover:bg-muted/60'
                                  }`}
                                  onMouseDown={() => handleSelectPickerClient(client)}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span className="font-semibold text-sm text-foreground truncate">{client.name}</span>
                                      {client.memberId && (
                                        <span className={`text-[11px] font-mono px-1.5 py-0.5 rounded border ${
                                          isExactIdMatch
                                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40 font-bold'
                                            : 'bg-muted text-foreground/80 border-border'
                                        }`}>
                                          #{client.memberId}
                                        </span>
                                      )}
                                      {isExactIdMatch && (
                                        <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                                          Exact ID
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-xs text-muted-foreground mt-0.5">
                                      {[client.phone, client.branch, client.status && client.status !== 'Active' ? client.status : null].filter(Boolean).join(' · ')}
                                    </div>
                                  </div>
                                  {client.status === 'Expired' && (
                                    <Badge variant="outline" className="text-[10px] shrink-0 border-amber-500/40 text-amber-600 dark:text-amber-400">
                                      Expired
                                    </Badge>
                                  )}
                                </button>
                              );
                            })
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
                {isInzan && clientId && clientId !== 'WALK-IN-GUEST' && (() => {
                  const curClient = findClientById(clientId);
                  if (curClient?.nationalId?.trim()) return null;
                  return (
                    <div className="p-3 rounded-xl border border-border bg-muted/30 text-xs space-y-2 mt-2">
                      <div className="flex items-center justify-between gap-2 font-semibold text-foreground">
                        <span>Optional: Add National ID / Passport</span>
                        <span className="text-[10px] text-muted-foreground font-normal">Not required to complete payment</span>
                      </div>
                      <div className="flex gap-2">
                        <Input
                          placeholder="Egyptian National ID (14 digits) or Passport (Optional)..."
                          value={inlineNationalId}
                          onChange={e => setInlineNationalId(e.target.value)}
                          className="h-9 text-xs bg-background text-foreground"
                        />
                        <Button
                          size="sm"
                          type="button"
                          variant="outline"
                          disabled={!inlineNationalId.trim() || isSavingNationalId}
                          onClick={async () => {
                            if (clientId && inlineNationalId.trim()) {
                              setIsSavingNationalId(true);
                              try {
                                await updateClient(clientId, { nationalId: inlineNationalId.trim() });
                                setAlertTitle('Saved');
                                setAlertDescription('National ID saved to member profile.');
                                setAlertOpen(true);
                              } finally {
                                setIsSavingNationalId(false);
                              }
                            }
                          }}
                          className="h-9 text-xs font-bold shrink-0"
                        >
                          {isSavingNationalId ? 'Saving...' : 'Save ID'}
                        </Button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>

            <div className="space-y-3">
              <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('payments.payment_date')}</Label>
              <Input
                type="date"
                className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 focus-visible:ring-primary border-input dark:border-white/10 shadow-xs transition-all px-5 text-lg"
                value={paymentDate}
                max={format(new Date(), 'yyyy-MM-dd')}
                onChange={(e) => setPaymentDate(e.target.value)}
              />
            </div>

            <div className="space-y-3">
              <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('payments.start_date')}</Label>
              <Input
                type="date"
                className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 focus-visible:ring-primary border-input dark:border-white/10 shadow-xs transition-all px-5 text-lg"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  const pkg = packages.find(p => p.name === packageType);
                  if (pkg && e.target.value) {
                    const end = safeAddDays(e.target.value, pkg.expiryDays);
                    setEndDate(safeFormatDate(end, 'yyyy-MM-dd', ''));
                  }
                }}
              />
            </div>

            <div className="space-y-3">
              <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('payments.end_date')}</Label>
              <Input
                type="date"
                className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 focus-visible:ring-primary border-input dark:border-white/10 shadow-xs transition-all px-5 text-lg"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>

            <div className="space-y-3">
              <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('payments.amount')}</Label>
              <div className="relative">
                <Input 
                  type="number" 
                  placeholder="0.00" 
                  className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 focus-visible:ring-primary border-input dark:border-white/10 shadow-xs transition-all pl-12 pr-5 text-lg font-bold text-green-600"
                  value={amount} 
                  onChange={(e) => { setAmount(e.target.value); setAllowPartialPayment(false); }} 
                />
                <DollarSign className="absolute left-5 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground" />
              </div>
            </div>

            <div className="space-y-3">
              <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('payments.discount')}</Label>
              <div className="flex flex-wrap gap-2">
                <Select value={discountInputMode} disabled={!canApplyDiscount} onValueChange={(v) => {
                  const mode = v as 'none' | 'percentage' | 'amount' | 'target_price';
                  setDiscountInputMode(mode);
                  setAllowPartialPayment(false);
                  if (mode === 'none') {
                    setDiscountType('');
                    setDiscountValue('');
                    setTargetFinalPrice('');
                    setDiscountedAmount('');
                    setAmountPaid('');
                    setDiscountReasonText('');
                    setDiscountReason('Standard');
                  } else if (mode === 'target_price') {
                    setDiscountType('amount');
                    setTargetFinalPrice(discountType === 'amount' && discountValue !== '' ? String(pricingBreakdown.netAmount) : '');
                  } else {
                    setTargetFinalPrice('');
                    setDiscountType(mode);
                    if (mode === 'percentage') {
                      setDiscountValue('');
                    }
                  }
                }}>
                  <SelectTrigger className="h-12 md:h-14 w-[145px] md:w-[175px] rounded-xl md:rounded-2xl bg-background dark:bg-background/50 border-input dark:border-white/10 shadow-xs px-4 text-sm font-medium">
                    <SelectValue placeholder="No Discount" />
                  </SelectTrigger>
                  <SelectContent className="rounded-2xl border border-border dark:border-white/10 shadow-2xl">
                    <SelectItem value="none" className="rounded-xl py-3 px-4 italic">No Discount</SelectItem>
                    <SelectItem value="target_price" className="rounded-xl py-3 px-4">Final Price (LE)</SelectItem>
                    <SelectItem value="amount" className="rounded-xl py-3 px-4">Fixed (LE)</SelectItem>
                    <SelectItem value="percentage" className="rounded-xl py-3 px-4">Percent (%)</SelectItem>
                  </SelectContent>
                </Select>
                {discountInputMode === 'target_price' && (
                  <div className="relative flex-1 min-w-[140px]">
                    <Input
                      type="number"
                      min={0}
                      max={pricingBreakdown.chargeBeforeDiscount}
                      step={0.01}
                      placeholder="Final Price e.g. 4550"
                      className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 focus-visible:ring-primary border-input dark:border-white/10 shadow-xs transition-all px-5 text-lg font-bold text-emerald-600 dark:text-emerald-500 font-mono"
                      value={targetFinalPrice}
                      disabled={!canApplyDiscount}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setTargetFinalPrice(raw);
                        setAllowPartialPayment(false);
                        setAmountPaid('');
                        setDiscountType('amount');
                        if (raw.trim() === '') {
                          setDiscountValue('');
                          return;
                        }
                        const parsed = Number(raw);
                        if (!Number.isFinite(parsed) || parsed < 0) return;
                        const { discountAmount } = computeFixedDiscountFromTargetPrice(
                          pricingBreakdown.chargeBeforeDiscount,
                          parsed
                        );
                        setDiscountValue(String(discountAmount));
                      }}
                    />
                  </div>
                )}
                {discountInputMode === 'percentage' && (
                  <div className="relative flex-1 min-w-[120px]">
                    <Input
                      type="number"
                      placeholder="e.g. 15"
                      className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 focus-visible:ring-primary border-input dark:border-white/10 shadow-xs transition-all px-5 text-lg font-bold text-amber-600 dark:text-amber-500"
                      value={discountValue}
                      disabled={!canApplyDiscount}
                      onChange={(e) => { setDiscountValue(e.target.value); setAllowPartialPayment(false); }}
                    />
                  </div>
                )}
                {discountInputMode === 'amount' && (
                  <>
                    <div className="relative flex-1 min-w-[120px]">
                      <Input
                        type="number"
                        placeholder="Discount e.g. 500"
                        className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 focus-visible:ring-primary border-input dark:border-white/10 shadow-xs transition-all px-5 text-lg font-bold text-amber-600 dark:text-amber-500"
                        value={discountValue}
                        disabled={!canApplyDiscount}
                        onChange={(e) => {
                          setDiscountValue(e.target.value);
                          setTargetFinalPrice('');
                          setAllowPartialPayment(false);
                        }}
                      />
                    </div>
                    <div className="relative flex-1 min-w-[140px]">
                      <Input
                        type="number"
                        placeholder="Or Final Price e.g. 4550"
                        className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 focus-visible:ring-primary border-input dark:border-white/10 shadow-xs transition-all px-5 text-lg font-bold text-emerald-600 dark:text-emerald-500 font-mono"
                        value={
                          targetFinalPrice ||
                          (discountValue !== '' && Number.isFinite(Number(discountValue))
                            ? String(pricingBreakdown.netAmount)
                            : '')
                        }
                        disabled={!canApplyDiscount}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setTargetFinalPrice(raw);
                          setAllowPartialPayment(false);
                          setAmountPaid('');
                          if (raw.trim() === '') {
                            setDiscountValue('');
                            return;
                          }
                          const parsed = Number(raw);
                          if (!Number.isFinite(parsed) || parsed < 0) return;
                          const { discountAmount } = computeFixedDiscountFromTargetPrice(
                            pricingBreakdown.chargeBeforeDiscount,
                            parsed
                          );
                          setDiscountValue(String(discountAmount));
                        }}
                      />
                    </div>
                  </>
                )}
              </div>
              {discountedAmount && (
                <div className="text-xs space-y-1 ml-1">
                  <p className="font-semibold text-emerald-600 dark:text-emerald-500">Net Due: {Number(discountedAmount).toLocaleString()} LE</p>
                  {pricingBreakdown.discountAmount > 0 && (
                    <p className="text-rose-500 font-semibold">
                      Auto-Discount: -{pricingBreakdown.discountAmount.toLocaleString()} LE
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground ml-1">Amount Paid Now (LE)</Label>
                <Input
                  type="number"
                  placeholder={pricingBreakdown.netAmount.toFixed(2)}
                  className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 focus-visible:ring-primary border-input dark:border-white/10 shadow-xs transition-all px-5 text-lg font-bold font-mono"
                  value={amountPaid}
                  onChange={(e) => { setAmountPaid(e.target.value); setAllowPartialPayment(false); }}
                />
                {amountPaid && pricingBreakdown.remainingBalance > 0 && (
                  <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 space-y-2.5 mt-2">
                    <div className="flex items-center justify-between text-xs font-bold text-amber-800 dark:text-amber-300">
                      <span>Difference detected: {formatCurrencyAmount(pricingBreakdown.remainingBalance)} less than Net Due</span>
                      <span>{formatCurrencyAmount(pricingBreakdown.remainingBalance)}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {canApplyDiscount && (
                        <button
                          type="button"
                          onClick={() => {
                            const totalFixedDiscount = Math.round((pricingBreakdown.discountAmount + pricingBreakdown.remainingBalance) * 100) / 100;
                            setDiscountInputMode('amount');
                            setTargetFinalPrice('');
                            setDiscountType('amount');
                            setDiscountValue(String(totalFixedDiscount));
                            setAmountPaid('');
                            setAllowPartialPayment(false);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-extrabold shadow-xs transition-colors cursor-pointer"
                        >
                          Apply {formatCurrencyAmount(pricingBreakdown.remainingBalance)} as Discount
                        </button>
                      )}
                      <label className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={allowPartialPayment}
                          onChange={(e) => setAllowPartialPayment(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-amber-500 accent-amber-600"
                        />
                        <span>Record {formatCurrencyAmount(pricingBreakdown.remainingBalance)} as Unpaid Debt (Partial Payment)</span>
                      </label>
                    </div>
                    {!allowPartialPayment && (
                      <p className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                        * Choose either &ldquo;Apply as Discount&rdquo; or check Partial Payment before saving.
                      </p>
                    )}
                    <div className="grid grid-cols-2 gap-2 pt-1 border-t border-amber-500/20">
                      <div>
                        <Label className="text-[10px] font-bold uppercase text-muted-foreground">Split Installments</Label>
                        <select
                          value={installmentCount}
                          onChange={(e) => setInstallmentCount(Number(e.target.value))}
                          className="w-full h-8 rounded-lg bg-background border px-2 text-xs font-bold"
                        >
                          <option value={1}>1 Installment</option>
                          <option value={2}>2 Even Installments</option>
                          <option value={3}>3 Even Installments</option>
                          <option value={4}>4 Even Installments</option>
                          <option value={5}>5 Even Installments</option>
                          <option value={6}>6 Even Installments</option>
                          <option value={9}>9 Even Installments</option>
                          <option value={12}>12 Even Installments</option>
                        </select>
                      </div>
                      <div>
                        <Label className="text-[10px] font-bold uppercase text-muted-foreground">1st Due Date</Label>
                        <Input
                          type="date"
                          value={firstInstallmentDueDate}
                          onChange={(e) => setFirstInstallmentDueDate(e.target.value)}
                          className="h-8 text-xs bg-background px-2"
                        />
                      </div>
                    </div>
                    <div className="space-y-1 pt-1 border-t border-amber-500/20 text-[11px] font-mono">
                      {splitInstallmentsEvenly(
                        pricingBreakdown.remainingBalance,
                        installmentCount,
                        firstInstallmentDueDate || format(addDays(new Date(), 30), 'yyyy-MM-dd'),
                        30
                      ).map((inst, idx) => (
                        <div key={inst.index} className="flex justify-between">
                          <span>Installment #{idx + 1} ({inst.dueDate}):</span>
                          <span className="font-bold">{inst.amount.toLocaleString()} LE</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {discountType && (
                <div className="space-y-3 pt-2 border-t border-border/30">
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Discount Category</Label>
                    <Select value={discountReason} onValueChange={(v: any) => setDiscountReason(v)}>
                      <SelectTrigger className="h-10 rounded-xl bg-background dark:bg-background/50 border-input dark:border-white/10 text-xs font-medium">
                        <SelectValue placeholder="Discount Category" />
                      </SelectTrigger>
                      <SelectContent className="rounded-xl border border-border dark:border-white/10 shadow-2xl">
                        <SelectItem value="Standard">Standard / Manager Discretion</SelectItem>
                        {showCorporateDiscounts && (
                          <SelectItem value="Corporate">Corporate Partner (Proof Required)</SelectItem>
                        )}
                        <SelectItem value="Referral">Member Referral</SelectItem>
                        <SelectItem value="Promotional">Seasonal / Promotional Campaign</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {Number(discountValue) > 0 && (
                    <div className="space-y-2.5 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
                      <div className="flex items-center justify-between">
                        <Label htmlFor="payment-discount-reason-text" className="text-xs font-semibold flex items-center gap-1.5">
                          <span>Discount Reason / Justification</span>
                          <span className="text-rose-500 font-bold text-xs">* Required</span>
                        </Label>
                        {discountReasonText.trim().length >= 3 ? (
                          <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                            ✓ Validated
                          </span>
                        ) : (
                          <span className="text-[10px] text-rose-500 font-semibold">
                            Reason Required
                          </span>
                        )}
                      </div>

                      <div className="space-y-1">
                        <span className="text-[10px] uppercase font-bold tracking-wider text-muted-foreground block">Quick Select:</span>
                        <div className="flex flex-wrap gap-1.5">
                          {QUICK_DISCOUNT_REASONS.map((chip) => {
                            const text = discountReasonText.trim();
                            const isSelected = text === chip || text.startsWith(`${chip} - `) || text.startsWith(`${chip}: `);
                            return (
                              <button
                                key={chip}
                                type="button"
                                onClick={() => handleDiscountChipClick(chip)}
                                className={`text-[11px] px-2.5 py-1 rounded-full border transition-all font-medium cursor-pointer ${
                                  isSelected
                                    ? 'bg-amber-500 text-white border-amber-600 shadow-sm font-semibold'
                                    : 'bg-background/90 hover:bg-muted border-border/70 text-foreground/80 hover:text-foreground'
                                }`}
                              >
                                {chip}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <Input
                          id="payment-discount-reason-text"
                          type="text"
                          placeholder="e.g. Approved by GM for CIB employee"
                          className={`h-10 rounded-xl bg-background/90 text-xs ${
                            !discountReasonText || discountReasonText.trim().length < 3
                              ? 'border-rose-500/70 ring-1 ring-rose-500/30'
                              : 'border-emerald-500/50'
                          }`}
                          value={discountReasonText}
                          onChange={(e) => setDiscountReasonText(e.target.value)}
                        />
                        {(!discountReasonText || discountReasonText.trim().length < 3) && (
                          <p className="text-[11px] font-medium text-rose-500">
                            * Discount reason is mandatory when applying a discount (minimum 3 characters).
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {discountReason === 'Corporate' && (
                    <div className="p-3 rounded-xl border border-primary/30 bg-primary/5 text-xs space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-primary flex items-center gap-1.5">
                          <Paperclip className="h-3.5 w-3.5" />
                          Corporate Verification Document *
                        </span>
                        {corporateProofUrl && (
                          <Badge className="bg-emerald-500 text-white text-[10px]">Proof Attached</Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Upload National ID or Corporate Work Badge (Image / PDF). Required to authorize corporate pricing.
                      </p>
                      <Input
                        type="file"
                        accept=".png,.jpg,.jpeg,.pdf"
                        disabled={isUploadingCorporateProof}
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const okType = /^image\/(png|jpe?g)$/.test(file.type) || file.type === 'application/pdf';
                          if (!okType || file.size > 5 * 1024 * 1024) {
                            setAlertTitle('Invalid Document');
                            setAlertDescription('Upload a PNG, JPG or PDF file up to 5MB.');
                            setAlertOpen(true);
                            e.target.value = '';
                            return;
                          }
                          setIsUploadingCorporateProof(true);
                          try {
                            const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '');
                            const path = `corporate_proofs/${clientId || 'guest'}_${Date.now()}_${cleanName}`;
                            const url = await uploadTenantAsset(path, file, {
                              contentType: file.type,
                              kind: 'document',
                              fileName: file.name,
                            });
                            setCorporateProofUrl(url);
                            setCorporateProofFileName(file.name);
                          } catch (err: any) {
                            console.error('Upload proof failed:', err);
                            setAlertTitle('Upload Failed');
                            setAlertDescription(err?.message || 'Failed to upload document.');
                            setAlertOpen(true);
                          } finally {
                            setIsUploadingCorporateProof(false);
                          }
                        }}
                        className="h-9 text-xs bg-background"
                      />
                      {corporateProofFileName && (
                        <p className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                          Attached: {corporateProofFileName}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-3">
              {showTenderBreakdown ? (() => {
                const selClientObj = clientId && !isWalkInGuest ? findClientById(clientId) : undefined;
                const walletBal = Number((selClientObj as any)?.walletBalance || 0);
                const syncedLegs: PaymentTenderLeg[] =
                  paymentTenders.length >= 2
                    ? paymentTenders
                    : [
                        {
                          method: (paymentTenders[0]?.method || method) as Payment['method'],
                          amount: pricingBreakdown.amountPaid,
                          ...(paymentTenders[0]?.instapayRef || instapayRef
                            ? { instapayRef: paymentTenders[0]?.instapayRef || instapayRef }
                            : {}),
                        },
                      ];
                return (
                  <SplitTenderBuilder
                    totalDue={pricingBreakdown.netAmount}
                    paidNow={pricingBreakdown.amountPaid}
                    onPaidNowChange={(nextPaid) => {
                      if (nextPaid < pricingBreakdown.netAmount) {
                        setAllowPartialPayment(true);
                        setAmountPaid(String(nextPaid));
                      } else {
                        setAllowPartialPayment(false);
                        setAmountPaid('');
                      }
                    }}
                    tenders={syncedLegs}
                    onTendersChange={(nextLegs) => {
                      setPaymentTenders(nextLegs);
                      if (nextLegs[0]?.method) setMethod(nextLegs[0].method);
                      if (nextLegs.length === 2) {
                        setUseSplitTender(true);
                        setPrimaryTenderAmount(String(nextLegs[0]?.amount || 0));
                        setSecondaryMethod(nextLegs[1]?.method || 'Credit Card');
                      } else {
                        setUseSplitTender(false);
                      }
                      const firstIpn = nextLegs.find((l) => l.method === 'Instapay' && l.instapayRef)?.instapayRef;
                      setInstapayRef(firstIpn || '');
                    }}
                    showInstallments={false}
                    walletBalance={walletBal}
                  />
                );
              })() : (
                <div className="space-y-2">
                  <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">
                    {t('payments.payment_method')}
                  </Label>
                  <select
                    className="flex h-12 w-full rounded-xl border border-input bg-background px-3.5 py-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-ring"
                    value={method}
                    onChange={(e) => {
                      const nextMethod = e.target.value as Payment['method'];
                      setMethod(nextMethod);
                      setUseSplitTender(false);
                      setPaymentTenders([{ method: nextMethod, amount: pricingBreakdown.amountPaid }]);
                    }}
                  >
                    <option value="Cash">{t('dashboard.cash')}</option>
                    <option value="Credit Card">{t('dashboard.visa')}</option>
                    <option value="Instapay">{t('dashboard.instapay')}</option>
                    <option value="Bank Transfer">{t('common.bank_transfer')}</option>
                    <option value="Other">{t('common.other')}</option>
                  </select>
                </div>
              )}
            </div>

            {paymentTenders.some((l) => l.method === 'Instapay') && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">
                    {t('payments.instapay_ref')} / Paste SMS
                  </Label>
                  {(() => {
                    const selClient = findClientById(clientId);
                    const waLink = buildWhatsAppPaymentLinkUrl({
                      clientName: selClient?.name || guestClientName || 'Member',
                      clientPhone: selClient?.phone || newClientPhone,
                      clubName: branding?.companyName || 'Mitrixo Gym',
                      packageName: packageType || 'Membership',
                      amount: pricingBreakdown.amountPaid || Number(amount) || 0,
                      method: 'Instapay',
                    });
                    return waLink ? (
                      <a
                        href={waLink}
                        target="whatsapp_crm"
                        onClick={(e) => {
                          e.preventDefault();
                          openWhatsAppUrl(waLink);
                        }}
                        className="text-[11px] font-bold text-emerald-600 hover:underline flex items-center gap-1"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        Send IPA via WhatsApp
                      </a>
                    ) : null;
                  })()}
                </div>
                <Input 
                  placeholder="Paste InstaPay SMS or 12-digit IPN Ref..." 
                  className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 focus-visible:ring-primary border-input dark:border-white/10 shadow-xs transition-all px-5 text-base font-mono"
                  value={instapayRef} 
                  onChange={(e) => {
                    const rawVal = e.target.value;
                    const parsed = validateOrExtractInstapayRef(rawVal);
                    const cleanRef = parsed.valid ? parsed.normalizedRef : rawVal.replace(/\D/g, '').slice(0, 16);
                    setInstapayRef(cleanRef);
                    setPaymentTenders((prev) =>
                      prev.map((l) => (l.method === 'Instapay' ? { ...l, instapayRef: cleanRef } : l))
                    );
                  }} 
                />
              </div>
            )}

            {paymentTenders.some((l) => (['ValU', 'Sympl', 'Souhoola'] as const).includes(l.method as any)) && (
              <div className="p-3.5 rounded-2xl border border-purple-500/30 bg-purple-500/5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold uppercase text-purple-600 dark:text-purple-400">
                    {method} BNPL Plan
                  </span>
                  <div className="flex gap-1">
                    {([3, 6, 9, 12] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setBnplMonths(m)}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                          bnplMonths === m
                            ? 'bg-purple-600 text-white border-purple-600'
                            : 'bg-background text-muted-foreground border-border'
                        }`}
                      >
                        {m}M
                      </button>
                    ))}
                  </div>
                </div>
                {(() => {
                  const plan = calculateBnplSchedule(
                    pricingBreakdown.amountPaid || Number(amount) || 0,
                    method as 'ValU' | 'Sympl' | 'Souhoola',
                    bnplMonths
                  );
                  const selClient = findClientById(clientId);
                  const waBnplUrl = buildWhatsAppPaymentLinkUrl({
                    clientName: selClient?.name || guestClientName || 'Member',
                    clientPhone: selClient?.phone || newClientPhone,
                    clubName: branding?.companyName || 'Mitrixo Gym',
                    packageName: packageType || 'Membership',
                    amount: pricingBreakdown.amountPaid || Number(amount) || 0,
                    method: method as 'ValU' | 'Sympl' | 'Souhoola',
                    bnplMonths,
                  });
                  return (
                    <div className="text-xs space-y-1">
                      <div className="flex justify-between font-mono">
                        <span className="text-muted-foreground">Est. Monthly Installment:</span>
                        <span className="font-bold text-purple-600 dark:text-purple-400">
                          {plan.monthlyInstallment.toLocaleString()} EGP / mo ({plan.months} mos)
                        </span>
                      </div>
                      {waBnplUrl && (
                        <a
                          href={waBnplUrl}
                          target="whatsapp_crm"
                          onClick={(e) => {
                            e.preventDefault();
                            openWhatsAppUrl(waBnplUrl);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 hover:underline pt-1"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          Send {method} Checkout Link via WhatsApp
                        </a>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            <div className="space-y-3">
              <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('payments.receipt_no')}</Label>
              <div className="relative">
                <Receipt className="absolute left-5 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground" />
                <Input 
                  placeholder="Optional receipt / invoice number" 
                  className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 focus-visible:ring-primary border-input dark:border-white/10 shadow-xs transition-all pl-14 pr-5 text-lg"
                  value={receiptNumber} 
                  onChange={(e) => setReceiptNumber(e.target.value)} 
                />
              </div>
            </div>

            {!(isInzan || branches.length <= 1) && (
              <div className="space-y-3">
                <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('leads.branch') || 'Branch'}</Label>
                <Select 
                  value={paymentBranch || (branches.length > 0 ? branches[0] : '')} 
                  onValueChange={(v) => v && setPaymentBranch(v)}
                >
                  <SelectTrigger className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 border-input dark:border-white/10 shadow-xs px-5 text-lg">
                    <SelectValue placeholder={t('leads.branch') || 'Select Branch'} />
                  </SelectTrigger>
                  <SelectContent className="rounded-2xl border border-border dark:border-white/10 shadow-2xl">
                    {branches.map(b => (
                      <SelectItem key={b} value={b} className="rounded-xl py-3 px-4">{b}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="col-span-full space-y-3">
              {(() => {
                const currentSelectedClient = clientId ? findClientById(clientId) || null : null;
                return (
                  <>
                    <CascadingPackageSelector
                      packages={visiblePackages}
                      selectedPackageName={packageType}
                      initialCategory={currentSelectedClient?.memberCategory || currentSelectedClient?.category || (isCreatingNew ? newClientCategory : 'Adults')}
                      initialBranch={paymentBranch || currentSelectedClient?.branch || (isCreatingNew ? newClientBranch : 'All Branches')}
                      branches={branches}
                      onCategoryChange={handleCascadeCategoryChange}
                      onBranchChange={handleCascadeBranchChange}
                      onPackageSelect={handleCascadePackageSelect}
                    />
                    {(() => {
                      if (!isInzan) return null;
                      const currentPkg = packages.find(p => p.name === packageType);
                      const eligibility = (!isWalkInGuest && currentSelectedClient && currentPkg)
                        ? validateMembershipEligibility(currentSelectedClient, currentPkg)
                        : { allowed: true, reason: '' };
                      if (eligibility.allowed) return null;
                      return (
                        <div className="mt-3 p-3 bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 rounded-2xl text-xs flex items-center gap-2">
                          <ShieldAlert className="h-4 w-4 shrink-0 text-rose-500" />
                          <span><strong>Primary Membership Required:</strong> {eligibility.reason}</span>
                        </div>
                      );
                    })()}
                  </>
                );
              })()}
            </div>

            {packageType === 'Custom' && (
              <div className="space-y-3">
                <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('payments.custom_package_name')}</Label>
                <Input 
                  placeholder="e.g., 5 S GT Adults" 
                  className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 focus-visible:ring-primary border-input dark:border-white/10 shadow-xs transition-all px-5 text-lg"
                  value={customPackage} 
                  onChange={(e) => setCustomPackage(e.target.value)} 
                />
              </div>
            )}

            {isInzan && packageType && packageType !== 'Custom' && !overridePaymentCategory ? (
              <div className="space-y-2">
                <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">Accounting Category</Label>
                <div className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-muted/40 dark:bg-background/50 border border-border dark:border-white/10 px-4 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Badge variant="outline" className="text-xs font-bold bg-primary/10 text-primary border-primary/25 shrink-0">
                      {paymentCategory}
                    </Badge>
                    <span className="text-xs text-muted-foreground truncate">Auto-linked from package</span>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setOverridePaymentCategory(true)}
                    className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground shrink-0"
                  >
                    Change
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">Category</Label>
                  {isInzan && packageType && packageType !== 'Custom' && (
                    <button
                      type="button"
                      onClick={() => {
                        const selectedPkg = packages.find(p => p.name === packageType);
                        if (selectedPkg) setPaymentCategory(resolvePaymentCategory(selectedPkg.name, selectedPkg.category));
                        setOverridePaymentCategory(false);
                      }}
                      className="text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                    >
                      Use auto-linked
                    </button>
                  )}
                </div>
                <Select value={paymentCategory} onValueChange={(v) => v && setPaymentCategory(v as PaymentCategory)}>
                  <SelectTrigger className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 border-input dark:border-white/10 shadow-xs px-5 text-lg">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-2xl border border-border dark:border-white/10 shadow-2xl">
                    {PAYMENT_CATEGORIES.map(cat => (
                      <SelectItem key={cat} value={cat} className="rounded-xl py-3 px-4">{cat}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {paymentCategory === 'PT' && (
              <div className="space-y-3">
                <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('payments.coach')}</Label>
                <Select value={coachName} onValueChange={(v) => { if(!v) return; setCoachName(v); if (v !== '__custom__') setCustomCoachName(''); }}>
                  <SelectTrigger className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 border-input dark:border-white/10 shadow-xs px-5 text-lg">
                    <SelectValue placeholder={t('payments.coach')} />
                  </SelectTrigger>
                  <SelectContent className="rounded-2xl border border-border dark:border-white/10 shadow-2xl">
                    {coaches.filter(c => c.active).map(coach => (
                      <SelectItem key={coach.id} value={coach.name} className="rounded-xl py-3 px-4">{coach.name}</SelectItem>
                    ))}
                    <SelectItem value="__custom__" className="rounded-xl py-3 px-4">Manual Entry...</SelectItem>
                  </SelectContent>
                </Select>
                {coachName === '__custom__' && (
                  <Input
                    placeholder="Enter coach name"
                    className="h-12 rounded-xl bg-background dark:bg-background/50 border-input dark:border-white/10 mt-2 px-4 shadow-xs"
                    value={customCoachName}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCustomCoachName(e.target.value)}
                  />
                )}
              </div>
            )}

            {(() => {
              const selectedClientForForm = (!isWalkInGuest && clientId) ? findClientById(clientId) || null : null;
              const isRepLockedForForm = isInzan && Boolean(selectedClientForForm?.assignedTo || selectedClientForForm?.salesRep);
              const isRepFieldDisabled = isRepLockedForForm && !isSalesManager;

              return (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('payments.sales_person')}</Label>
                    {isInzan && isRepLockedForForm && !isSalesManager ? (
                      <Badge variant="outline" className="text-[10px] text-amber-500 border-amber-500/30">
                        🔒 Locked to Assigned Rep
                      </Badge>
                    ) : isInzan && isSalesManager && isRepLockedForForm ? (
                      <Badge variant="outline" className="text-[10px] text-emerald-500 border-emerald-500/30">
                        Sales Manager Authority
                      </Badge>
                    ) : null}
                  </div>
                  <Select
                    value={salesName}
                    disabled={isRepFieldDisabled}
                    onValueChange={(v) => {
                      if (!v) return;
                      if (isInzan && isSalesManager && salesName && salesName !== v) {
                        setPendingSalesName(v);
                        setReassignPaymentTarget({ isEdit: false, oldName: salesName, newName: v });
                        setSalesReassignConfirmOpen(true);
                      } else {
                        setSalesName(v);
                      }
                    }}
                  >
                    <SelectTrigger className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 border-input dark:border-white/10 shadow-xs px-5 text-lg disabled:opacity-60 disabled:cursor-not-allowed">
                      <SelectValue placeholder="For commission" />
                    </SelectTrigger>
                    <SelectContent className="rounded-2xl border border-border dark:border-white/10 shadow-2xl">
                      {uniqueSalesNames.map((name: string) => (
                        <SelectItem key={name} value={name} className="rounded-xl py-3 px-4">{name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {isInzan && isRepLockedForForm && !isSalesManager && (
                    <p className="text-[10px] text-muted-foreground ml-1">
                      Member is permanently locked to their assigned sales representative. Only the Sales Manager can reassign this member.
                    </p>
                  )}
                </div>
              );
            })()}

            <div className="space-y-3">
              <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('payments.recorded_by')}</Label>
              <Select value={recordedById} onValueChange={v => v && setRecordedById(v)}>
                <SelectTrigger className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 border-input dark:border-white/10 shadow-xs px-5 text-lg">
                  <SelectValue placeholder="Staff member">
                     {adminUsers.find(u => u.id === recordedById)?.name || undefined}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent className="rounded-2xl border border-border dark:border-white/10 shadow-2xl">
                  {adminUsers.map(u => (
                    <SelectItem key={u.id} value={u.id} className="rounded-xl py-3 px-4">{u.name || u.email}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-3 lg:col-span-3">
              <Label className="text-sm font-bold uppercase tracking-widest text-muted-foreground ml-1">{t('payments.internal_notes')}</Label>
              <Input
                placeholder="Add descriptive notes for this transaction..."
                className="h-12 md:h-14 rounded-xl md:rounded-2xl bg-background dark:bg-background/50 focus-visible:ring-primary border-input dark:border-white/10 shadow-xs transition-all px-5 text-lg"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>
          )}

          {inzanGateIssues.length > 0 && (
            <div className="mt-6 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-400">
              <p className="font-bold flex items-center gap-2"><ShieldAlert className="h-4 w-4" /> Complete member verification before payment:</p>
              <ul className="mt-1 list-disc pl-6 text-xs space-y-0.5">
                {inzanGateIssues.map(issue => <li key={issue}>{issue}</li>)}
              </ul>
            </div>
          )}

          {(() => {
            const modalDupMatches = checkDuplicatePayment(
              {
                clientId: clientId === 'WALK-IN-GUEST' || isWalkInGuest ? undefined : clientId,
                clientName: guestClientName || clientSearch,
                amount: Number(amountPaid) || Number(discountedAmount) || Number(amount) || 0,
                date: paymentDate,
                packageType: packageType === 'Custom' ? customPackage : packageType,
                instapayRef,
                receiptSerial: receiptNumber.trim() || undefined,
              },
              payments
            );
            if (modalDupMatches.length === 0) return null;
            return (
              <DuplicateEntryWarning
                className="mt-5"
                matches={modalDupMatches}
                overrideMode="payment_reason"
                overrideReason={paymentDupOverrideReason}
                onOverrideReasonChange={setPaymentDupOverrideReason}
                overrideNote={paymentDupOverrideNote}
                onOverrideNoteChange={setPaymentDupOverrideNote}
                onOpenExisting={(m) => {
                  const found = payments.find((px) => px.id === m.id);
                  if (found?.clientId && found.clientId !== 'WALK-IN-GUEST') {
                    setIsNewPaymentOpen(false);
                    setActiveTab('clients');
                    setActiveClientId(found.clientId);
                  }
                }}
              />
            );
          })()}

          <ActionProgressBar
            active={isSubmittingPayment}
            label={submittingPaymentLabel}
            sublabel="Please wait — do not click confirm twice…"
            className="mt-6"
          />

          <div className={`mt-8 flex flex-wrap gap-3 ${isInzan ? 'max-w-4xl mx-auto' : ''}`}>
            <Button 
              variant="outline" 
              disabled={isSubmittingPayment}
              className="h-14 px-6 md:px-10 rounded-2xl text-base font-bold border-border dark:border-white/10 hover:bg-muted/50 transition-all"
              onClick={() => setIsNewPaymentOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button 
              onClick={handleAddPayment} 
              disabled={inzanGateIssues.length > 0 || isUploadingCorporateProof || isSubmittingPayment}
              className={`flex-1 h-14 rounded-2xl text-base md:text-lg font-extrabold shadow-xl transition-all ${
                isInzan
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-600/25'
                  : 'shadow-primary/30 hover:shadow-primary/50'
              }`}
            >
              {isSubmittingPayment
                ? 'Processing Transaction…'
                : isInzan
                  ? 'Complete & Record Payment'
                  : t('payments.complete_transaction')}
            </Button>
          </div>
        </div>
        </div>
        </div>
      )}

      <div className="space-y-4">
        <div className={isInzan ? 'rounded-2xl border border-border/80 bg-card p-5 sm:p-6 flex flex-wrap justify-between items-center gap-4' : 'flex flex-wrap justify-between items-center gap-3'}>
        <div>
          {isInzan && (
            <p className="inzan-eyebrow text-muted-foreground mb-1">[ INZAN ATHLETICS · PAYMENTS ]</p>
          )}
          <h2 className={isInzan ? 'inzan-display text-xl sm:text-2xl tracking-tight' : 'text-2xl font-bold tracking-tight'}>
            {t('payments.title')}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant={showPaymentSheet ? 'default' : 'outline'}
            onClick={() => setShowPaymentSheet((v) => !v)}
            className={
              isInzan
                ? 'h-12 px-5 rounded-2xl text-sm gap-2 font-bold'
                : 'gap-1.5 font-bold border-emerald-500/40'
            }
            title="Toggle Daily & Monthly Sales Payment Sheet (Cash/Visa/Instapay, Source/Gender/Age, VAT & Commission)"
          >
            <Receipt className="h-4 w-4" />
            {showPaymentSheet ? 'Back to Ledger' : 'Sales Payment Sheet'}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              const { csv } = generateEgyptianEtaTaxCsv(filteredPayments, clients);
              const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `ETA_VAT_Report_${format(new Date(), 'yyyy-MM-dd')}.csv`;
              a.click();
              URL.revokeObjectURL(url);
            }}
            className={
              isInzan
                ? 'h-11 px-4 rounded-xl text-xs sm:text-sm gap-1.5 font-bold'
                : 'gap-1.5 font-semibold border-emerald-500/30 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10'
            }
            title="Export Egyptian Tax Authority (ETA 14% VAT) CSV for Filtered Payments"
          >
            <Download className="h-4 w-4" />
            Export ETA 14% VAT CSV
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setIsShiftHandoverOpen(true)}
            className={
              isInzan
                ? 'h-11 px-4 rounded-xl text-xs sm:text-sm gap-1.5 font-bold'
                : 'gap-1.5 font-semibold border-primary/30 hover:bg-primary/5'
            }
            title="Reconcile Cash Drawer, Visa Terminal Batch & InstaPay for Shift Handover"
          >
            <Clock className={isInzan ? 'h-4 w-4' : 'h-4 w-4 text-primary'} />
            Shift Handover
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={printCashierShiftZReport}
            className={
              isInzan
                ? 'h-11 px-4 rounded-xl text-xs sm:text-sm gap-1.5 font-bold'
                : 'gap-1.5 font-semibold border-primary/30 hover:bg-primary/5'
            }
            title="Print 80mm Thermal Cashier Shift Z-Report (Cash + Card + Instapay totals)"
          >
            <Receipt className={isInzan ? 'h-4 w-4' : 'h-4 w-4 text-primary'} />
            Shift Z-Report (80mm)
          </Button>
          {isInzan ? (
            <Button
              type="button"
              onClick={() => setIsNewPaymentOpen(true)}
              className="h-12 px-6 rounded-2xl text-sm gap-2 font-extrabold shadow-sm bg-foreground text-background hover:opacity-90"
            >
              <Plus className="h-4 w-4" />
              {t('payments.record_payment')}
            </Button>
          ) : (
            <Button
              type="button"
              onClick={() => setIsNewPaymentOpen(true)}
              className="gap-2 font-bold shadow-md shadow-primary/20"
            >
              <Plus className="h-4 w-4" /> {t('payments.record_payment')}
            </Button>
          )}
        </div>
      </div>

      {showPaymentSheet ? (
        <SalesPaymentSheetPanel
          payments={
            (isRep || isStrictlyScopedSalesRep(currentUser, previewRole)) && currentUser
              ? filterPaymentsToUser(payments, currentUser)
              : payments
          }
          clients={allClients || clients}
          users={users}
          branches={branches}
          currentUser={currentUser}
          currencySymbol={branding?.currencySymbol || 'LE'}
          onReassignPaymentRep={async (paymentId, newRep) => {
            await updatePayment(paymentId, {
              sales_rep_id: newRep.id,
              salesName: newRep.name,
              salesRep: newRep.id,
            } as Partial<Payment>);
          }}
        />
      ) : (
      <>
      {(() => {
        const activeAdvCount = [
          filterPackage !== 'All',
          filterCoach !== 'All',
          filterSalesName !== 'All',
          Boolean(filterDateFrom),
          Boolean(filterDateTo),
          Boolean(filterShowOnlyHeld),
        ].filter(Boolean).length;

        return (
          <div className="mb-5 bg-card p-3 sm:p-4 rounded-xl border shadow-sm space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder={t('payments.filters.search')}
                  className="pl-9 h-10 bg-muted/30 border-border/50 focus-visible:ring-1 text-sm"
                  value={searchTerm}
                  onFocus={() => clearHeaderSearch()}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <select
                aria-label={t('payments.filters.method')}
                className="flex h-10 w-[135px] sm:w-[155px] items-center justify-between rounded-md bg-muted/30 border border-border/50 px-2.5 py-1.5 text-xs sm:text-sm font-medium focus:outline-none focus:ring-1 focus:ring-ring"
                value={filterMethod}
                onChange={(e) => setFilterMethod(e.target.value)}
              >
                <option value="All">{t('common.all_methods')}</option>
                <option value="Cash">{t('dashboard.cash')}</option>
                <option value="Credit Card">{t('dashboard.visa')}</option>
                <option value="Instapay">{t('dashboard.instapay')}</option>
                {showTenderBreakdown && (
                  <>
                    <option value="ValU">ValU</option>
                    <option value="Sympl">Sympl</option>
                    <option value="Souhoola">Souhoola</option>
                    <option value="Fawry">Fawry</option>
                  </>
                )}
                <option value="Bank Transfer">{t('common.bank_transfer')}</option>
                <option value="Other">{t('common.other')}</option>
              </select>

              {!(isInzan || branches.length <= 1) && (
                <select
                  aria-label={t('payments.filters.branch')}
                  className="flex h-10 w-[135px] sm:w-[155px] items-center justify-between rounded-md bg-muted/30 border border-border/50 px-2.5 py-1.5 text-xs sm:text-sm font-medium focus:outline-none focus:ring-1 focus:ring-ring"
                  value={filterBranch}
                  onChange={(e) => setFilterBranch(e.target.value)}
                >
                  <option value="All">{t('dashboard.all_branches')}</option>
                  {branches.map(b => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              )}

              <select
                aria-label={t('payments.filters.sort_by')}
                className="flex h-10 w-[145px] sm:w-[170px] items-center justify-between rounded-md bg-muted/30 border border-border/50 px-2.5 py-1.5 text-xs sm:text-sm font-medium focus:outline-none focus:ring-1 focus:ring-ring"
                value={`${sortConfig.key}-${sortConfig.direction}`}
                onChange={(e) => {
                  const [key, direction] = e.target.value.split('-');
                  setSortConfig({ key: key as keyof Payment, direction: direction as 'asc' | 'desc' });
                }}
              >
                <option value="date-desc">{t('payments.filters.sort_options.newest_first')}</option>
                <option value="date-asc">{t('payments.filters.sort_options.oldest_first')}</option>
                <option value="amount-desc">{t('payments.filters.sort_options.amount_high_low')}</option>
                <option value="amount-asc">{t('payments.filters.sort_options.amount_low_high')}</option>
              </select>

              <Button
                type="button"
                variant={showAdvancedFilters || activeAdvCount > 0 ? 'default' : 'outline'}
                size="sm"
                className="h-10 gap-1.5 px-3 text-xs font-semibold shrink-0"
                onClick={() => setShowAdvancedFilters(prev => !prev)}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Filters & Dates</span>
                {activeAdvCount > 0 && (
                  <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-background/20 px-1 text-[10px] font-bold">
                    {activeAdvCount}
                  </span>
                )}
              </Button>

              {!historicalPaymentsLoaded && canUseServerPaymentsD1 && (
                <Button
                  type="button"
                  variant={serverArchiveMode ? 'default' : 'outline'}
                  size="sm"
                  className="h-10 px-3 text-xs font-semibold shrink-0"
                  onClick={() => {
                    setServerArchiveMode((prev) => !prev);
                    setCurrentPage(1);
                  }}
                >
                  {loadingServerPayments
                    ? 'Loading Archive Page...'
                    : serverArchiveMode
                      ? 'Showing All-Time Archive (Fast)'
                      : 'Browse All-Time Archive'}
                </Button>
              )}

              {!historicalPaymentsLoaded && fetchHistoricalPayments && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loadingHistoricalPayments}
                  className="h-10 px-3 text-xs font-semibold shrink-0"
                  onClick={() => fetchHistoricalPayments()}
                >
                  {loadingHistoricalPayments ? 'Loading Older...' : 'Load Older Payments'}
                </Button>
              )}
            </div>

            {(showAdvancedFilters || activeAdvCount > 0) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 pt-3 border-t border-border/50">
                <div className="space-y-1">
                  <Label className="text-[11px] font-semibold text-muted-foreground ml-1">{t('payments.filters.package')}</Label>
                  <select
                    className="flex h-9 w-full items-center justify-between rounded-md bg-muted/30 border border-border/50 px-2.5 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                    value={filterPackage}
                    onChange={(e) => setFilterPackage(e.target.value)}
                  >
                    <option value="All">{t('common.all_packages')}</option>
                    {uniquePackageNames.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <Label className="text-[11px] font-semibold text-muted-foreground ml-1">{t('payments.filters.pt_coach')}</Label>
                  <select
                    className="flex h-9 w-full items-center justify-between rounded-md bg-muted/30 border border-border/50 px-2.5 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                    value={filterCoach}
                    onChange={(e) => setFilterCoach(e.target.value)}
                  >
                    <option value="All">{t('common.all_coaches')}</option>
                    {uniqueCoachNames.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <Label className="text-[11px] font-semibold text-muted-foreground ml-1">{t('payments.filters.sales_person')}</Label>
                  <select
                    className="flex h-9 w-full items-center justify-between rounded-md bg-muted/30 border border-border/50 px-2.5 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                    value={filterSalesName}
                    onChange={(e) => setFilterSalesName(e.target.value)}
                  >
                    <option value="All">{t('dashboard.all_reps')}</option>
                    {uniqueSalesNames.map((name: string) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <Label className="text-[11px] font-semibold text-muted-foreground ml-1">{t('payments.filters.from_date')}</Label>
                  <Input
                    type="date"
                    className="flex h-9 w-full rounded-md bg-muted/30 border border-border/50 px-2.5 py-1 text-xs focus-visible:ring-1"
                    value={filterDateFrom}
                    onChange={(e) => setFilterDateFrom(e.target.value)}
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-[11px] font-semibold text-muted-foreground ml-1">{t('payments.filters.to_date')}</Label>
                  <Input
                    type="date"
                    className="flex h-9 w-full rounded-md bg-muted/30 border border-border/50 px-2.5 py-1 text-xs focus-visible:ring-1"
                    value={filterDateTo}
                    onChange={(e) => setFilterDateTo(e.target.value)}
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-[11px] font-semibold text-muted-foreground ml-1">Flagged Duplicates</Label>
                  <select
                    className="flex h-9 w-full items-center justify-between rounded-md bg-muted/30 border border-border/50 px-2.5 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                    value={filterDuplicatesMode}
                    onChange={(e) => setFilterDuplicatesMode(e.target.value as 'exclude' | 'only' | 'all')}
                  >
                    <option value="exclude">Exclude Duplicates (Clean)</option>
                    <option value="only">Flagged Duplicates Only</option>
                    <option value="all">Show All (Totals Exclude Dups)</option>
                  </select>
                </div>

                <div className="flex flex-col justify-end gap-1.5">
                  <div className="flex flex-wrap items-center gap-2 h-9">
                    <Checkbox
                      id="filterHeld"
                      checked={filterShowOnlyHeld}
                      onCheckedChange={(checked) => setFilterShowOnlyHeld(checked as boolean)}
                    />
                    <Label htmlFor="filterHeld" className="text-xs font-semibold text-muted-foreground cursor-pointer">
                      {t('payments.filters.show_only_held')}
                    </Label>
                    <button
                      type="button"
                      onClick={() => setFilterIncompleteOnly((v) => !v)}
                      className={`px-2 py-1 rounded-full text-[10px] font-bold border transition-colors ${
                        filterIncompleteOnly
                          ? 'bg-destructive text-destructive-foreground border-destructive'
                          : 'bg-background text-destructive border-destructive/40 hover:bg-destructive/10'
                      }`}
                    >
                      Incomplete Only
                    </button>
                    {activeAdvCount > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-[11px] text-muted-foreground hover:text-foreground ml-auto"
                        onClick={() => {
                          setFilterPackage('All');
                          setFilterCoach('All');
                          setFilterSalesName('All');
                          setFilterDateFrom('');
                          setFilterDateTo('');
                          setFilterShowOnlyHeld(false);
                          setFilterDuplicatesMode('exclude');
                          setFilterIncompleteOnly(false);
                        }}
                      >
                        Reset
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* ── PT Coach Earnings (visible only when there are PT payments in the current view) ── */}
      {coachEarnings.length > 0 && (
        <Card className="border-primary/20 bg-primary/5">
          <CardHeader className="pb-3 pt-4 px-5">
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-primary" />
              {t('payments.coach_earnings.title')}
              <span className="text-xs font-normal text-muted-foreground ml-1">
                — {t('payments.coach_earnings.based_on_filters')} ({filteredPayments.filter(p => p.coachName).length} {t('payments.coach_earnings.pt_payments')})
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="px-5 pb-4">
            <div className="flex flex-wrap gap-3">
              {coachEarnings.map(([coach, total]) => (
                <div
                  key={coach}
                  className="flex items-center gap-3 bg-background border border-border rounded-xl px-4 py-2.5 shadow-sm hover:border-primary/40 transition-colors cursor-pointer"
                  onClick={() => setFilterCoach(filterCoach === coach ? 'All' : coach)}
                  title={filterCoach === coach ? 'Click to clear coach filter' : `Click to filter by ${coach}`}
                >
                  <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                    <span className="text-xs font-bold text-primary">
                      {coach.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()}
                    </span>
                  </div>
                  <div>
                    <div className={`text-sm font-semibold leading-tight ${filterCoach === coach ? 'text-primary' : ''}`}>{coach}</div>
                    <div className="text-xs text-green-600 font-bold">{total.toLocaleString()} {t('payments.currency_le')}</div>
                  </div>
                  {filterCoach === coach && (
                    <Badge className="text-[10px] bg-primary/10 text-primary border-none ml-1">{t('common.selected')}</Badge>
                  )}
                </div>
              ))}
              {/* Grand total PT revenue */}
              <div className="flex items-center gap-3 bg-primary/10 border border-primary/30 rounded-xl px-4 py-2.5 shadow-sm ml-auto">
                <div>
                  <div className="text-xs text-muted-foreground font-medium">{t('payments.coach_earnings.total_pt_revenue')}</div>
                  <div className="text-base font-extrabold text-primary">
                    {coachEarnings.reduce((sum, [, v]) => sum + v, 0).toLocaleString()} {t('payments.currency_le')}
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {useServerPagedPaymentsD1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/5 px-3.5 py-2 text-xs">
          <div className="flex items-center gap-2 font-medium">
            <Badge variant="secondary" className="text-[10px] font-bold">Fast D1 Server Archive</Badge>
            <span>
              Showing page {serverPaymentsPage?.page ?? currentPage} of {serverPaymentsPage?.totalPages ?? 1} ({(serverPaymentsPage?.total ?? 0).toLocaleString()} matching historical payments · Total Collected: {(serverPaymentsPage?.totalCollected ?? 0).toLocaleString()} {t('payments.currency_le')})
            </span>
          </div>
          {serverArchiveMode && (
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setServerArchiveMode(false)}>
              Back to 30d Live Shift View
            </Button>
          )}
        </div>
      )}

      {/* ── Dedicated Cash / Credit / InstaPay Filtered Totals Strip ── */}
      {showTenderBreakdown && (
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
            <Banknote className="h-3.5 w-3.5" /> Cash
          </div>
          <div className="text-base sm:text-lg font-black tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
            {tenderTotals.cash.toLocaleString()} {t('payments.currency_le')}
          </div>
        </div>
        <div className="rounded-xl border border-sky-500/25 bg-sky-500/5 px-3.5 py-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300 flex items-center gap-1">
            <CreditCard className="h-3.5 w-3.5" /> Credit / Visa
          </div>
          <div className="text-base sm:text-lg font-black tabular-nums text-sky-600 dark:text-sky-400 mt-0.5">
            {tenderTotals.card.toLocaleString()} {t('payments.currency_le')}
          </div>
        </div>
        <div className="rounded-xl border border-purple-500/25 bg-purple-500/5 px-3.5 py-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-purple-700 dark:text-purple-300 flex items-center gap-1">
            <Smartphone className="h-3.5 w-3.5" /> InstaPay
          </div>
          <div className="text-base sm:text-lg font-black tabular-nums text-purple-600 dark:text-purple-400 mt-0.5">
            {tenderTotals.instapay.toLocaleString()} {t('payments.currency_le')}
          </div>
        </div>
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 px-3.5 py-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300 flex items-center gap-1">
            <DollarSign className="h-3.5 w-3.5" /> Other / Wallet / BNPL
          </div>
          <div className="text-base sm:text-lg font-black tabular-nums text-amber-600 dark:text-amber-400 mt-0.5">
            {tenderTotals.other.toLocaleString()} {t('payments.currency_le')}
          </div>
        </div>
        <div className="col-span-2 lg:col-span-1 rounded-xl border border-primary/25 bg-primary/5 px-3.5 py-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Collected Total ({tenderTotals.count})
          </div>
          <div className="text-base sm:text-lg font-black tabular-nums text-primary mt-0.5">
            {tenderTotals.total.toLocaleString()} {t('payments.currency_le')}
          </div>
        </div>
      </div>
      )}

      <Card className="overflow-hidden">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">{t('payments.table.date')}</TableHead>
                  <TableHead>{t('payments.table.client')} & {t('payments.table.package')}</TableHead>
                  <TableHead className="hidden xl:table-cell">Target Coach</TableHead>
                  <TableHead>{t('payments.table.amount')}</TableHead>
                  {showTenderBreakdown && (
                    <>
                      <TableHead className="hidden 2xl:table-cell text-right text-emerald-700 dark:text-emerald-300">Cash</TableHead>
                      <TableHead className="hidden 2xl:table-cell text-right text-sky-700 dark:text-sky-300">Credit / Visa</TableHead>
                      <TableHead className="hidden 2xl:table-cell text-right text-purple-700 dark:text-purple-300">InstaPay</TableHead>
                    </>
                  )}
                  <TableHead className="hidden md:table-cell">
                    {showTenderBreakdown ? 'Branch & Method Details' : `${t('payments.table.method')} & ${t('payments.table.branch')}`}
                  </TableHead>
                  <TableHead className="hidden lg:table-cell">{t('payments.table.sales_member')}</TableHead>
                  <TableHead className="sticky right-0 z-10 bg-card/95 backdrop-blur text-right pr-4 w-[108px] shadow-[-2px_0_4px_-2px_rgba(0,0,0,0.2)]">{t('payments.table.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedPayments.length > 0 ? (
                  paginatedPayments.map(payment => {
                    const client = resolvePaymentClient(payment);
                    const isGuestPayment = (payment as any).isGuest || payment.clientId === 'WALK-IN-GUEST' || !!(payment.guestName || (payment as any).guest_name);
                    const clientDisplayName =
                      client?.name ||
                      payment.clientName ||
                      payment.client_name ||
                      payment.guestName ||
                      (payment as any).guest_name ||
                      (t('payments.table.unknown_client') || 'Walk-in Guest');
                    const recordedByUser = payment.recordedBy ? userByIdMap.get(payment.recordedBy) : undefined;
                    const salesRepUser = !recordedByUser && payment.sales_rep_id ? userByIdMap.get(payment.sales_rep_id) : undefined;
                    const recordedByLabel = recordedByUser?.name
                      || (payment as any).recordedByName
                      || (payment.recordedBy ? resolveUserDisplay(payment.recordedBy, users, payment.recordedBy) : '')
                      || salesRepUser?.name
                      || (payment as any).sales_rep_name
                      || '—';
                    const editEligibility = isPaymentEditableByStaff(payment, currentUser, can('payments.edit'));
                    const isPaymentRepLocked = isInzan && Boolean(client?.assignedTo || client?.salesRep || payment.sales_rep_id || payment.salesName);
                    const resolvedBranchLabel = resolvePaymentBranch(payment, client) !== 'Unknown' ? resolvePaymentBranch(payment, client) : t('leads.tabs.unassigned');

                    return (
                      <TableRow key={payment.id} className="group hover:bg-muted/40 transition-colors">
                        {/* Column 1: Date, Time & Receipt # */}
                        <TableCell className="pl-4 py-3 text-xs sm:text-sm whitespace-nowrap align-top">
                          <div className="flex flex-col gap-0.5">
                            {payment.date || payment.created_at ? (() => {
                              const dateDisplay = formatCairoDateTime(payment.date || payment.created_at);
                              const timeSource = formatCairoDateTime(payment.created_at || payment.date);
                              const datePart = dateDisplay.includes(',') ? dateDisplay.split(',')[0]!.trim() : dateDisplay;
                              const timePart = timeSource.includes(',') ? timeSource.split(',').slice(1).join(',').trim() : '';
                              return (
                                <>
                                  <div className="font-semibold text-foreground">
                                    {datePart}
                                  </div>
                                  {timePart && (
                                    <div className="text-[10px] text-muted-foreground">
                                      {timePart}
                                    </div>
                                  )}
                                </>
                              );
                            })() : (
                              <span className="text-muted-foreground">—</span>
                            )}
                            {payment.receiptSerial && (
                              <span className="font-mono text-[10px] text-muted-foreground bg-muted/50 px-1.5 py-0.5 rounded w-fit mt-0.5">
                                #{payment.receiptSerial}
                              </span>
                            )}
                          </div>
                        </TableCell>

                        {/* Column 2: Client Name + Package + Coach */}
                        <TableCell className="py-3 font-medium text-xs sm:text-sm align-top">
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {client ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveTab('clients');
                                    setActiveClientId(client.id);
                                  }}
                                  className="text-primary hover:underline font-bold text-xs sm:text-sm text-left"
                                >
                                  {client.name}
                                </button>
                              ) : (
                                <div className="flex items-center gap-1.5">
                                  <span className="font-bold text-xs sm:text-sm text-foreground">{clientDisplayName}</span>
                                  {isGuestPayment && (
                                    <Badge variant="outline" className="text-[9px] px-1.5 py-0 text-muted-foreground border-border/60 font-medium">
                                      {t('payments.table.walk_in_tag') || 'Guest'}
                                    </Badge>
                                  )}
                                </div>
                              )}
                              {payment.isOnHold && (
                                <Badge className="bg-yellow-500 hover:bg-yellow-600 text-white text-[10px] px-1.5 py-0" title={payment.holdReason || t('payments.hold')}>
                                  {t('payments.hold')}
                                </Badge>
                              )}
                            </div>

                            {/* Package & Coach stacked cleanly right under Client Name */}
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant="outline" className="text-[10px] font-semibold bg-muted/30 max-w-[240px] whitespace-normal text-left leading-tight">
                                {payment.packageType || '—'}
                              </Badge>
                              {payment.linkedEntitlementId && (
                                <Badge variant="secondary" className="bg-purple-100 text-purple-700 hover:bg-purple-200 border-purple-200 text-[9px] px-1 h-4 shadow-none" title="Linked to Entitlement">
                                  Entitled
                                </Badge>
                              )}
                              {isExcludedDuplicatePayment(payment as any) && (
                                <Badge variant="outline" className="border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[9px] px-1.5 h-4" title={(payment as any).duplicateReason || 'Flagged duplicate excluded from totals'}>
                                  Flagged Duplicate
                                </Badge>
                              )}
                              {(() => {
                                const inc = evaluatePaymentIncomplete(payment, { isInzan });
                                if (inc.complete) return null;
                                return (
                                  <Badge variant="destructive" className="text-[9px] px-1.5 h-4" title={`Incomplete: ${inc.missingFields.join(', ')}`}>
                                    Incomplete
                                  </Badge>
                                );
                              })()}
                              {(() => {
                                const isSgfRow = isInzan && /\b(sgf|mma|boxing|kick[\s-]?box|muay|muythai|bjj|jiu[\s-]?jitsu|wing\s*chun|grappling|martial)\b/i.test(`${payment.packageType || ''} ${(payment as any).package_category_type || ''} ${(payment as any).academyScope || ''}`);
                                const rawInst = (payment as any).instructorName || payment.coachName || '';
                                if (!isPlaceholderInstructorName(rawInst)) {
                                  return (
                                    <span className="text-[10px] text-muted-foreground">
                                      • {t('payments.coach')}: <strong className="text-foreground/80">{rawInst}</strong>
                                    </span>
                                  );
                                }
                                if (isSgfRow) {
                                  return (
                                    <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[9px] px-1.5 h-4">
                                      Unattributed
                                    </Badge>
                                  );
                                }
                                return null;
                              })()}
                            </div>

                            {/* Compact Mobile Tender Summary (visible on < sm phones where Cash/Visa/IPN columns hide) */}
                            {showTenderBreakdown && (() => {
                              const mobCols = getPaymentTenderColumns(payment);
                              return (
                                <div className="flex sm:hidden flex-wrap items-center gap-1 text-[10px] font-bold">
                                  {mobCols.cash > 0 && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                                      Cash {mobCols.cash.toLocaleString()}
                                    </span>
                                  )}
                                  {mobCols.card > 0 && (
                                    <span className="px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-600 dark:text-sky-400">
                                      Visa {mobCols.card.toLocaleString()}
                                    </span>
                                  )}
                                  {mobCols.instapay > 0 && (
                                    <span className="px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-600 dark:text-purple-400">
                                      IPN {mobCols.instapay.toLocaleString()}
                                    </span>
                                  )}
                                  {mobCols.other > 0 && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400">
                                      Other {mobCols.other.toLocaleString()}
                                    </span>
                                  )}
                                </div>
                              );
                            })()}

                            {payment.isOnHold && payment.holdReason && (
                              <span className="text-[10px] text-amber-600 dark:text-amber-400">{payment.holdReason}</span>
                            )}
                          </div>
                        </TableCell>

                        {/* Target Coach */}
                        <TableCell className="hidden xl:table-cell py-3 align-top">
                          {(() => {
                            const rawCoach =
                              payment.coachName ||
                              (payment as any).coach ||
                              (payment as any).assignedCoach ||
                              ((payment as any).coachId ? coaches.find((c) => c.id === (payment as any).coachId)?.name : '') ||
                              '';
                            const isPtPkg = /\bpt\b|personal\s*train|group\s*pt|private/i.test(String(payment.packageType || ''));
                            const resolvedCoach = rawCoach || (isPtPkg && client?.coach ? client.coach : '');
                            if (resolvedCoach) {
                              return (
                                <Badge
                                  variant="outline"
                                  className="text-[11px] font-medium bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/30"
                                >
                                  {resolvedCoach}
                                </Badge>
                              );
                            }
                            if (isPtPkg) {
                              return (
                                <Badge
                                  variant="outline"
                                  className="text-[11px] font-medium bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30"
                                >
                                  Unassigned PT
                                </Badge>
                              );
                            }
                            return <span className="text-xs text-muted-foreground">—</span>;
                          })()}
                        </TableCell>

                        {/* Column 3: Amount + Status + Upgrade Credit/Discount/Debt */}
                        <TableCell className="py-3 text-xs sm:text-sm whitespace-nowrap align-top">
                          {(() => {
                            const collectedAmt = getEffectivePaymentCollected(payment);
                            const isPartialRow =
                              payment.amount_paid !== undefined &&
                              payment.amount_paid !== null &&
                              payment.amount_paid < payment.amount - 0.01 &&
                              ((Number(payment.remainingBalance) || 0) > 0 || payment.amount - payment.amount_paid > 0.01);
                            const remainingDebtAmt = isPartialRow
                              ? Number(payment.remainingBalance) > 0
                                ? Number(payment.remainingBalance)
                                : Math.max(0, Math.round((payment.amount - collectedAmt) * 100) / 100)
                              : 0;
                            const headlineAmount = isPartialRow ? collectedAmt : payment.amount;
                            const val = Number(payment.discountValue) || 0;
                            const orig = Number(payment.originalAmount) || 0;
                            const current = Number(payment.amount) || 0;
                            const upgradeCreditAmt = payment.isUpgradePayment
                              ? Number((payment as any).upgradeCredit) ||
                                (val === 0 && orig > current ? Math.round((orig - current) * 100) / 100 : 0)
                              : 0;

                            return (
                              <div className="flex flex-col gap-0.5">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-extrabold text-green-600 dark:text-green-400 text-xs sm:text-sm">
                                    {headlineAmount.toLocaleString()} {t('payments.currency_le')}
                                  </span>
                                  {isPartialRow && (!payment.status || payment.status === 'paid') ? (
                                    <Badge variant="outline" className="text-[10px] bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30 font-bold">
                                      Partial
                                    </Badge>
                                  ) : (
                                    renderStatusBadge(payment.status)
                                  )}
                                  {payment.isUpgradePayment && (
                                    <Badge variant="outline" className="text-[9px] bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/25 font-bold px-1.5 py-0">
                                      Upgrade
                                    </Badge>
                                  )}
                                </div>
                                {payment.originalAmount && payment.originalAmount > payment.amount ? (
                                  <span className="text-[10px] text-muted-foreground line-through font-mono">
                                    {payment.originalAmount.toLocaleString()} {t('payments.currency_le')}
                                  </span>
                                ) : null}
                                {upgradeCreditAmt > 0 && (
                                  <Badge variant="outline" className="text-[9px] bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/25 font-semibold px-1 py-0 mt-0.5 w-fit inline-flex items-center gap-1">
                                    <TrendingUp className="w-2.5 h-2.5" />
                                    Upgrade Credit: -{upgradeCreditAmt.toLocaleString()} LE
                                  </Badge>
                                )}
                                {(() => {
                                  if (val > 0) {
                                    const label = payment.discountType === 'percentage' ? `${val}% OFF` : `${val.toLocaleString()} LE OFF`;
                                    const reasonText = payment.discountReasonText || (payment.discountReason && payment.discountReason !== 'Standard' ? payment.discountReason : '');
                                    const reason = reasonText ? ` (${reasonText})` : '';
                                    return (
                                      <Badge variant="outline" className="text-[9px] bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20 font-semibold px-1 py-0 mt-0.5 w-fit inline-flex items-center gap-1">
                                        <Tag className="w-2.5 h-2.5" />
                                        {label}{reason}
                                      </Badge>
                                    );
                                  }
                                  if (!payment.isUpgradePayment && orig > current && orig > 0) {
                                    return (
                                      <Badge variant="outline" className="text-[9px] bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20 font-semibold px-1 py-0 mt-0.5 w-fit inline-flex items-center gap-1">
                                        <Tag className="w-2.5 h-2.5" />
                                        {(orig - current).toLocaleString()} LE OFF
                                      </Badge>
                                    );
                                  }
                                  return null;
                                })()}
                                {isPartialRow && (
                                  <>
                                    <span className="text-[10px] text-muted-foreground font-medium">
                                      Due: {payment.amount.toLocaleString()} LE
                                    </span>
                                    {remainingDebtAmt > 0 && (
                                      <span className="text-[10px] text-rose-500 font-medium">
                                        Debt: {remainingDebtAmt.toLocaleString()} LE
                                      </span>
                                    )}
                                  </>
                                )}
                              </div>
                            );
                          })()}
                        </TableCell>

                        {/* Columns 4-6: Dedicated Cash, Credit/Visa, InstaPay Breakdown Columns */}
                        {(() => {
                          const tCols = getPaymentTenderColumns(payment);
                          return (
                            <>
                              {showTenderBreakdown && (
                              <>
                              <TableCell className="hidden 2xl:table-cell py-3 align-top text-right whitespace-nowrap font-mono text-xs font-bold">
                                {tCols.cash > 0 ? (
                                  <span className="text-emerald-600 dark:text-emerald-400">
                                    {tCols.cash.toLocaleString()}
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground/40">—</span>
                                )}
                              </TableCell>
                              <TableCell className="hidden 2xl:table-cell py-3 align-top text-right whitespace-nowrap font-mono text-xs font-bold">
                                {tCols.card > 0 ? (
                                  <span className="text-sky-600 dark:text-sky-400">
                                    {tCols.card.toLocaleString()}
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground/40">—</span>
                                )}
                              </TableCell>
                              <TableCell className="hidden 2xl:table-cell py-3 align-top text-right whitespace-nowrap font-mono text-xs font-bold">
                                {tCols.instapay > 0 || tCols.hasInstapay ? (
                                  <div className="flex flex-col items-end gap-1">
                                    <span className="text-purple-600 dark:text-purple-400">
                                      {tCols.instapay > 0 ? tCols.instapay.toLocaleString() : '—'}
                                    </span>
                                    {tCols.hasInstapay && (
                                      <button
                                        type="button"
                                        disabled={!canReconcilePayments}
                                        onClick={async () => {
                                          if (!canReconcilePayments) return;
                                          const nextVerified = !payment.instapayVerified;
                                          await updatePayment(payment.id, {
                                            instapayVerified: nextVerified,
                                            instapayVerifiedBy: nextVerified ? (currentUser?.name || 'Admin') : '',
                                            instapayVerifiedAt: nextVerified ? new Date().toISOString() : '',
                                          } as any);
                                        }}
                                        title={
                                          !canReconcilePayments
                                            ? 'Requires payments.reconcile permission'
                                            : payment.instapayVerified
                                              ? `Verified by ${payment.instapayVerifiedBy || 'Admin'} — click to unverify`
                                              : 'Click to verify InstaPay transfer in bank statement'
                                        }
                                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold border transition-colors ${
                                          payment.instapayVerified
                                            ? 'bg-emerald-500/15 text-emerald-600 border-emerald-500/30'
                                            : 'bg-amber-500/15 text-amber-600 border-amber-500/30 hover:bg-amber-500/25'
                                        } ${!canReconcilePayments ? 'opacity-60 cursor-not-allowed' : ''}`}
                                      >
                                        {payment.instapayVerified ? '✓ IPN' : '⏳ Verify'}
                                      </button>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-muted-foreground/40">—</span>
                                )}
                              </TableCell>
                              </>
                              )}
                              {/* Column 7: Branch & Other / Split / IPN Ref Details */}
                              <TableCell className="hidden md:table-cell py-3 align-top">
                                <div className="flex flex-col gap-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    {!showTenderBreakdown && (
                                      <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 font-semibold">
                                        {payment.method || 'Cash'}
                                      </Badge>
                                    )}
                                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4 font-medium">
                                      {resolvedBranchLabel}
                                    </Badge>
                                    {showTenderBreakdown && tCols.legs.length >= 2 && (
                                      <Badge variant="outline" className="text-[9px] px-1.5 py-0 h-4 font-bold bg-primary/10 text-primary border-primary/25">
                                        Split ({tCols.legs.length})
                                      </Badge>
                                    )}
                                    {showTenderBreakdown && tCols.other > 0 && (
                                      <Badge variant="outline" className="text-[9px] px-1.5 py-0 h-4 font-bold bg-amber-500/10 text-amber-600 border-amber-500/25">
                                        Other: {tCols.other.toLocaleString()}
                                      </Badge>
                                    )}
                                  </div>
                                  {showTenderBreakdown && (
                                    <div className="hidden md:flex 2xl:hidden flex-wrap items-center gap-1 text-[10px] font-bold">
                                      {tCols.cash > 0 && (
                                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 tabular-nums">
                                          Cash {tCols.cash.toLocaleString()}
                                        </span>
                                      )}
                                      {tCols.card > 0 && (
                                        <span className="px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-600 dark:text-sky-400 tabular-nums">
                                          Visa {tCols.card.toLocaleString()}
                                        </span>
                                      )}
                                      {tCols.instapay > 0 && (
                                        <span className="px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-600 dark:text-purple-400 tabular-nums">
                                          IPN {tCols.instapay.toLocaleString()}
                                        </span>
                                      )}
                                      {tCols.hasInstapay && (
                                        <button
                                          type="button"
                                          disabled={!canReconcilePayments}
                                          onClick={async () => {
                                            if (!canReconcilePayments) return;
                                            const nextVerified = !payment.instapayVerified;
                                            await updatePayment(payment.id, {
                                              instapayVerified: nextVerified,
                                              instapayVerifiedBy: nextVerified ? (currentUser?.name || 'Admin') : '',
                                              instapayVerifiedAt: nextVerified ? new Date().toISOString() : '',
                                            } as any);
                                          }}
                                          title={
                                            !canReconcilePayments
                                              ? 'Requires payments.reconcile permission'
                                              : payment.instapayVerified
                                                ? `Verified by ${payment.instapayVerifiedBy || 'Admin'} — click to unverify`
                                                : 'Click to verify InstaPay transfer in bank statement'
                                          }
                                          className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold border transition-colors ${
                                            payment.instapayVerified
                                              ? 'bg-emerald-500/15 text-emerald-600 border-emerald-500/30'
                                              : 'bg-amber-500/15 text-amber-600 border-amber-500/30 hover:bg-amber-500/25'
                                          } ${!canReconcilePayments ? 'opacity-60 cursor-not-allowed' : ''}`}
                                        >
                                          {payment.instapayVerified ? '✓ IPN' : '⏳ Verify'}
                                        </button>
                                      )}
                                    </div>
                                  )}
                                  {payment.instapayRef && (
                                    <span className="text-[10px] text-muted-foreground font-mono">
                                      #{payment.instapayRef}
                                    </span>
                                  )}
                                </div>
                              </TableCell>
                            </>
                          );
                        })()}

                        {/* Column 8: Sales Rep + Recorded By + Notes */}
                        <TableCell className="hidden lg:table-cell py-3 align-top">
                          <div className="flex flex-col gap-1 max-w-[190px]">
                            {payment.salesName ? (
                              <Badge variant="outline" className="flex items-center gap-1 w-fit text-[10px] bg-amber-50 dark:bg-amber-900/10 text-amber-600 border-amber-200 px-2 py-0">
                                <User className="h-2.5 w-2.5 shrink-0" />
                                <span className="truncate max-w-[140px]">{resolveUserDisplay(payment.salesName, users, payment.salesName || '')}</span>
                              </Badge>
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                            {recordedByLabel && recordedByLabel !== '—' && (
                              <span className="text-[10px] text-muted-foreground truncate">
                                By: <strong className="font-medium text-foreground/80">{recordedByLabel}</strong>
                              </span>
                            )}
                            {payment.notes && (
                              <span className="text-[10px] text-muted-foreground truncate" title={payment.notes}>
                                {payment.notes}
                              </span>
                            )}
                          </div>
                        </TableCell>

                        {/* Column 6: Compact Actions (WhatsApp + Thermal Receipt + ⋯ More Menu) */}
                        <TableCell className="sticky right-0 z-10 bg-card group-hover:bg-muted/40 text-right pr-4 py-3 align-top whitespace-nowrap shadow-[-2px_0_4px_-2px_rgba(0,0,0,0.2)]">
                          <div className="flex items-center justify-end gap-0.5">
                            {client && <BlacklistQuickButton client={client} compact />}
                            {(() => {
                              const waUrl = buildWhatsAppPaymentReceiptUrl({
                                payment,
                                client,
                                clubName: branding?.companyName || 'Mitrixo Gym',
                              });
                              return waUrl ? (
                                <a
                                  href={waUrl}
                                  target="whatsapp_crm"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    openWhatsAppUrl(waUrl);
                                  }}
                                  title="Send Digital Receipt via WhatsApp"
                                  className="inline-flex items-center justify-center h-8 w-8 rounded-md text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 transition-colors"
                                >
                                  <MessageCircle className="h-4 w-4" />
                                </a>
                              ) : null;
                            })()}
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={async () => {
                                const msg = buildWhatsAppPackageContractMessage({
                                  clubName: branding.companyName || 'INZAN Athletics',
                                  memberName: client?.name || payment.clientName || payment.client_name || 'Member',
                                  packageName: payment.packageType || 'Package',
                                  totalSessions: (payment as any).sessionsTotal ?? (client?.packages?.find?.((p: any) => p.paymentId === payment.id)?.sessionsTotal),
                                  coachName: (payment as any).trainerName || (payment as any).coachName || client?.assignedCoachName,
                                  startDate: payment.date || payment.created_at,
                                  expiryDate: (payment as any).endDate || client?.membershipExpiry,
                                  amountPaid: Number(payment.amount_paid ?? payment.amount ?? 0),
                                  remainingBalance: Math.max(0, Number(payment.remainingBalance ?? 0)),
                                });
                                try {
                                  await navigator.clipboard.writeText(msg);
                                  toast.success('Copied bilingual Package Contract & Cancellation Policy!');
                                } catch {
                                  toast.error('Could not copy contract text');
                                }
                              }}
                              title="Copy WhatsApp Package Contract & Cancellation Policy (EN/AR)"
                              className="h-8 w-8 text-sky-500 hover:bg-sky-500/10"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => printThermal80mmReceipt(payment, client)}
                              title="Print 80mm Thermal POS Receipt"
                              className="h-8 w-8 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/20"
                            >
                              <Receipt className="h-4 w-4" />
                            </Button>

                            {/* Compact ⋯ Actions Menu */}
                            <DropdownMenu>
                              <DropdownMenuTrigger
                                render={
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8 text-muted-foreground hover:text-foreground"
                                    title="More Payment Actions"
                                  />
                                }
                              >
                                <MoreHorizontal className="h-4 w-4" />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-48">
                                <DropdownMenuItem onClick={() => printInvoice(payment, client)}>
                                  <Printer className="h-4 w-4 text-muted-foreground" />
                                  <span>{t('payments.print_invoice') || 'Print A4 Invoice'}</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => {
                                    setUpgradePaymentId(payment.id);
                                    setIsUpgradeDialogOpen(true);
                                    setUpgradePackageType('');
                                    setUpgradeMethod(payment.method || 'Cash');
                                    setUpgradeInstapayRef('');
                                    setUpgradeTenders([{ method: (payment.method || 'Cash') as Payment['method'], amount: 0 }]);
                                    setUpgradeInstallmentCount(2);
                                    setUpgradeNotes('');
                                    setUpgradeStartDate(format(new Date(), 'yyyy-MM-dd'));
                                    setUpgradeCreditMode('full_paid');
                                    setUpgradeCustomCredit('');
                                    setUpgradePricing(DEFAULT_PRICING_STATE);
                                  }}
                                >
                                  <TrendingUp className="h-4 w-4 text-blue-600" />
                                  <span>{t('payments.upgrade_package') || 'Upgrade Package'}</span>
                                </DropdownMenuItem>
                                {editEligibility.canEdit && (
                                  <DropdownMenuItem
                                    onClick={() => {
                                      setEditingPaymentId(payment.id);
                                      const collectedForEdit = getEffectivePaymentCollected(payment);
                                      setEditAmount(String(collectedForEdit));
                                      const matchedCatalogPkg = packages.find(pk => pk.name === payment.packageType);
                                      const inferredGross = Math.max(
                                        Number(payment.originalAmount || matchedCatalogPkg?.price || payment.amount || 0),
                                        Number(payment.amount || 0)
                                      );
                                      setEditOriginalGross(inferredGross > 0 ? String(inferredGross) : '');
                                      setEditAutoDiscountEnabled(true);
                                      setEditDiscountReason((payment as any).discountReasonText || '');
                                      setEditNotes(payment.notes || '');
                                      setEditBranch(resolvePaymentBranch(payment, client) !== 'Unknown' ? resolvePaymentBranch(payment, client) : '');
                                      setEditMethod(payment.method);
                                      setEditTenders(
                                        normalizePaymentTenders(payment).length > 0
                                          ? normalizePaymentTenders(payment)
                                          : [{ method: payment.method || 'Cash', amount: collectedForEdit, ...(payment.instapayRef ? { instapayRef: payment.instapayRef } : {}) }]
                                      );
                                        const rawEditRep = payment.salesName || resolveUserDisplay(payment.sales_rep_id, users, '');
                                        const matchedEditRep = rawEditRep
                                          ? uniqueSalesNames.find(
                                              n =>
                                                toCanonical(n).toLowerCase() === toCanonical(rawEditRep).toLowerCase() ||
                                                n.toLowerCase() === rawEditRep.trim().toLowerCase()
                                            )
                                          : '';
                                        setEditSalesName(matchedEditRep || '');
                                      setEditCoachName(payment.coachName || '');
                                      setEditClientName(client?.name || payment.clientName || payment.client_name || payment.guestName || (payment as any).guest_name || '');
                                      setEditClientPhone(client?.phone || (client?.memberId ? String(client.memberId) : ''));
                                      setEditPaymentDate(payment.date ? payment.date.substring(0, 10) : format(new Date(), 'yyyy-MM-dd'));
                                    }}
                                  >
                                    <DollarSign className="h-4 w-4 text-emerald-600" />
                                    <span>{t('payments.edit_payment') || 'Edit Payment'}</span>
                                  </DropdownMenuItem>
                                )}
                                {!payment.isOnHold ? (
                                  <DropdownMenuItem
                                    onClick={() => {
                                      setHoldPaymentId(payment.id);
                                      setIsHoldDialogOpen(true);
                                      setHoldReason('');
                                    }}
                                  >
                                    <Pause className="h-4 w-4 text-amber-600" />
                                    <span>{t('payments.hold_payment') || 'Put Payment On Hold'}</span>
                                  </DropdownMenuItem>
                                ) : (
                                  <DropdownMenuItem onClick={() => handleReleasePayment(payment.id)}>
                                    <Play className="h-4 w-4 text-emerald-600" />
                                    <span>{t('payments.release_payment') || 'Release from Hold'}</span>
                                  </DropdownMenuItem>
                                )}
                                {(!payment.status || payment.status === 'paid') && (
                                  <DropdownMenuItem
                                    disabled={!canProcessRefund}
                                    title={!canProcessRefund ? 'Refunds are restricted to Accounting / Finance only' : undefined}
                                    onClick={() => {
                                      if (!canProcessRefund) return;
                                      setRefundPaymentId(payment.id);
                                      setRefundAmount(payment.amount.toString());
                                      setRefundMethod('Original Method');
                                      setRefundReason('');
                                      setIsRefundDialogOpen(true);
                                    }}
                                  >
                                    <RotateCcw className="h-4 w-4 text-purple-600" />
                                    <span>{canProcessRefund ? 'Request Refund' : 'Refund (Accounting Only)'}</span>
                                  </DropdownMenuItem>
                                )}
                                {canDeletePayment && (
                                  <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      disabled={payment.isOnHold}
                                      onClick={() => {
                                        if (!payment.isOnHold) handleDeletePayment(payment.id);
                                      }}
                                      className="text-destructive focus:text-destructive"
                                    >
                                      <Trash2 className="h-4 w-4" />
                                      <span>{payment.isOnHold ? t('payments.cannot_delete_held') : (t('payments.delete_payment') || 'Delete Payment')}</span>
                                    </DropdownMenuItem>
                                  </>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>

                            {/* Controlled Dialogs for Upgrade, Edit, Hold, and Refund (only mounted when open for this row) */}
                            {isUpgradeDialogOpen && upgradePaymentId === payment.id && (
                            <Dialog open onOpenChange={(open) => {
                              if (!open) {
                                setIsUpgradeDialogOpen(false);
                                setUpgradePaymentId(null);
                                setUpgradeCreditMode('full_paid');
                                setUpgradeCustomCredit('');
                                setUpgradeTenders([{ method: 'Cash', amount: 0 }]);
                                setUpgradeInstallmentCount(2);
                                setUpgradeNotes('');
                                setUpgradePricing(DEFAULT_PRICING_STATE);
                              }
                            }}>
                              <DialogContent className="w-[95vw] sm:max-w-xl md:max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-8">
                                <DialogHeader>
                                  <DialogTitle className="text-xl font-bold">{t('payments.upgrade.title')}</DialogTitle>
                                </DialogHeader>
                                {(() => {
                                  const upgradeClientPayments = client
                                    ? payments.filter((p) => p.clientId === client.id && !p.deleted_at && (!p.status || p.status === 'paid'))
                                    : [payment];
                                  const upgradeSummary = resolveUpgradePreviousPaymentSummary({
                                    clientPackages: client?.packages,
                                    clientPackageType: client?.packageType || payment.packageType,
                                    clientPayments: upgradeClientPayments,
                                    systemPackages: packages,
                                    upgradeDateStr: upgradeStartDate,
                                  });
                                   const appliedUpgradeCredit = resolveSelectedUpgradeCredit(
                                    upgradeSummary,
                                    upgradeCreditMode,
                                    upgradeCustomCredit
                                  );
                                  const selectedUpgradePkg = packages.find((p) => p.name === upgradePackageType) || null;
                                  const grossPrice = Number(selectedUpgradePkg?.price || 0);
                                  const netAfterCredit = Math.max(0, grossPrice - appliedUpgradeCredit);
                                  const upgradeCalc = selectedUpgradePkg
                                    ? calculatePricing({
                                        grossAmount: grossPrice,
                                        upgradeCredit: appliedUpgradeCredit,
                                        discountType: upgradePricing.discountType,
                                        discountValue: upgradePricing.discountValue ? Number(upgradePricing.discountValue) : undefined,
                                        amountPaid: upgradePricing.amountPaid ? Number(upgradePricing.amountPaid) : undefined,
                                        discountReasonText: upgradePricing.discountReasonText || upgradePricing.discountExplanation,
                                      })
                                    : null;

                                  return (
                                    <div className="space-y-4">
                                      <p className="text-sm text-muted-foreground">
                                        {t('payments.upgrade.hint').split(/(\{name\}|\{package\})/g).map((part, i) => {
                                          if (part === '{name}') return <strong key={i}>{client?.name || payment.client_name}</strong>;
                                          if (part === '{package}') return <strong key={i}>{upgradeSummary.currentPackageName || payment.packageType}</strong>;
                                          return part;
                                        })}
                                      </p>

                                      {/* Previous Package & Paid Credit Card */}
                                      <div className="p-3.5 rounded-2xl border bg-muted/35 space-y-2.5 text-xs">
                                        <div className="flex items-center justify-between gap-2 flex-wrap">
                                          <div>
                                            <span className="text-muted-foreground">Current Package: </span>
                                            <strong className="text-foreground">{upgradeSummary.currentPackageName || payment.packageType}</strong>
                                          </div>
                                          <Badge variant="outline" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 font-mono font-bold">
                                            Previously Paid: {upgradeSummary.actualAmountPaid.toLocaleString()} LE
                                          </Badge>
                                        </div>

                                        {upgradeSummary.matchedPayments.length > 0 && (
                                          <div className="space-y-1 pt-1 border-t border-border/50 text-[11px] text-muted-foreground">
                                            {upgradeSummary.matchedPayments.map((mp, idx) => (
                                              <div key={mp.id || idx} className="flex items-center justify-between">
                                                <span className="truncate max-w-[260px]">{mp.packageType || 'Payment'} ({String(mp.date || '').slice(0, 10)})</span>
                                                <span className="font-mono font-semibold text-foreground">{mp.amount.toLocaleString()} LE</span>
                                              </div>
                                            ))}
                                          </div>
                                        )}

                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 pt-1">
                                          <button
                                            type="button"
                                            onClick={() => setUpgradeCreditMode('full_paid')}
                                            className={`px-2.5 py-2 rounded-lg text-[11px] font-bold border text-left transition-all cursor-pointer ${
                                              upgradeCreditMode === 'full_paid'
                                                ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                                                : 'bg-background text-muted-foreground border-border/60 hover:border-emerald-500/40'
                                            }`}
                                          >
                                            <div>Full Paid</div>
                                            <div className="font-mono text-[10px] opacity-90">-{upgradeSummary.actualAmountPaid.toLocaleString()} LE</div>
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setUpgradeCreditMode('prorated')}
                                            className={`px-2.5 py-2 rounded-lg text-[11px] font-bold border text-left transition-all cursor-pointer ${
                                              upgradeCreditMode === 'prorated'
                                                ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                                                : 'bg-background text-muted-foreground border-border/60 hover:border-emerald-500/40'
                                            }`}
                                          >
                                            <div>Prorated</div>
                                            <div className="font-mono text-[10px] opacity-90">
                                              -{upgradeSummary.proration.proratedCredit.toLocaleString()} LE ({Math.round(upgradeSummary.proration.prorationRatio * 100)}%)
                                            </div>
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setUpgradeCreditMode('custom');
                                              if (!upgradeCustomCredit) setUpgradeCustomCredit(String(upgradeSummary.actualAmountPaid));
                                            }}
                                            className={`px-2.5 py-2 rounded-lg text-[11px] font-bold border text-left transition-all cursor-pointer ${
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
                                            <Label htmlFor="payments-upgrade-custom-credit" className="text-[11px] font-semibold shrink-0">
                                              Custom Credit (LE):
                                            </Label>
                                            <Input
                                              id="payments-upgrade-custom-credit"
                                              type="number"
                                              min={0}
                                              step={1}
                                              placeholder="e.g. 9650"
                                              value={upgradeCustomCredit}
                                              onChange={(e) => setUpgradeCustomCredit(e.target.value)}
                                              className="h-9 rounded-lg font-mono text-xs"
                                            />
                                          </div>
                                        )}
                                      </div>

                                      {/* Target Package Selection with RedGITS Filters + Smart Search */}
                                      <div className="space-y-2">
                                        <Label className="text-sm font-semibold">{t('payments.upgrade.new_package')}</Label>
                                        <CascadingPackageSelector
                                          compact
                                          packages={uniqueUpgradePackages}
                                          selectedPackageName={upgradePackageType}
                                          initialCategory={client?.memberCategory || client?.category || 'Adults'}
                                          initialBranch={client?.branch || payment.branch || 'All Branches'}
                                          branches={branches}
                                          onPackageSelect={(pkg) => {
                                            if (pkg) setUpgradePackageType(pkg.name);
                                          }}
                                        />
                                      </div>

                                      {/* Upgrade Difference Summary */}
                                      {selectedUpgradePkg && (
                                        <div className="p-3.5 rounded-2xl border border-primary/25 bg-primary/5 space-y-1.5 text-xs">
                                          <div className="flex justify-between">
                                            <span className="text-muted-foreground">New Package Price ({selectedUpgradePkg.name}):</span>
                                            <span className="font-semibold font-mono">{grossPrice.toLocaleString()} LE</span>
                                          </div>
                                          <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                                            <span>
                                              Less Upgrade Credit ({upgradeCreditMode === 'full_paid' ? 'Full Paid' : upgradeCreditMode === 'prorated' ? 'Prorated' : 'Custom'}):
                                            </span>
                                            <span className="font-bold font-mono">-{appliedUpgradeCredit.toLocaleString()} LE</span>
                                          </div>
                                          <div className="flex justify-between border-t border-primary/20 pt-2 mt-1">
                                            <span className="font-bold text-foreground">Difference Due (Counted in Revenue):</span>
                                            <span className="font-bold text-base font-mono text-primary">
                                              {(upgradeCalc?.amountPaid ?? netAfterCredit).toLocaleString()} LE
                                            </span>
                                          </div>
                                        </div>
                                      )}

                                      <div className="space-y-2">
                                        <Label htmlFor="upgradeDate" className="text-sm font-semibold">{t('payments.upgrade.upgrade_date')}</Label>
                                        <Input
                                          id="upgradeDate"
                                          type="date"
                                          value={upgradeStartDate}
                                          onChange={(e) => setUpgradeStartDate(e.target.value)}
                                        />
                                      </div>

                                      {selectedUpgradePkg && upgradeCalc && (() => {
                                        const activeUpgradeTenders: PaymentTenderLeg[] =
                                          upgradeTenders.length >= 2
                                            ? upgradeTenders
                                            : [
                                                {
                                                  method: (upgradeTenders[0]?.method || upgradeMethod || 'Cash') as Payment['method'],
                                                  amount: upgradeCalc.amountPaid,
                                                  ...(upgradeTenders[0]?.instapayRef || upgradeInstapayRef
                                                    ? { instapayRef: upgradeTenders[0]?.instapayRef || upgradeInstapayRef }
                                                    : {}),
                                                },
                                              ];
                                        return (
                                          <div className="space-y-4">
                                            <div className="grid grid-cols-3 gap-2">
                                              <div className="rounded-xl border border-border/60 bg-background/80 p-2.5">
                                                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                                                  Difference Due
                                                </span>
                                                <div className="text-base font-black font-mono text-primary mt-0.5">
                                                  {upgradeCalc.netAmount.toLocaleString()} LE
                                                </div>
                                                <span className="text-[10px] text-muted-foreground font-mono">
                                                  -{appliedUpgradeCredit.toLocaleString()} credit
                                                </span>
                                              </div>

                                              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-2.5">
                                                <Label htmlFor="payments-upgrade-paid-amount" className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 block">
                                                  Paid Amount
                                                </Label>
                                                <Input
                                                  id="payments-upgrade-paid-amount"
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
                                                if (nextLegs[0]?.method) setUpgradeMethod(nextLegs[0].method);
                                                setUpgradeInstapayRef(nextLegs.find((l) => l.method === 'Instapay')?.instapayRef || '');
                                              }}
                                              installmentCount={upgradeInstallmentCount}
                                              onInstallmentCountChange={setUpgradeInstallmentCount}
                                              firstInstallmentDueDate={upgradeFirstDueDate}
                                              onFirstInstallmentDueDateChange={setUpgradeFirstDueDate}
                                              showInstallments
                                              walletBalance={Number(client?.walletBalance || 0)}
                                            />

                                            <PricingDiscountControls
                                              grossAmount={grossPrice}
                                              upgradeCredit={appliedUpgradeCredit}
                                              value={upgradePricing}
                                              onChange={setUpgradePricing}
                                              canApplyDiscount={canApplyDiscount}
                                              showAmountPaid={false}
                                              showReason
                                              idPrefix="payments-upgrade"
                                            />

                                            <div className="space-y-1.5">
                                              <Label className="text-xs font-semibold">Receipt Serial / Upgrade Notes (Optional)</Label>
                                              <Input
                                                value={upgradeNotes}
                                                onChange={(e) => setUpgradeNotes(e.target.value)}
                                                placeholder="e.g. Receipt # or note"
                                                className="h-9 rounded-xl text-xs"
                                              />
                                            </div>
                                          </div>
                                        );
                                      })()}

                                      <ActionProgressBar
                                        active={isSubmittingPayment}
                                        label={submittingPaymentLabel}
                                        sublabel="Please wait…"
                                        compact
                                        className="mt-3"
                                      />
                                      <div className="flex gap-2 justify-end pt-4">
                                        <Button variant="outline" disabled={isSubmittingPayment} onClick={() => setIsUpgradeDialogOpen(false)}>
                                          {t('common.cancel')}
                                        </Button>
                                        <Button onClick={handleUpgradePackage} disabled={isSubmittingPayment || !selectedUpgradePkg} className="bg-blue-600 hover:bg-blue-700 text-white">
                                          {isSubmittingPayment
                                            ? 'Processing Upgrade…'
                                            : selectedUpgradePkg
                                              ? `Confirm Upgrade (Collect ${(upgradeCalc?.amountPaid ?? netAfterCredit).toLocaleString()} LE)`
                                              : t('payments.upgrade.process_upgrade')}
                                        </Button>
                                      </div>
                                    </div>
                                  );
                                })()}
                              </DialogContent>
                            </Dialog>
                            )}

                            {editEligibility.canEdit && editingPaymentId === payment.id && (
                              <Dialog open onOpenChange={(open) => {
                                if (!open) setEditingPaymentId(null);
                              }}>
                                <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                                  <DialogHeader>
                                    <DialogTitle>{t('payments.edit.title')} - {client?.name || clientDisplayName}</DialogTitle>
                                  </DialogHeader>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div>
                                      <Label className="text-xs font-semibold">{t('payments.edit.payment_date')}</Label>
                                      <Input
                                        type="date"
                                        value={editPaymentDate}
                                        onChange={(e) => setEditPaymentDate(e.target.value)}
                                        max={format(new Date(), 'yyyy-MM-dd')}
                                      />
                                    </div>
                                    <div>
                                      <Label className="text-xs font-semibold">{t('payments.edit.customer_name')}</Label>
                                      <Input
                                        value={editClientName}
                                        onChange={(e) => setEditClientName(e.target.value)}
                                        placeholder={t('payments.edit.customer_name')}
                                      />
                                    </div>
                                    <div>
                                      <Label className="text-xs font-semibold">{t('payments.edit.customer_phone')}</Label>
                                      <Input
                                        value={editClientPhone}
                                        onChange={(e) => setEditClientPhone(e.target.value)}
                                        placeholder={t('payments.edit.customer_phone')}
                                      />
                                    </div>
                                    <div>
                                      <Label className="text-xs font-semibold">{t('payments.edit.branch')}</Label>
                                      <Select value={editBranch} onValueChange={(val) => setEditBranch(val || '')}>
                                        <SelectTrigger className="h-9">
                                          <SelectValue placeholder={t('payments.edit.select_branch')} />
                                        </SelectTrigger>
                                        <SelectContent>
                                          {branches.map(b => (
                                            <SelectItem key={b} value={b}>{b}</SelectItem>
                                          ))}
                                        </SelectContent>
                                      </Select>
                                    </div>
                                    <div className="sm:col-span-2">
                                      <Label className="text-xs font-semibold mb-1.5 block">{t('payments.edit.method')}</Label>
                                      {(() => {
                                        const editCollectedNum = Math.max(0, parseFloat(editAmount) || 0);
                                        const syncedEditTenders: PaymentTenderLeg[] =
                                          editTenders.length >= 2
                                            ? editTenders
                                            : [
                                                {
                                                  method: (editTenders[0]?.method || editMethod || 'Cash') as Payment['method'],
                                                  amount: editCollectedNum,
                                                  ...(editTenders[0]?.instapayRef
                                                    ? { instapayRef: editTenders[0].instapayRef }
                                                    : {}),
                                                },
                                              ];
                                        return (
                                          <SplitTenderBuilder
                                            totalDue={editCollectedNum}
                                            paidNow={editCollectedNum}
                                            autoSyncPaidFromTenders
                                            compact
                                            showInstallments={false}
                                            onPaidNowChange={(nextPaid) => setEditAmount(String(nextPaid))}
                                            tenders={syncedEditTenders}
                                            onTendersChange={(nextLegs) => {
                                              setEditTenders(nextLegs);
                                              if (nextLegs[0]?.method) setEditMethod(nextLegs[0].method);
                                            }}
                                            walletBalance={Number(client?.walletBalance || 0)}
                                          />
                                        );
                                      })()}
                                    </div>
                                    <div>
                                      <div className="flex items-center justify-between mb-1">
                                        <Label className="text-xs font-semibold">{t('payments.edit.sales_name')}</Label>
                                        {(isInzan && isPaymentRepLocked && !isSalesManager) ? (
                                          <span className="text-[10px] text-amber-500 font-bold">🔒 Locked</span>
                                        ) : isInzan && isSalesManager && isPaymentRepLocked ? (
                                          <span className="text-[10px] text-emerald-500 font-bold">Manager Authority</span>
                                        ) : null}
                                      </div>
                                      <Select
                                        value={editSalesName}
                                        disabled={isInzan && isPaymentRepLocked && !isSalesManager}
                                        onValueChange={(val) => {
                                          if (!val) return;
                                          if (isInzan && isSalesManager && editSalesName && editSalesName !== val) {
                                            setPendingSalesName(val);
                                            setReassignPaymentTarget({ isEdit: true, oldName: editSalesName, newName: val, paymentId: payment.id });
                                            setSalesReassignConfirmOpen(true);
                                          } else {
                                            setEditSalesName(val);
                                          }
                                        }}
                                      >
                                        <SelectTrigger className="h-9 disabled:opacity-60 disabled:cursor-not-allowed">
                                          <SelectValue placeholder={t('payments.edit.select_sales_rep')} />
                                        </SelectTrigger>
                                        <SelectContent>
                                          {uniqueSalesNames.map((name: string) => (
                                            <SelectItem key={name} value={name}>
                                              {name}
                                            </SelectItem>
                                          ))}
                                        </SelectContent>
                                      </Select>
                                    </div>
                                    {(payment.package_category_type === 'PT' || (payment.package_category_type as string) === 'Private Training' || payment.coachName) && (
                                      <div>
                                        <Label className="text-xs font-semibold">Coach Name</Label>
                                        <Select value={editCoachName} onValueChange={(val) => setEditCoachName(val || '')}>
                                          <SelectTrigger className="h-9">
                                            <SelectValue placeholder="Select Coach" />
                                          </SelectTrigger>
                                          <SelectContent>
                                            <SelectItem value="unassigned">Unassigned</SelectItem>
                                            {coaches.map(c => (
                                              <SelectItem key={c.id} value={c.name}>{c.name}</SelectItem>
                                            ))}
                                          </SelectContent>
                                        </Select>
                                      </div>
                                    )}
                                    <div>
                                      <Label className="text-xs font-semibold">Original Package Price (LE)</Label>
                                      <Input
                                        type="number"
                                        value={editOriginalGross}
                                        onChange={(e) => setEditOriginalGross(e.target.value)}
                                        placeholder={editAmount || '0.00'}
                                        step="0.01"
                                      />
                                    </div>
                                    <div>
                                      <Label className="text-xs font-semibold">{t('payments.edit.amount')} (Net / Paid LE)</Label>
                                      <Input
                                        type="number"
                                        value={editAmount}
                                        onChange={(e) => setEditAmount(e.target.value)}
                                        step="0.01"
                                      />
                                    </div>
                                    {(() => {
                                      const grossNum = parseFloat(editOriginalGross || editAmount || '0') || 0;
                                      const paidNum = parseFloat(editAmount || '0') || 0;
                                      const { discountAmount: autoDisc, netAmount: computedNet } =
                                        computeFixedDiscountFromTargetPrice(grossNum, paidNum);
                                      if (grossNum <= 0 || autoDisc <= 0) return null;
                                      return (
                                        <div className="sm:col-span-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 space-y-2 text-xs">
                                          <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                                            <span className="text-amber-600 dark:text-amber-300">
                                              {editAutoDiscountEnabled
                                                ? `Auto-Discount: -${autoDisc.toLocaleString()} LE`
                                                : `Partial Balance: ${autoDisc.toLocaleString()} LE Unpaid`}
                                            </span>
                                            <span className="font-mono text-emerald-600 dark:text-emerald-400">
                                              Original: {grossNum.toLocaleString()} LE → Net: {computedNet.toLocaleString()} LE
                                            </span>
                                          </div>
                                          <label className="flex items-center gap-2 font-medium cursor-pointer select-none">
                                            <input
                                              type="checkbox"
                                              checked={editAutoDiscountEnabled}
                                              onChange={(e) => setEditAutoDiscountEnabled(e.target.checked)}
                                              className="h-3.5 w-3.5 rounded accent-amber-600"
                                            />
                                            <span>Automatically update Discount (-{autoDisc.toLocaleString()} LE) from new amount</span>
                                          </label>
                                          {editAutoDiscountEnabled && (
                                            <Input
                                              value={editDiscountReason}
                                              onChange={(e) => setEditDiscountReason(e.target.value)}
                                              placeholder="Discount reason (e.g. Member discount, Management Discretion)..."
                                              className="h-8 text-xs"
                                            />
                                          )}
                                        </div>
                                      );
                                    })()}
                                    <div className="sm:col-span-2">
                                      <Label className="text-xs font-semibold">{t('payments.edit.notes')}</Label>
                                      <Input
                                        value={editNotes}
                                        onChange={(e) => setEditNotes(e.target.value)}
                                        placeholder={t('payments.edit.notes_placeholder')}
                                      />
                                    </div>
                                  </div>
                                  <div className="flex gap-2 mt-6">
                                    <Button
                                      variant="outline"
                                      onClick={() => setEditingPaymentId(null)}
                                    >
                                      {t('common.cancel')}
                                    </Button>
                                    <Button
                                      onClick={async () => {
                                        const salesRepUser = salesRepUsers.find(u =>
                                          u.id === editSalesName ||
                                          (toCanonical(u.name || u.email || '').toLowerCase() === toCanonical(editSalesName || '').toLowerCase())
                                        );
                                        const rawRepId = salesRepUser ? salesRepUser.id : undefined;

                                        const repId = (isPaymentRepLocked && !isSalesManager)
                                          ? (payment.sales_rep_id || client?.assignedTo || client?.salesRep)
                                          : rawRepId;
                                        const repName = (isPaymentRepLocked && !isSalesManager)
                                          ? (payment.salesName || resolveUserDisplay(repId, users, ''))
                                          : editSalesName;

                                        const parsedEditAmt = parseFloat(editAmount);
                                        const effectiveEditLegs: PaymentTenderLeg[] =
                                          editTenders.length >= 2
                                            ? editTenders.filter((l) => Number(l.amount) > 0)
                                            : [
                                                {
                                                  method: (editTenders[0]?.method || editMethod || 'Cash') as Payment['method'],
                                                  amount: parsedEditAmt,
                                                  ...(editTenders[0]?.instapayRef ? { instapayRef: editTenders[0].instapayRef } : {}),
                                                },
                                              ];
                                        if (editTenders.length >= 2) {
                                          const splitSum = effectiveEditLegs.reduce((s, l) => s + Number(l.amount || 0), 0);
                                          if (Math.abs(splitSum - parsedEditAmt) > 0.5) {
                                            setAlertTitle('Split Payment Mismatch');
                                            setAlertDescription(`Split payment methods total (${splitSum.toLocaleString()} LE) must equal Amount Paid (${parsedEditAmt.toLocaleString()} LE).`);
                                            setAlertOpen(true);
                                            return;
                                          }
                                        }
                                        const editTenderPayload = buildPaymentTenderPayload(
                                          effectiveEditLegs,
                                          (effectiveEditLegs[0]?.method || editMethod || 'Cash') as Payment['method'],
                                          parsedEditAmt
                                        );
                                        const parsedOriginalGross = parseFloat(editOriginalGross || '0') || undefined;
                                        const amountUpdates = buildSyncedEditPaymentUpdates(payment, parsedEditAmt, {
                                          originalGrossAmount: parsedOriginalGross,
                                          applyDifferenceAsDiscount: editAutoDiscountEnabled,
                                          discountReasonText: editDiscountReason,
                                        });
                                        await updatePayment(payment.id, {
                                          ...amountUpdates,
                                          notes: editNotes || undefined,
                                          branch: editBranch || undefined,
                                          branchId: toCanonicalBranchId(editBranch) || undefined,
                                          clientBranch: editBranch || undefined,
                                          method: editTenderPayload.method,
                                          secondaryMethod: (editTenderPayload.secondaryMethod ?? null) as any,
                                          primaryTenderAmount: (editTenderPayload.primaryTenderAmount ?? null) as any,
                                          secondaryTenderAmount: (editTenderPayload.secondaryTenderAmount ?? null) as any,
                                          paymentTenders: (editTenderPayload.paymentTenders ?? null) as any,
                                          cashAmount: editTenderPayload.cashAmount,
                                          cardAmount: editTenderPayload.cardAmount,
                                          instapayAmount: editTenderPayload.instapayAmount,
                                          otherTenderAmount: editTenderPayload.otherTenderAmount,
                                          instapayRef: editTenderPayload.instapayRef ?? payment.instapayRef,
                                          salesName: repName || undefined,
                                          sales_rep_id: repId || undefined,
                                          coachName: (editCoachName && editCoachName !== 'unassigned') ? editCoachName : undefined,
                                          date: editPaymentDate ? safeIsoDate(editPaymentDate) : payment.date,
                                        });
                                        setEditingPaymentId(null);
                                      }}
                                    >
                                      {t('payments.edit.save_changes')}
                                    </Button>
                                  </div>
                                </DialogContent>
                              </Dialog>
                            )}

                            {isHoldDialogOpen && holdPaymentId === payment.id && (
                            <Dialog open onOpenChange={(open) => {
                              if (!open) {
                                setIsHoldDialogOpen(false);
                                setHoldPaymentId(null);
                                setHoldReason('');
                              }
                            }}>
                              <DialogContent className="w-[95vw] sm:max-w-lg md:max-w-xl rounded-2xl p-6">
                                <DialogHeader>
                                  <DialogTitle>{t('payments.hold_dialog.title')}</DialogTitle>
                                </DialogHeader>
                                <div className="space-y-4">
                                  <p className="text-sm text-muted-foreground">
                                    {t('payments.hold_dialog.hint').split(/(\{name\})/g).map((part, i) => {
                                      if (part === '{name}') return <strong key={i}>{client?.name}</strong>;
                                      return part;
                                    })}
                                  </p>
                                  <div className="space-y-2">
                                    <Label htmlFor="holdReason" className="text-sm font-semibold">{t('payments.hold_dialog.reason')}</Label>
                                    <Input
                                      id="holdReason"
                                      placeholder={t('payments.hold_dialog.reason_placeholder')}
                                      value={holdReason}
                                      onChange={(e) => setHoldReason(e.target.value)}
                                      className="rounded-lg"
                                    />
                                  </div>
                                  <div className="flex gap-2 justify-end pt-4">
                                    <Button variant="outline" onClick={() => setIsHoldDialogOpen(false)}>
                                      {t('common.cancel')}
                                    </Button>
                                    <Button onClick={handleHoldPayment} className="bg-amber-600 hover:bg-amber-700">
                                      {t('payments.hold_dialog.confirm_hold')}
                                    </Button>
                                  </div>
                                </div>
                              </DialogContent>
                            </Dialog>
                            )}

                            {isRefundDialogOpen && refundPaymentId === payment.id && (
                            <Dialog open onOpenChange={(open) => {
                              if (!open) {
                                setIsRefundDialogOpen(false);
                                setRefundPaymentId(null);
                              }
                            }}>
                              <DialogContent className="w-[95vw] sm:max-w-lg md:max-w-xl rounded-2xl p-6">
                                <DialogHeader>
                                  <DialogTitle className="flex items-center gap-2">
                                    <RotateCcw className="h-5 w-5 text-purple-600" />
                                    Request Refund
                                  </DialogTitle>
                                </DialogHeader>
                                <div className="space-y-4 pt-2">
                                  <p className="text-sm text-muted-foreground">
                                    Submit a maker-checker refund request for <strong>{clientDisplayName}</strong>.
                                  </p>
                                  {isInzan && (() => {
                                    const pDate = toValidDate(payment.created_at || payment.date);
                                    const hrs = pDate ? Math.max(0, Math.round(((Date.now() - pDate.getTime()) / 3600000) * 10) / 10) : null;
                                    const within72 = hrs !== null && hrs <= 72;
                                    return (
                                      <div className={`rounded-xl border p-2.5 text-xs flex items-center justify-between gap-2 ${
                                        within72
                                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                                          : 'border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                                      }`}>
                                        <span className="font-bold">
                                          {within72 ? '[ WITHIN 72H REFUND POLICY ]' : '[ OUTSIDE 72H WINDOW — EXCEPTION AUDIT ]'}
                                        </span>
                                        <span className="font-mono">
                                          {hrs !== null ? `${hrs}h elapsed` : 'Check invoice date'}
                                        </span>
                                      </div>
                                    );
                                  })()}

                                  <div className="space-y-2">
                                    <Label className="text-sm font-semibold">Refund Amount (LE)</Label>
                                    <Input
                                      type="number"
                                      min="1"
                                      max={payment.amount}
                                      placeholder="Refund Amount"
                                      value={refundAmount}
                                      onChange={(e) => setRefundAmount(e.target.value)}
                                      className="rounded-lg"
                                    />
                                    <span className="text-xs text-muted-foreground">Original Payment: {payment.amount.toLocaleString()} LE</span>
                                  </div>

                                  <div className="space-y-2">
                                    <Label className="text-sm font-semibold">Refund Method</Label>
                                    <Select value={refundMethod} onValueChange={(val) => setRefundMethod(val as any || 'Original Method')}>
                                      <SelectTrigger className="h-9">
                                        <SelectValue placeholder="Select Method" />
                                      </SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="Original Method">Original Method ({payment.method})</SelectItem>
                                        <SelectItem value="Cash">Cash</SelectItem>
                                        <SelectItem value="Bank Transfer">Bank Transfer</SelectItem>
                                      </SelectContent>
                                    </Select>
                                  </div>

                                  <div className="space-y-2">
                                    <Label className="text-sm font-semibold">Reason for Refund</Label>
                                    <Input
                                      placeholder="Explain why this refund is requested..."
                                      value={refundReason}
                                      onChange={(e) => setRefundReason(e.target.value)}
                                      className="rounded-lg"
                                    />
                                  </div>

                                  <div className="flex gap-2 justify-end pt-4">
                                    <Button variant="outline" onClick={() => setIsRefundDialogOpen(false)}>
                                      Cancel
                                    </Button>
                                    <Button
                                      onClick={handleRequestRefund}
                                      disabled={!refundReason.trim() || !refundAmount || Number(refundAmount) <= 0 || Number(refundAmount) > payment.amount}
                                      className="bg-purple-600 hover:bg-purple-700 text-white"
                                    >
                                      Submit Request
                                    </Button>
                                  </div>
                                </div>
                              </DialogContent>
                            </Dialog>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                ) : (
                  <TableRow>
                    <TableCell colSpan={showTenderBreakdown ? 10 : 7} className="text-center py-8 text-muted-foreground">
                      {t('payments.no_payments')}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {totalPages > 1 && (
        <div className="flex items-center justify-between mt-4">
          <p className="text-sm text-muted-foreground">
            {useServerPagedPaymentsD1
              ? `${t('common.showing')} ${(currentPage - 1) * itemsPerPage + 1} ${t('common.to')} ${Math.min(currentPage * itemsPerPage, serverPaymentsPage?.total ?? 0)} ${t('common.of')} ${(serverPaymentsPage?.total ?? 0).toLocaleString()} ${t('common.entries')}`
              : `${t('common.showing')} ${(currentPage - 1) * itemsPerPage + 1} ${t('common.to')} ${Math.min(currentPage * itemsPerPage, filteredPayments.length)} ${t('common.of')} ${filteredPayments.length} ${t('common.entries')}`}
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

      {canViewBranchTotals && branchTotals && Object.keys(branchTotals).length > 0 && (
        <div className="mt-8">
          <div className="flex items-center gap-3 mb-4">
            <h3 className="text-lg font-semibold">{t('payments.revenue_by_branch')}</h3>
            {(filterDateFrom || filterDateTo) && (
              <span className="text-sm text-muted-foreground bg-muted/50 px-3 py-1 rounded-full">
                {filterDateFrom && filterDateTo
                  ? `${filterDateFrom} → ${filterDateTo}`
                  : filterDateFrom
                  ? `${t('payments.branch_totals.from')} ${filterDateFrom}`
                  : `${t('payments.branch_totals.until')} ${filterDateTo}`}
              </span>
            )}
            <span className="text-sm text-muted-foreground">· {filteredPayments.length} {t('nav.payments')}</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {Object.entries(branchTotals)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([branch, data]) => (
              <Card key={branch} className="bg-card border shadow-sm">
                <CardHeader className="pb-3 pt-4 px-5">
                  <CardTitle className="text-sm font-bold uppercase tracking-widest text-muted-foreground">{branch}</CardTitle>
                </CardHeader>
                <CardContent className="px-5 pb-4 space-y-2">
                  {METHODS.map(m => (data[m] ?? 0) > 0 && (
                    <div key={m} className="flex justify-between items-center text-sm">
                      <span className="text-muted-foreground flex items-center gap-2">
                        {getMethodIcon(m as Payment['method'])}
                        {m === 'Cash' ? t('dashboard.cash') : m === 'Credit Card' ? t('dashboard.visa') : m === 'Bank Transfer' ? t('common.bank_transfer') : m === 'Instapay' ? t('dashboard.instapay') : m === 'Other' ? t('common.other') : m}
                      </span>
                      <span className="font-medium tabular-nums">{(data[m] ?? 0).toLocaleString()} {t('payments.currency_le')}</span>
                    </div>
                  ))}
                  <div className="flex justify-between items-center pt-2 border-t font-bold">
                    <span>{t('payments.branch_totals.total')}</span>
                    <span className="text-primary tabular-nums">{(data.Total || 0).toLocaleString()} {t('payments.currency_le')}</span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
          {Object.keys(branchTotals).length > 1 && (
            <div className="mt-4 flex justify-end">
              <div className="bg-primary/10 border border-primary/20 rounded-xl px-6 py-3 flex items-center gap-6">
                <span className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">{t('payments.branch_totals.grand_total')}</span>
                <span className="text-2xl font-extrabold text-primary tabular-nums">
                  {Object.values(branchTotals).reduce((sum, d) => sum + (d.Total || 0), 0).toLocaleString()} {t('payments.currency_le')}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="mt-8">
        <h3 className="text-lg font-semibold mb-4">{t('payments.available_packages')}</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {visiblePackages.map(pkg => (
            <Card key={pkg.id} className="bg-muted/30">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">{pkg.name}</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex justify-between items-center mb-2">
                  <span className="text-sm text-muted-foreground">{t('payments.packages_list.price')}</span>
                  <span className="font-bold text-primary">{pkg.price.toLocaleString()} {t('payments.currency_le')}</span>
                </div>
                <div className="flex justify-between items-center mb-2">
                  <span className="text-sm text-muted-foreground">{t('payments.packages_list.sessions')}</span>
                  <span className="font-medium">{pkg.sessions}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-sm text-muted-foreground">{t('payments.packages_list.expiry')}</span>
                  <span className="text-xs">{pkg.expiryDays} {t('payments.days')}</span>
                </div>
                {pkg.branch !== 'ALL' && (
                  <div className="mt-3 pt-3 border-t">
                    <Badge variant="outline" className="text-[10px]">{pkg.branch} {t('payments.packages_list.branch')}</Badge>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
          {packages.length === 0 && (
            <p className="text-sm text-muted-foreground col-span-full text-center py-4">
              {t('payments.packages_list.no_packages')}
            </p>
          )}
        </div>
      </div>
      </>
      )}
      </div>

      {/* Reassign Sales Attribution Confirmation Dialog */}
      <Dialog open={salesReassignConfirmOpen} onOpenChange={setSalesReassignConfirmOpen}>
        <DialogContent className="max-w-md rounded-2xl p-6">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2 text-amber-600">
              <ShieldAlert className="h-5 w-5" />
              Reassign Sales Commission
            </DialogTitle>
          </DialogHeader>
          <div className="py-3 text-sm space-y-3">
            <p>
              Are you sure you want to reassign sales commission from{' '}
              <strong className="text-foreground">{reassignPaymentTarget?.oldName || 'Unassigned'}</strong> to{' '}
              <strong className="text-emerald-600">{reassignPaymentTarget?.newName}</strong>?
            </p>
            <p className="text-xs text-muted-foreground bg-muted/40 p-3 rounded-xl border">
              This action modifies commission attribution and will be recorded in the permanent audit trail.
            </p>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setSalesReassignConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              className="bg-amber-600 hover:bg-amber-700 text-white font-bold"
              onClick={async () => {
                if (reassignPaymentTarget) {
                  if (reassignPaymentTarget.isEdit) {
                    setEditSalesName(reassignPaymentTarget.newName);
                  } else {
                    setSalesName(reassignPaymentTarget.newName);
                  }
                  await addAuditLog(
                    'UPDATE',
                    'PAYMENT',
                    reassignPaymentTarget.paymentId || clientId || 'new',
                    `Reassigned sales commission from ${reassignPaymentTarget.oldName || 'unassigned'} to ${reassignPaymentTarget.newName}`,
                    currentUser?.name
                  );
                }
                setSalesReassignConfirmOpen(false);
              }}
            >
              Confirm Reassignment
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <ShiftHandoverDialog
        open={isShiftHandoverOpen}
        onOpenChange={setIsShiftHandoverOpen}
        currentUser={currentUser}
        selectedBranch={filterBranch !== 'All' ? filterBranch : (branches[0] || 'MAIN')}
      />

      <AlertDialog 
        isOpen={alertOpen}
        onOpenChange={setAlertOpen}
        title={alertTitle}
        description={alertDescription}
      />

      <SimpleSaleWizardModal
        open={simplePaymentOpen}
        onOpenChange={setSimplePaymentOpen}
        initialClient={simpleWizardClient}
        modeLabel={isInzan ? 'Quick Payment & Package Checkout (Simple Mode)' : 'Fast Sale & Payment Checkout'}
        onSwitchToAdvanced={(cid) => {
          setSimplePaymentOpen(false);
          const target = cid ? findClientById(cid) : simpleWizardClient;
          if (target) {
            setClientId(target.id);
            setClientSearch(`${target.name}${target.phone ? ` (${target.phone})` : ''}`);
            setClientDropdownOpen(false);
          }
          setIsNewPaymentOpen(true);
        }}
      />
    </>
  );
}

export default React.memo(Payments);

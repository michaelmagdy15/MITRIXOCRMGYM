import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Package,
  Search,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAppContext } from '../../context';
import { getPreferredMemberCode, getSafeDisplayLeadId } from '../../constants';
import { getEffectivePackageCategory, resolvePackageCategoryBucket } from '../../utils/membershipRules';
import {
  resolveInzanPackagePrice,
  inferRecommendedAccountPrefix,
  filterPackagesForAccountType,
  getAccountTypeFilterLabel,
  isPrimaryGymMembershipPackage,
  getUpgradableAccountPrefix,
  type InzanAccountPrefix,
} from '../../utils/inzanPricingEngine';
import { normalizeEgyptPhone } from '../../utils/phoneUtils';
import { validateEgyptianPhone } from '../../utils/validationRules';
import { resolvePaymentCategory } from '../../utils/paymentCategories';
import { rankClientsForPicker } from '../../utils/memberSearch';
import {
  rankPackagesForSearch,
  PackageTimeFilter,
  matchesPackageTimeFilter,
} from '../../utils/packageSearch';
import { calculatePricing } from '../../utils/pricing';
import { splitInstallmentsEvenly } from '../../utils/installmentSplitter';
import { buildPaymentTenderPayload } from '../../utils/paymentTenders';
import { SplitTenderBuilder } from '../SplitTenderBuilder';
import {
  PricingDiscountControls,
  DEFAULT_PRICING_STATE,
  PricingControlsState,
  validateDiscountJustification,
  validatePartialOrDiscountChoice,
} from '../PricingDiscountControls';
import { notifyPaymentWithWhatsAppReceipt } from '../../utils/whatsappTemplates';
import { getTenantId } from '../../firebase';
import {
  buildAvailableCoachesList,
  buildSgfInstructorsList,
} from '../../utils/coachDirectory';
import { isSgfAcademyPackageName } from '../../utils/sgfScope';
import { MEMBER_CATEGORIES, MemberCategory } from '../../utils/memberCategories';
import { predictNextMemberId, type MemberCodePrefix } from '../../utils/memberIdPredictor';
import type { Client, PaymentTenderLeg } from '../../types';

interface SimpleSaleWizardModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialClient?: Client | null;
  modeLabel?: string;
  onSwitchToAdvanced?: (clientId?: string) => void;
  onSuccess?: (clientId: string) => void;
}

type CategoryTab =
  | 'all'
  | 'Membership'
  | 'Personal Training'
  | 'SGF'
  | 'MMA'
  | 'Classes'
  | 'Gymnastics'
  | 'Nutrition'
  | 'Physiotherapy'
  | 'Complimentary';

const WIZARD_CATEGORY_OPTIONS: Array<{ value: CategoryTab; label: string }> = [
  { value: 'all', label: 'All Categories' },
  { value: 'Membership', label: 'Membership' },
  { value: 'Personal Training', label: 'Personal Training (PT)' },
  { value: 'SGF', label: 'SGF' },
  { value: 'MMA', label: 'MMA' },
  { value: 'Classes', label: 'Classes' },
  { value: 'Gymnastics', label: 'Gymnastics' },
  { value: 'Nutrition', label: 'Nutrition' },
  { value: 'Physiotherapy', label: 'Physiotherapy' },
  { value: 'Complimentary', label: 'Complimentary' },
];

function SimpleSaleWizardModalInner({
  open,
  onOpenChange,
  initialClient = null,
  modeLabel,
  onSwitchToAdvanced,
  onSuccess,
}: SimpleSaleWizardModalProps) {
  const {
    currentUser,
    clients,
    coaches,
    users,
    packages,
    branches,
    branding,
    features,
    can,
    addClient,
    processPaymentTransaction,
  } = useAppContext();

  const canApplyDiscount =
    can('payments.apply_discount') ||
    ['super_admin', 'crm_admin', 'admin', 'manager'].includes(currentUser?.role || '');

  const [step, setStep] = useState<1 | 2 | 3>(initialClient ? 2 : 1);
  const [memberSearch, setMemberSearch] = useState('');
  const [selectedClient, setSelectedClient] = useState<Client | null>(initialClient);
  const [isCreatingMember, setIsCreatingMember] = useState(false);

  // Quick new member draft
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newGender, setNewGender] = useState<'male' | 'female'>('male');
  const [newBranch, setNewBranch] = useState<string>(branches?.[0] || 'Main Branch');
  const [newAccountPrefix, setNewAccountPrefix] = useState<InzanAccountPrefix>('');
  const [newMemberCategory, setNewMemberCategory] = useState<MemberCategory>('Adults');
  const [newLinkedFamily, setNewLinkedFamily] = useState(false);
  const [overrideAccountPkgFilter, setOverrideAccountPkgFilter] = useState(false);

  // Step 2: Package + coach
  const [pkgCategory, setPkgCategory] = useState<CategoryTab>('all');
  const [strikeTierFilter, setStrikeTierFilter] = useState<'ALL' | 'Kids' | 'Juniors' | 'Adults' | 'PT'>('ALL');
  const [pkgTimeFilter, setPkgTimeFilter] = useState<PackageTimeFilter>('ALL');
  const [bypassSearchFilters, setBypassSearchFilters] = useState(false);
  const [pkgSearch, setPkgSearch] = useState('');
  const [selectedPackageId, setSelectedPackageId] = useState('');
  const [selectedCoachId, setSelectedCoachId] = useState('');

  // Step 3: Payment (supports 1 OR 2, 3, 4+ split tenders + dynamic installments)
  const [tenders, setTenders] = useState<PaymentTenderLeg[]>([{ method: 'Cash', amount: 0 }]);
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [pricingState, setPricingState] = useState<PricingControlsState>(DEFAULT_PRICING_STATE);
  const [installmentCount, setInstallmentCount] = useState<number>(2);
  const [firstInstallmentDueDate, setFirstInstallmentDueDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().slice(0, 10);
  });
  const [submitting, setSubmitting] = useState(false);
  const [predictedNewMemberId, setPredictedNewMemberId] = useState('');

  const prevInitialClientIdRef = React.useRef<string | null>(initialClient?.id ?? null);
  React.useEffect(() => {
    const nextId = initialClient?.id ?? null;
    if (prevInitialClientIdRef.current !== nextId) {
      prevInitialClientIdRef.current = nextId;
      if (initialClient) {
        setSelectedClient(initialClient);
        setIsCreatingMember(false);
        setStep(2);
      } else {
        setSelectedClient(null);
        setStep(1);
      }
    }
  }, [initialClient]);

  const isInzanTenant = getTenantId().toLowerCase().includes('inzan');

  const phoneFamilyMatches = useMemo(() => {
    const norm = normalizeEgyptPhone(newPhone || '');
    if (!norm || norm.length < 10) return [] as Client[];
    return (clients || []).filter((c) => {
      if (c.isDeleted || c.status === 'Merged' || (c as any).mergedInto) return false;
      const cNorm = (c as any).normalized_phone || (c.phone ? normalizeEgyptPhone(c.phone) : '');
      return cNorm === norm;
    });
  }, [newPhone, clients]);

  const activeAccountPrefix: InzanAccountPrefix = useMemo(() => {
    return isCreatingMember ? newAccountPrefix : '';
  }, [isCreatingMember, newAccountPrefix]);

  const deferredMemberSearch = React.useDeferredValue(memberSearch);
  const rankedClients: Client[] = useMemo(() => {
    const base = clients || [];
    if (!deferredMemberSearch.trim()) return base.slice(0, 12);
    return rankClientsForPicker(base, deferredMemberSearch.trim(), 14).map((m) => m.client);
  }, [clients, deferredMemberSearch]);

  const visiblePackages = useMemo(() => {
    const seen = new Set<string>();
    return (packages || []).filter((p) => {
      const name = String(p.name || '').trim();
      if (!name || name.toLowerCase() === 'package code') return false;
      const st = String(p.status || '').toLowerCase().trim();
      if (
        st === 'inactive' ||
        st === 'hold' ||
        p.isActive === false ||
        (p.isActive as any) === 0 ||
        p.is_active === false ||
        (p.is_active as any) === 0 ||
        p.archivedAt
      ) {
        return false;
      }
      if (features?.ptPackages === false && p.type === 'Private') return false;
      if (seen.has(name)) return false;
      seen.add(name);
      return true;
    });
  }, [packages, features?.ptPackages]);

  const accountScopedPackages = useMemo(() => {
    if (!isInzanTenant || !activeAccountPrefix || overrideAccountPkgFilter) {
      return visiblePackages;
    }
    return filterPackagesForAccountType(visiblePackages, activeAccountPrefix);
  }, [visiblePackages, isInzanTenant, activeAccountPrefix, overrideAccountPkgFilter]);

  const matchesWizardCategory = (p: any, targetCat: CategoryTab) => {
    if (targetCat === 'all') return true;
    return resolvePackageCategoryBucket(p) === targetCat;
  };

  const categoryCounts = useMemo(() => {
    const counts: Record<CategoryTab, number> = {
      all: accountScopedPackages.length,
      Membership: 0,
      'Personal Training': 0,
      SGF: 0,
      MMA: 0,
      Classes: 0,
      Gymnastics: 0,
      Nutrition: 0,
      Physiotherapy: 0,
      Complimentary: 0,
    };
    for (const p of accountScopedPackages) {
      for (const opt of WIZARD_CATEGORY_OPTIONS) {
        if (opt.value !== 'all' && matchesWizardCategory(p, opt.value)) {
          counts[opt.value] += 1;
        }
      }
    }
    return counts;
  }, [accountScopedPackages]);

  React.useEffect(() => {
    if (pkgCategory !== 'all' && categoryCounts[pkgCategory] === 0) {
      setPkgCategory('all');
    }
  }, [activeAccountPrefix, isCreatingMember, pkgCategory, categoryCounts]);

  const filterScopedPackages = useMemo(() => {
    return accountScopedPackages.filter((p) => {
      if (!isInzanTenant) {
        const nameLower = String(p.name || '').toLowerCase();
        const isPtPkg = p.type === 'Private' || /\bpt\b|private/i.test(nameLower);
        if (strikeTierFilter === 'PT') return isPtPkg;
        if (strikeTierFilter === 'Kids') return !isPtPkg && /(kid|welcome|golden|fighter)/i.test(nameLower);
        if (strikeTierFilter === 'Juniors') return !isPtPkg && /(junior|welcome|golden|fighter)/i.test(nameLower);
        if (strikeTierFilter === 'Adults') return !isPtPkg && !/(kid|junior|welcome|golden|fighter)/i.test(nameLower);
        return true;
      }
      if (!matchesWizardCategory(p, pkgCategory)) return false;
      if (!matchesPackageTimeFilter(p, pkgTimeFilter)) return false;
      return true;
    });
  }, [accountScopedPackages, isInzanTenant, strikeTierFilter, pkgCategory, pkgTimeFilter]);

  const deferredPkgSearch = React.useDeferredValue(pkgSearch);
  const globalSearchMatches = useMemo(() => {
    const q = deferredPkgSearch.trim();
    if (!q) return [];
    return rankPackagesForSearch(accountScopedPackages, q, 80).map((m) => m.pkg);
  }, [accountScopedPackages, deferredPkgSearch]);

  const filteredPackages = useMemo(() => {
    const q = deferredPkgSearch.trim();
    if (!q) return filterScopedPackages;
    if (bypassSearchFilters) return globalSearchMatches;
    return rankPackagesForSearch(filterScopedPackages, q, 80).map((m) => m.pkg);
  }, [filterScopedPackages, globalSearchMatches, bypassSearchFilters, deferredPkgSearch]);

  const selectedPackage = useMemo(
    () => visiblePackages.find((p) => p.id === selectedPackageId) || null,
    [visiblePackages, selectedPackageId]
  );

  const isSgf = useMemo(() => {
    if (!isInzanTenant || !selectedPackage) return false;
    return isSgfAcademyPackageName(selectedPackage.name, selectedPackage.category);
  }, [isInzanTenant, selectedPackage]);

  const isPt = useMemo(() => {
    if (!selectedPackage || isSgf) return false;
    return (
      String(getEffectivePackageCategory(selectedPackage) || '') === 'Personal Training' ||
      resolvePaymentCategory(selectedPackage.name) === 'PT' ||
      selectedPackage.name.toLowerCase().includes('pt')
    );
  }, [selectedPackage, isSgf]);

  const requiresCoachSelection = isSgf || isPt;

  React.useEffect(() => {
    if (!open || selectedClient || !selectedPackage) {
      setPredictedNewMemberId('');
      return;
    }
    const pkgIsPrimary = isInzanTenant ? isPrimaryGymMembershipPackage(selectedPackage) : false;
    const effPrefix = (
      isInzanTenant
        ? pkgIsPrimary && newAccountPrefix !== 'P'
          ? ''
          : newAccountPrefix || inferRecommendedAccountPrefix(selectedPackage) || ''
        : ''
    ) as MemberCodePrefix;

    let cancelled = false;
    void predictNextMemberId(effPrefix, clients || []).then((id) => {
      if (!cancelled) setPredictedNewMemberId(id);
    });
    return () => {
      cancelled = true;
    };
  }, [open, selectedClient, selectedPackage, isInzanTenant, newAccountPrefix, clients]);

  const availableCoaches = useMemo(() => {
    return buildAvailableCoachesList(coaches || [], users || [], isInzanTenant);
  }, [coaches, users, isInzanTenant]);

  const sgfInstructors = useMemo(() => {
    return isInzanTenant
      ? buildSgfInstructorsList(coaches || [], users || [], currentUser)
      : [];
  }, [coaches, users, isInzanTenant, currentUser]);

  const activeCoachOptions = isSgf ? sgfInstructors : availableCoaches;

  React.useEffect(() => {
    if (!requiresCoachSelection) {
      if (selectedCoachId) setSelectedCoachId('');
      return;
    }
    if (selectedCoachId && activeCoachOptions.some((c) => c.id === selectedCoachId)) {
      return;
    }
    const existingName = String(
      selectedClient?.assignedCoachName || (selectedClient as any)?.trainerName || ''
    )
      .trim()
      .toLowerCase();
    const existingId = String(selectedClient?.assignedCoachId || '').trim();
    const preMatch = activeCoachOptions.find(
      (c) => (existingId && c.id === existingId) || (existingName && c.name.toLowerCase() === existingName)
    );
    setSelectedCoachId(preMatch ? preMatch.id : '');
  }, [requiresCoachSelection, isSgf, activeCoachOptions, selectedClient, selectedCoachId]);

  const forcedNewPrefix = useMemo(() => {
    if (!isInzanTenant || !isCreatingMember) return null;
    if (selectedPackage && isPrimaryGymMembershipPackage(selectedPackage) && newAccountPrefix !== 'P') {
      return null;
    }
    if (newAccountPrefix) return newAccountPrefix;
    return selectedPackage ? inferRecommendedAccountPrefix(selectedPackage) : null;
  }, [isInzanTenant, isCreatingMember, newAccountPrefix, selectedPackage]);

  const wizardUpgradablePrefix = useMemo(() => {
    if (!isInzanTenant || isCreatingMember || !selectedClient || !selectedPackage) return null;
    if (!isPrimaryGymMembershipPackage(selectedPackage)) return null;
    return getUpgradableAccountPrefix(selectedClient);
  }, [isInzanTenant, isCreatingMember, selectedClient, selectedPackage]);

  const selectedResolvedPricing = useMemo(
    () =>
      isInzanTenant && selectedPackage
        ? resolveInzanPackagePrice(selectedPackage, selectedClient, { forcedPrefix: forcedNewPrefix })
        : null,
    [isInzanTenant, selectedPackage, selectedClient, forcedNewPrefix]
  );

  const grossAmount = selectedResolvedPricing ? selectedResolvedPricing.effectivePrice : Number(selectedPackage?.price || 0);
  const pricingInput = pricingState;

  const pricing = useMemo(
    () =>
      calculatePricing({
        grossAmount,
        discountType: pricingState.discountType,
        discountValue: pricingState.discountValue ? Number(pricingState.discountValue) : undefined,
        amountPaid: pricingState.amountPaid ? Number(pricingState.amountPaid) : undefined,
        discountReasonText: pricingState.discountReasonText,
      }),
    [grossAmount, pricingState]
  );

  // Sync single-method tender amount cleanly when pricing updates
  React.useEffect(() => {
    if (tenders.length <= 1) {
      setTenders((prev) => [
        {
          method: prev[0]?.method || 'Cash',
          amount: pricing.amountPaid,
          ...(prev[0]?.instapayRef ? { instapayRef: prev[0].instapayRef } : {}),
        },
      ]);
    }
  }, [pricing.amountPaid, tenders.length]);

  const handleCompleteSale = async () => {
    if (!selectedPackage) {
      toast.error('Choose a package first');
      return;
    }
    if (isSgf && !selectedCoachId) {
      toast.error('Select an SGF Instructor for this SGF package');
      return;
    }
    if (isPt && !selectedCoachId) {
      toast.error('Select a Coach for this Personal Training package');
      return;
    }

    const discCheck = validateDiscountJustification(pricingInput);
    if (!discCheck.valid) {
      toast.error(discCheck.error || 'Enter a reason for the discount');
      return;
    }
    const partialCheck = validatePartialOrDiscountChoice(pricingInput, pricing);
    if (!partialCheck.valid) {
      toast.error(partialCheck.error || 'Check partial payment / discount values');
      return;
    }

    const effectiveLegs: PaymentTenderLeg[] =
      tenders.length >= 2
        ? tenders.filter((l) => Number(l.amount) > 0)
        : [{ method: tenders[0]?.method || 'Cash', amount: pricing.amountPaid, instapayRef: tenders[0]?.instapayRef }];

    if (tenders.length >= 2) {
      const splitSum = effectiveLegs.reduce((s, l) => s + Number(l.amount || 0), 0);
      if (Math.abs(splitSum - pricing.amountPaid) > 0.5) {
        toast.error(
          `Split methods total (${splitSum.toLocaleString()} LE) must equal Paid Today (${pricing.amountPaid.toLocaleString()} LE). Click "Fill" or "Split Evenly".`
        );
        return;
      }
    }

    const tenderPayload = buildPaymentTenderPayload(
      effectiveLegs,
      effectiveLegs[0]?.method || 'Cash',
      pricing.amountPaid
    );

    const generatedInstallments =
      pricing.remainingBalance > 0.5
        ? splitInstallmentsEvenly(
            pricing.remainingBalance,
            installmentCount,
            firstInstallmentDueDate,
            30
          ).map((inst) => ({
            id: `inst_${inst.index}_${Date.now()}`,
            amount: inst.amount,
            dueDate: inst.dueDate,
            status: 'pending' as const,
          }))
        : undefined;

    setSubmitting(true);
    try {
      let targetClient = selectedClient;
      if (!targetClient) {
        if (!newName.trim() || !newPhone.trim()) {
          throw new Error('Enter member name and phone number');
        }
        const phoneCheck = validateEgyptianPhone(newPhone);
        if (!phoneCheck.valid) {
          throw new Error(phoneCheck.error || 'Enter a valid phone number');
        }
        const packageIsPrimaryMembership = isInzanTenant ? isPrimaryGymMembershipPackage(selectedPackage) : false;
        const effectivePrefix = isInzanTenant
          ? ((
              packageIsPrimaryMembership && newAccountPrefix !== 'P'
                ? ''
                : (newAccountPrefix || inferRecommendedAccountPrefix(selectedPackage) || '')
            ) as InzanAccountPrefix)
          : ('' as InzanAccountPrefix);
        const createdRes = await addClient({
          name: newName.trim(),
          phone: newPhone.trim(),
          gender: newGender,
          branch: newBranch,
          packageType: selectedPackage.name,
          status: 'Active',
          startDate,
          ...(newLinkedFamily || phoneFamilyMatches.some((f) => (f.name || '').trim().toLowerCase() !== newName.trim().toLowerCase()) ? { linkedAccount: true } : {}),
          ...(effectivePrefix ? { memberCodePrefix: effectivePrefix } : {}),
          ...(effectivePrefix === 'O' ? { isUnder16: true, memberCategory: 'Junior Only' as const } : {}),
          ...(!isInzanTenant ? { memberCategory: newMemberCategory, isUnder16: newMemberCategory !== 'Adults' } : {}),
        } as any);
        const createdId = typeof createdRes === 'string' ? createdRes : (createdRes as any)?.id || '';
        targetClient = {
          id: createdId,
          name: newName.trim(),
          phone: newPhone.trim(),
          gender: newGender,
          branch: newBranch,
          packageType: selectedPackage.name,
          status: 'Active',
        } as unknown as Client;
      }

      if (!targetClient?.id) throw new Error('Could not resolve member account');

      const coachObj = activeCoachOptions.find((c) => c.id === selectedCoachId);
      const opId = `simple-sale-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      await processPaymentTransaction({
        clientId: targetClient.id,
        clientName: targetClient.name,
        clientBranch: targetClient.branch || newBranch,
        clientStatus: targetClient.status || 'Active',
        clientPackages: targetClient.packages,
        amount: pricing.netAmount,
        originalAmount: grossAmount,
        amount_paid: pricing.amountPaid,
        method: tenderPayload.method,
        secondaryMethod: tenderPayload.secondaryMethod,
        primaryTenderAmount: tenderPayload.primaryTenderAmount,
        secondaryTenderAmount: tenderPayload.secondaryTenderAmount,
        paymentTenders: tenderPayload.paymentTenders,
        instapayRef: tenderPayload.instapayRef,
        installments: generatedInstallments,
        notes: tenderPayload.splitNoteSuffix ? tenderPayload.splitNoteSuffix.trim() : undefined,
        packageType: selectedPackage.name,
        packageCategory: resolvePaymentCategory(selectedPackage.name),
        coachId: coachObj?.id,
        coachName: coachObj?.name,
        ...(isSgf && coachObj?.name
          ? { instructorName: coachObj.name, academyScope: 'sgf' as const }
          : {}),
        sales_rep_id: targetClient.assignedTo || currentUser?.id || '',
        salesName: currentUser?.name || currentUser?.email || 'Front Desk',
        recordedBy: currentUser?.id || '',
        recordedByName: currentUser?.name || '',
        paymentDate: startDate,
        startDate,
        systemPackage: selectedPackage,
        isRenewal: Boolean(selectedClient),
        isUpgradePayment: false,
        discountType: pricingState.discountType === 'none' ? undefined : pricingState.discountType,
        discountValue: pricingState.discountType === 'none' ? undefined : Number(pricingState.discountValue || 0),
        discountedAmount: pricing.netAmount,
        discountReason: pricingState.discountType === 'none' ? undefined : pricingState.discountReason,
        discountReasonText: pricingState.discountReasonText?.trim() || undefined,
        discountExplanation:
          pricingState.discountExplanation?.trim() || pricingState.discountReasonText?.trim() || undefined,
        operationId: opId,
      });

      const methodSummary =
        tenderPayload.paymentTenders && tenderPayload.paymentTenders.length > 1
          ? tenderPayload.paymentTenders.map((l) => `${l.method} ${l.amount} LE`).join(' + ')
          : tenderPayload.method;

      notifyPaymentWithWhatsAppReceipt({
        title: `${selectedClient ? 'Renewed' : 'Sold'} ${selectedPackage.name} — ${targetClient.name}`,
        description: `${pricing.amountPaid.toLocaleString()} EGP collected via ${methodSummary}`,
        clubName: branding?.companyName || (isInzanTenant ? 'INZAN Athletics' : 'STRIKE Boxing Club'),
        client: targetClient,
        payment: {
          id: opId,
          clientId: targetClient.id,
          client_name: targetClient.name,
          amount: pricing.netAmount,
          amount_paid: pricing.amountPaid,
          discountedAmount: pricing.netAmount,
          packageType: selectedPackage.name,
          method: tenderPayload.method,
          paymentTenders: tenderPayload.paymentTenders,
        },
      });

      toast.success(`Done! ${selectedPackage.name} recorded for ${targetClient.name}`);
      onSuccess?.(targetClient.id);
      onOpenChange(false);
    } catch (err: any) {
      toast.error(err?.message || 'Sale failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <DialogTitle className="flex items-center gap-2 text-lg font-extrabold">
              <Sparkles className="h-5 w-5 text-emerald-500" />
              {modeLabel || 'Quick Sale & Package Checkout (Simple Mode)'}
            </DialogTitle>
            {onSwitchToAdvanced && (
              <div className="inline-flex rounded-lg border bg-muted/60 p-0.5 text-[11px] font-bold">
                <span className="px-2.5 py-1 rounded-md bg-emerald-600 text-white">Simple Mode</span>
                <button
                  type="button"
                  onClick={() => onSwitchToAdvanced(selectedClient?.id)}
                  className="px-2.5 py-1 rounded-md text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  Advanced Mode
                </button>
              </div>
            )}
          </div>
          <DialogDescription>
            Step {step} of 3 —{' '}
            {step === 1
              ? 'Select an existing member or add a new member'
              : step === 2
              ? 'Choose Membership, Personal Training (PT), or Recovery'
              : 'Collect single or split payment (Cash / Visa / InstaPay) & installments'}
          </DialogDescription>
        </DialogHeader>

        {/* Progress Bar */}
        <div className="grid grid-cols-3 gap-2 pt-1">
          {[
            { n: 1, label: '1. Member' },
            { n: 2, label: '2. Package' },
            { n: 3, label: '3. Payment' },
          ].map((s) => {
            const isCurrentStep = step === s.n;
            return (
              <div
                key={s.n}
                className={`relative overflow-hidden py-2 px-3 rounded-xl text-center text-xs font-bold border transition-colors ${
                  isCurrentStep
                    ? 'border-emerald-500 text-emerald-600 dark:text-emerald-300'
                    : step > s.n
                    ? 'bg-muted border-border text-foreground'
                    : 'bg-muted/30 border-border/50 text-muted-foreground'
                }`}
              >
                {isCurrentStep && (
                  <motion.span
                    layoutId="wizard-step-pill"
                    transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
                    className="absolute inset-0 rounded-xl bg-emerald-500/15"
                  />
                )}
                <span className="relative z-10">{s.label}</span>
              </div>
            );
          })}
        </div>

        <AnimatePresence mode="popLayout" initial={false}>
        {/* STEP 1: WHO */}
        {step === 1 && (
          <motion.div
            key="wizard-step-1"
            initial={{ opacity: 0, transform: 'translate3d(0, 8px, 0)' }}
            animate={{ opacity: 1, transform: 'translate3d(0, 0, 0)' }}
            exit={{ opacity: 0, transform: 'translate3d(0, -6px, 0)' }}
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            className="space-y-4 py-2"
          >
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant={!isCreatingMember ? 'default' : 'outline'}
                className="flex-1 h-11 font-bold"
                onClick={() => setIsCreatingMember(false)}
              >
                <Users className="h-4 w-4 mr-1.5" /> Existing Member (Renew / Add)
              </Button>
              <Button
                type="button"
                variant={isCreatingMember ? 'default' : 'outline'}
                className="flex-1 h-11 font-bold"
                onClick={() => {
                  setSelectedClient(null);
                  setIsCreatingMember(true);
                }}
              >
                <UserPlus className="h-4 w-4 mr-1.5" /> New Member
              </Button>
            </div>

            {!isCreatingMember ? (
              <div className="space-y-2.5">
                <div className="relative">
                  <Search className="h-4 w-4 absolute left-3 top-3.5 text-muted-foreground" />
                  <Input
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Type member name, phone, or ID (#1234)..."
                    className="h-11 pl-9 text-sm"
                  />
                </div>
                <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
                  {rankedClients.map((c) => {
                    const picked = selectedClient?.id === c.id;
                    const code = getPreferredMemberCode(c, true) || getSafeDisplayLeadId(c) || 'Pending ID';
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setSelectedClient(c);
                          setStep(2);
                        }}
                        className={`w-full p-3 rounded-xl border text-left flex items-center justify-between transition ${
                          picked
                            ? 'border-emerald-500 bg-emerald-500/10'
                            : 'hover:bg-muted/50 border-border'
                        }`}
                      >
                        <div>
                          <div className="font-bold text-sm">{c.name}</div>
                          <div className="text-xs text-muted-foreground">
                            #{code} · {c.phone || 'No phone'} · {c.packageType || 'No package'}
                          </div>
                        </div>
                        <Badge variant={c.status === 'Active' ? 'default' : 'outline'}>
                          {c.status || 'Member'}
                        </Badge>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3 pt-1">
                {isInzanTenant && (
                  <div className="sm:col-span-2 space-y-1.5">
                    <Label className="text-xs font-bold">Account Type (Auto from Selected Package by Default)</Label>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      {[
                        { val: '' as InzanAccountPrefix, title: 'Auto (From Package)', sub: 'Recommended · Smart ID' },
                        { val: 'Q' as InzanAccountPrefix, title: 'SGF / Outsider', sub: 'Q-ID · Soft filter' },
                        { val: 'O' as InzanAccountPrefix, title: 'PT Youth / Kids', sub: 'O-ID · Soft filter' },
                        { val: 'C' as InzanAccountPrefix, title: 'Cure Clinic', sub: 'C-ID · Soft filter' },
                        { val: 'P' as InzanAccountPrefix, title: 'Partner / Family', sub: 'P-ID · Owner/Fam' },
                      ].map((opt) => {
                        const active = newAccountPrefix === opt.val;
                        return (
                          <button
                            key={opt.val || 'std'}
                            type="button"
                            onClick={() => {
                              setNewAccountPrefix(opt.val);
                              setOverrideAccountPkgFilter(false);
                              setPkgCategory('all');
                              setSelectedPackageId('');
                            }}
                            className={`p-2 rounded-xl border text-left transition cursor-pointer ${
                              active
                                ? 'border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/40'
                                : 'border-border hover:bg-muted/40'
                            }`}
                          >
                            <div className="text-xs font-extrabold text-foreground">{opt.title}</div>
                            <div className="text-[10px] text-muted-foreground">{opt.sub}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                <div className="space-y-1">
                  <Label className="text-xs font-bold">Full Name *</Label>
                  <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Omar Hassan" className="h-11" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-bold">Phone Number *</Label>
                  <Input value={newPhone} onChange={(e) => setNewPhone(e.target.value)} placeholder="010..." className="h-11" />
                </div>
                <div className="sm:col-span-2 rounded-xl border border-dashed border-border p-2.5 bg-muted/20 flex flex-col gap-1.5">
                  <label className="flex items-center gap-2.5 cursor-pointer text-xs">
                    <input
                      type="checkbox"
                      checked={newLinkedFamily || (phoneFamilyMatches.length > 0 && !phoneFamilyMatches.some((f) => (f.name || '').trim().toLowerCase() === newName.trim().toLowerCase()))}
                      onChange={(e) => setNewLinkedFamily(e.target.checked)}
                      className="h-4 w-4 rounded"
                    />
                    <span className="font-semibold">Linked family account (shares phone number with parent/sibling)</span>
                  </label>
                  {phoneFamilyMatches.length > 0 && (
                    <div className="text-[11px] text-emerald-400">
                      Matching phone found on: {phoneFamilyMatches.slice(0, 3).map((f) => `${f.name}${getPreferredMemberCode(f) ? ` (#${getPreferredMemberCode(f)})` : ''}`).join(', ')}
                    </div>
                  )}
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-bold">{isInzanTenant ? 'Gender (for Smart Lockers)' : 'Gender'}</Label>
                  <select
                    value={newGender}
                    onChange={(e) => setNewGender(e.target.value as 'male' | 'female')}
                    className="w-full h-11 rounded-md border bg-background px-3 text-sm"
                  >
                    <option value="male">{isInzanTenant ? "Male (Men's Lockers)" : 'Male'}</option>
                    <option value="female">{isInzanTenant ? "Female (Women's Lockers)" : 'Female'}</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-bold">Branch</Label>
                  <select
                    value={newBranch}
                    onChange={(e) => setNewBranch(e.target.value)}
                    className="w-full h-11 rounded-md border bg-background px-3 text-sm"
                  >
                    {(branches?.length ? branches : ['Main Branch']).map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </div>
                {!isInzanTenant && (
                  <div className="sm:col-span-2 space-y-1">
                    <Label className="text-xs font-bold">Program / Member Category</Label>
                    <select
                      value={newMemberCategory}
                      onChange={(e) => setNewMemberCategory(e.target.value as MemberCategory)}
                      className="w-full h-11 rounded-md border bg-background px-3 text-sm font-semibold"
                    >
                      {MEMBER_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end pt-2">
              <Button
                type="button"
                disabled={!selectedClient && (!isCreatingMember || !newName.trim() || !newPhone.trim())}
                onClick={() => setStep(2)}
                className="h-11 px-6 font-bold"
              >
                Next: Pick Package <ChevronRight className="h-4 w-4 ml-1" />
              </Button>
            </div>
          </motion.div>
        )}

        {/* STEP 2: PACKAGE */}
        {step === 2 && (
          <motion.div
            key="wizard-step-2"
            initial={{ opacity: 0, transform: 'translate3d(0, 8px, 0)' }}
            animate={{ opacity: 1, transform: 'translate3d(0, 0, 0)' }}
            exit={{ opacity: 0, transform: 'translate3d(0, -6px, 0)' }}
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            className="space-y-3.5 py-2"
          >
            {isInzanTenant && activeAccountPrefix && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs">
                <span className="font-semibold text-emerald-300">
                  {overrideAccountPkgFilter
                    ? `Showing all packages (${visiblePackages.length}) for ${getAccountTypeFilterLabel(activeAccountPrefix)}`
                    : `Filtered for ${getAccountTypeFilterLabel(activeAccountPrefix)} — showing ${accountScopedPackages.length} eligible packages`}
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
            {/* Package Filter Strip */}
            <div className="rounded-2xl border border-border/70 bg-muted/25 p-3 space-y-2.5">
              {!isInzanTenant ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Program Filter
                    </Label>
                    <select
                      value={strikeTierFilter}
                      onChange={(e) => {
                        setStrikeTierFilter(e.target.value as any);
                        setBypassSearchFilters(false);
                      }}
                      className="w-full h-9 rounded-xl border bg-background px-2.5 text-xs font-bold"
                    >
                      <option value="ALL">All Packages ({accountScopedPackages.length})</option>
                      <option value="Kids">Kids Programs</option>
                      <option value="Juniors">Juniors Programs</option>
                      <option value="Adults">Adult Boxing &amp; Conditioning</option>
                      <option value="PT">Personal Training (PT)</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Package ({filteredPackages.length})
                    </Label>
                    <select
                      value={selectedPackageId}
                      onChange={(e) => {
                        setSelectedPackageId(e.target.value);
                        setPricingState(DEFAULT_PRICING_STATE);
                      }}
                      className="w-full h-9 rounded-xl border bg-background px-2.5 text-xs font-bold"
                    >
                      <option value="">-- Select Package ({filteredPackages.length}) --</option>
                      {filteredPackages.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} — {Number(p.price || 0).toLocaleString()} EGP
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className="space-y-1">
                      <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Package Category
                      </Label>
                      <select
                        value={pkgCategory}
                        onChange={(e) => {
                          const nextCat = e.target.value as CategoryTab;
                          setPkgCategory(nextCat);
                          if (nextCat !== 'all' && activeAccountPrefix && categoryCounts[nextCat] === 0) {
                            setOverrideAccountPkgFilter(true);
                          }
                          setBypassSearchFilters(false);
                          if (selectedPackage && !matchesWizardCategory(selectedPackage, nextCat)) {
                            setSelectedPackageId('');
                          }
                        }}
                        className="w-full h-9 rounded-xl border bg-background px-2.5 text-xs font-bold"
                      >
                        {WIZARD_CATEGORY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label} ({categoryCounts[opt.value]})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Package ({filteredPackages.length})
                      </Label>
                      <select
                        value={selectedPackageId}
                        onChange={(e) => {
                          setSelectedPackageId(e.target.value);
                          setPricingState(DEFAULT_PRICING_STATE);
                        }}
                        className="w-full h-9 rounded-xl border bg-background px-2.5 text-xs font-bold"
                      >
                        <option value="">-- Select Package ({filteredPackages.length}) --</option>
                        {filteredPackages.map((p) => {
                          const rp = isInzanTenant
                            ? resolveInzanPackagePrice(p, selectedClient, { forcedPrefix: forcedNewPrefix })
                            : { effectivePrice: Number(p.price || 0) };
                          return (
                            <option key={p.id} value={p.id}>
                              {p.name} — {Number(rp.effectivePrice || 0).toLocaleString()} EGP
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <Label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                          Training Time
                        </Label>
                        {(pkgCategory !== 'all' || pkgTimeFilter !== 'ALL' || pkgSearch.trim()) && (
                          <button
                            type="button"
                            onClick={() => {
                              setPkgCategory('all');
                              setPkgTimeFilter('ALL');
                              setBypassSearchFilters(false);
                              setPkgSearch('');
                            }}
                            className="text-[10px] font-bold text-primary hover:underline cursor-pointer"
                          >
                            Reset Filters
                          </button>
                        )}
                      </div>
                      <select
                        value={pkgTimeFilter}
                        onChange={(e) => {
                          setPkgTimeFilter(e.target.value as PackageTimeFilter);
                          setBypassSearchFilters(false);
                        }}
                        className="w-full h-9 rounded-xl border bg-background px-2.5 text-xs font-bold"
                      >
                        <option value="ALL">All Times</option>
                        <option value="AM">AM / Morning</option>
                        <option value="FULL_DAY">Full Day / Open</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {WIZARD_CATEGORY_OPTIONS.filter((o) => o.value === 'all' || categoryCounts[o.value] > 0).map((cat) => (
                      <button
                        key={cat.value}
                        type="button"
                        onClick={() => {
                          setPkgCategory(cat.value);
                          setBypassSearchFilters(false);
                          if (selectedPackage && !matchesWizardCategory(selectedPackage, cat.value)) {
                            setSelectedPackageId('');
                          }
                        }}
                        className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                          pkgCategory === cat.value
                            ? 'bg-primary text-primary-foreground border-transparent'
                            : 'bg-background/80 border-border hover:bg-muted text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {cat.value === 'all' ? 'All' : cat.value === 'Personal Training' ? 'PT' : cat.label}{' '}
                        <span className="opacity-75 font-mono">({categoryCounts[cat.value]})</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="h-4 w-4 absolute left-3 top-3.5 text-muted-foreground" />
                <Input
                  value={pkgSearch}
                  onChange={(e) => {
                    setPkgSearch(e.target.value);
                    setBypassSearchFilters(false);
                  }}
                  placeholder="Search packages (e.g. 8 sessions mma, youth, pt 3-5, 1m)..."
                  className="h-11 pl-9 pr-16 text-sm"
                />
                {pkgSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setPkgSearch('');
                      setBypassSearchFilters(false);
                    }}
                    className="absolute right-2.5 top-2.5 px-2 py-1 rounded-lg text-[11px] font-bold text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
              <span className="text-[11px] font-semibold text-muted-foreground shrink-0">
                {filteredPackages.length} shown
              </span>
            </div>

            {filteredPackages.length === 0 && pkgSearch.trim() && globalSearchMatches.length > 0 && (
              <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-amber-700 dark:text-amber-300 font-medium">
                  0 matches inside the current filters, but <strong>{globalSearchMatches.length}</strong> match across all categories.
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setBypassSearchFilters(true)}
                  className="h-7 text-xs font-bold border-amber-500/50 text-amber-700 dark:text-amber-300"
                >
                  Show {globalSearchMatches.length} matches across all categories
                </Button>
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-2.5 max-h-[340px] overflow-y-auto pr-1">
              {filteredPackages.map((p) => {
                const picked = selectedPackageId === p.id;
                const rp = isInzanTenant
                  ? resolveInzanPackagePrice(p, selectedClient, { forcedPrefix: forcedNewPrefix })
                  : {
                      effectivePrice: Number(p.price || 0),
                      tierLabel: 'Standard Rate' as const,
                      alternatePrice: undefined,
                      savingsAmount: 0,
                    };
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedPackageId(p.id);
                      setPricingState(DEFAULT_PRICING_STATE);
                    }}
                    className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between gap-2 ${
                      picked
                        ? 'border-emerald-500 bg-emerald-500/10 ring-2 ring-emerald-500/30'
                        : 'hover:bg-muted/40 border-border'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-bold text-sm leading-tight">{p.name}</span>
                      <Package className="h-4 w-4 text-muted-foreground shrink-0" />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-muted-foreground">
                        {p.expiryDays ? `${p.expiryDays} days` : ''} {p.sessions ? `· ${p.sessions} sess` : ''}
                      </span>
                      <div className="text-right">
                        <span className="font-black text-emerald-600 dark:text-emerald-400">
                          {Number(rp.effectivePrice || 0).toLocaleString()} EGP
                        </span>
                        {rp.tierLabel !== 'Standard Rate' && (
                          <div className="flex items-center justify-end gap-1 text-[10px]">
                            <span className="font-semibold text-primary">{rp.tierLabel}</span>
                            {rp.alternatePrice && rp.alternatePrice > rp.effectivePrice && (
                              <span className="line-through text-muted-foreground">
                                {rp.alternatePrice.toLocaleString()}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {requiresCoachSelection && (
              <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/5 space-y-1.5">
                <Label className="text-xs font-bold">
                  {isSgf
                    ? 'Select SGF Instructor (Required for SGF) *'
                    : 'Select Coach (Required for PT) *'}
                </Label>
                <select
                  value={selectedCoachId}
                  onChange={(e) => setSelectedCoachId(e.target.value)}
                  className="w-full h-11 rounded-md border bg-background px-3 text-sm"
                >
                  <option value="">
                    {isSgf ? '-- Choose SGF Instructor --' : '-- Choose INZAN Coach --'}
                  </option>
                  {activeCoachOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {isInzanTenant && isCreatingMember && selectedPackage && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
                <span className="font-semibold text-foreground">
                  {(() => {
                    const resolvedCodeLabel =
                      forcedNewPrefix === 'Q'
                        ? 'Auto Q-ID (SGF / Outsider Rate)'
                        : forcedNewPrefix === 'O'
                          ? 'Auto O-ID (PT Youth / Kids)'
                          : forcedNewPrefix === 'C'
                            ? 'Auto C-ID (Cure Clinic Physio)'
                            : forcedNewPrefix === 'P'
                              ? 'Auto P-ID (Partner / Owner Family)'
                              : 'Regular Numeric #ID (Full Gym Member)';
                    return `Account ID from Package: ${resolvedCodeLabel}`;
                  })()}
                </span>
                {newAccountPrefix && newAccountPrefix !== 'P' && isPrimaryGymMembershipPackage(selectedPackage) && (
                  <span className="text-[11px] font-bold text-emerald-500">
                    Gym Membership overrides {newAccountPrefix}-ID → Regular #ID
                  </span>
                )}
              </div>
            )}

            {wizardUpgradablePrefix && selectedClient && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                <strong>Auto-Upgrade to Gym Member:</strong> Completing this purchase will assign a new Numeric Gym Member <strong>#ID</strong>, preserve <strong>#{getPreferredMemberCode(selectedClient) || selectedClient.memberId}</strong> in secondary barcodes, and unlock <strong>Member Rates</strong> on all future SGF &amp; Class packages.
              </div>
            )}

            <div className="flex justify-between pt-2">
              <Button type="button" variant="outline" onClick={() => setStep(1)} className="h-11">
                <ChevronLeft className="h-4 w-4 mr-1" /> Back
              </Button>
              <Button
                type="button"
                disabled={!selectedPackage || (requiresCoachSelection && !selectedCoachId)}
                onClick={() => setStep(3)}
                className="h-11 px-6 font-bold"
              >
                Next: Payment <ChevronRight className="h-4 w-4 ml-1" />
              </Button>
            </div>
          </motion.div>
        )}

        {/* STEP 3: PAYMENT */}
        {step === 3 && selectedPackage && (
          <motion.div
            key="wizard-step-3"
            initial={{ opacity: 0, transform: 'translate3d(0, 8px, 0)' }}
            animate={{ opacity: 1, transform: 'translate3d(0, 0, 0)' }}
            exit={{ opacity: 0, transform: 'translate3d(0, -6px, 0)' }}
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            className="space-y-4 py-2"
          >
            <div className="p-4 rounded-2xl border bg-muted/30 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs text-muted-foreground">
                  {selectedClient ? selectedClient.name : newName} · {selectedPackage.name}
                  {selectedResolvedPricing && selectedResolvedPricing.tierLabel !== 'Standard Rate' && (
                    <Badge variant="outline" className="ml-2 text-[10px] font-bold">
                      {selectedResolvedPricing.tierLabel}
                    </Badge>
                  )}
                  {!selectedClient && predictedNewMemberId && (
                    <Badge className="ml-2 bg-emerald-500/15 text-emerald-500 border-emerald-500/40 font-mono text-[10px] font-bold">
                      Predicted ID: {/^[QCPO]\d+/i.test(predictedNewMemberId) ? predictedNewMemberId : `#${predictedNewMemberId}`}
                    </Badge>
                  )}
                </p>
                {selectedResolvedPricing && selectedResolvedPricing.annualPerkDiscountPct > 0 && pricingState.discountType === 'none' && (
                  <button
                    type="button"
                    onClick={() =>
                      setPricingState((prev) => ({
                        ...prev,
                        discountType: 'percentage',
                        discountValue: String(selectedResolvedPricing.annualPerkDiscountPct),
                        discountReason: 'vip',
                        discountReasonText: selectedResolvedPricing.annualPerkLabel || 'Premium Annual Perk',
                      }))
                    }
                    className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/40 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                  >
                    Apply {selectedResolvedPricing.annualPerkLabel} (-{selectedResolvedPricing.annualPerkDiscountPct}%)
                  </button>
                )}
                <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
                  {Math.round(pricing.amountPaid).toLocaleString()} EGP
                  {pricing.remainingBalance > 0.5 && (
                    <span className="text-xs font-bold text-amber-500 ml-2">
                      (+{Math.round(pricing.remainingBalance).toLocaleString()} Debt)
                    </span>
                  )}
                </p>
              </div>
              <CreditCard className="h-7 w-7 text-emerald-500 shrink-0" />
            </div>

            <SplitTenderBuilder
              totalDue={pricing.netAmount}
              paidNow={pricing.amountPaid}
              onPaidNowChange={(nextPaid) =>
                setPricingState((prev) => ({
                  ...prev,
                  amountPaid: nextPaid < pricing.netAmount ? String(nextPaid) : '',
                  allowPartialPayment: nextPaid < pricing.netAmount,
                }))
              }
              tenders={tenders}
              onTendersChange={setTenders}
              installmentCount={installmentCount}
              onInstallmentCountChange={setInstallmentCount}
              firstInstallmentDueDate={firstInstallmentDueDate}
              onFirstInstallmentDueDateChange={setFirstInstallmentDueDate}
              showInstallments
              compact
              walletBalance={Number((selectedClient as any)?.walletBalance || 0)}
            />

            <div className="space-y-3">
              <div className="space-y-1 max-w-xs">
                <Label className="text-xs font-bold">Start Date</Label>
                <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-10" />
              </div>

              <PricingDiscountControls
                grossAmount={grossAmount}
                value={pricingState}
                onChange={(nextState) => setPricingState(nextState)}
                canApplyDiscount={canApplyDiscount}
                currency="LE"
                showAmountPaid={true}
                showReason={true}
                idPrefix="simple-wizard"
              />
            </div>

            <div className="flex justify-between pt-2 gap-2">
              <Button type="button" variant="outline" onClick={() => setStep(2)} className="h-12">
                <ChevronLeft className="h-4 w-4 mr-1" /> Back
              </Button>
              <Button
                type="button"
                disabled={submitting}
                onClick={() => void handleCompleteSale()}
                className="flex-1 h-12 text-base font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg"
              >
                <CheckCircle2 className="h-5 w-5 mr-2" />
                {submitting ? 'Recording Payment...' : 'Complete Sale & Send WhatsApp Receipt'}
              </Button>
            </div>
          </motion.div>
        )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  );
}

function SimpleSaleWizardModal(props: SimpleSaleWizardModalProps) {
  if (!props.open) return null;
  return <SimpleSaleWizardModalInner {...props} />;
}

export default React.memo(SimpleSaleWizardModal);

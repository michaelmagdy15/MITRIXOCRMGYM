import React, { createContext, useContext, useMemo, useCallback, useState } from 'react';
import { db } from './firebase';
import {
  doc,
  collection,
  writeBatch,
  getDocs,
  addDoc,
  updateDoc,
  query,
  where
} from 'firebase/firestore';
import { useAuth } from './contexts/AuthContext';
import { useSettings } from './contexts/SettingsContext';
import type { SalesPolicySettings } from './utils/salesPolicyEngine';
import { useHeaderSearch, useHeaderSearchActions } from './contexts/HeaderSearchContext';
import { useAppNavigation, useAppNavigationActions, useAppSelection } from './contexts/AppNavigationContext';
import type { NavHistoryEntry } from './utils/navHistoryStack';
import { useClients } from './hooks/useClients';
import { usePayments } from './hooks/usePayments';
import { useTasks } from './hooks/useTasks';
import { usePackages } from './hooks/usePackages';
import { useCoaches } from './hooks/useCoaches';
import { useAttendance } from './hooks/useAttendance';
import { useImportBatches } from './hooks/useImportBatches';
import { usePTSessions } from './hooks/usePTSessions';
import { useUserTargets } from './hooks/useUserTargets';
import { toCanonical } from './constants';
import { HeaderSearchScope, matchMemberIdOnly, matchMemberAccountInfo } from './utils/memberSearch';
import { 
  Client, 
  User, 
  UserRole, 
  Payment, 
  CRMComment,
  InteractionLog,
  SalesTarget, 
  PTPackageRecord, 
  Task, 
  Package, 
  Coach, 
  ImportBatch,
  UserSalesTarget,
  BrandingSettings,
  Attendance,
  Branch,
  CommissionRates,
  FeatureFlags,
  PayoutConfig,
  PermissionTemplate
} from './types';
import { cleanData } from './utils';
import { scoreNameMatch } from './utils/fuzzyNameSearch';
import { matchesPhoneSearch } from './utils/phoneUtils';
import {
  hasPermission,
  getEffectiveUserPermissions,
  isFrontDeskUser,
  isSalesManagerUser,
  isFitnessManagerUser,
  isFinanceOrAccountantUser,
  isGeneralManagerOrCEO
} from './utils/permissions';
import { 
  subscribePermissionTemplates, 
  createPermissionTemplate as createPermissionTemplateService, 
  updatePermissionTemplate as updatePermissionTemplateService, 
  deletePermissionTemplate as deletePermissionTemplateService 
} from './services/permissionTemplateService';
import type { PaymentTransactionParams } from './services/transactionService';

export interface AppContextType {
  currentUser: User | null;
  users: User[];
  logout: () => Promise<void>;
  clients: Client[];
  allClients: Client[];
  loadingClients: boolean;
  isSearchingClients: boolean;
  loadingExpired: boolean;
  expiredLoaded: boolean;
  fetchExpiredMembers: () => Promise<void>;
  salesTarget: SalesTarget;
  payments: Payment[];
  loadingPayments: boolean;
  historicalPaymentsLoaded: boolean;
  loadingHistoricalPayments: boolean;
  fetchHistoricalPayments: () => Promise<void>;
  ptPackageRecords: PTPackageRecord[];
  tasks: Task[];
  allTasks: Task[];
  packages: Package[];
  loadingPackages: boolean;
  packagesError: string | null;
  coaches: Coach[];
  importBatches: ImportBatch[];
  userTargets: UserSalesTarget[];
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  setClientLookupQuery?: (query: string) => void;
  searchScope: HeaderSearchScope;
  setSearchScope: (scope: HeaderSearchScope) => void;
  headerSearchResetNonce: number;
  clearHeaderSearch: () => void;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  activeClientId: string | null;
  setActiveClientId: (id: string | null) => void;
  prefilledLeadData: { name?: string; phone?: string } | null;
  setPrefilledLeadData: (data: { name?: string; phone?: string } | null) => void;
  canGoBack: boolean;
  canGoForward: boolean;
  previousNavEntry: NavHistoryEntry | null;
  nextNavEntry: NavHistoryEntry | null;
  goBack: () => void;
  goForward: () => void;
  registerScrollContainer: (el: HTMLElement | null) => void;
  addClient: (client: Client) => Promise<string>;
  bulkAddClients: (clients: Client[]) => Promise<{success: number, failed: number, errors: {row: number, reason: string}[]}>;
  updateClient: (id: string, updates: Partial<Client>) => Promise<void>;
  deleteClient: (id: string) => Promise<void>;
  deleteMultipleClients: (ids: string[]) => Promise<void>;
  updateUser: (id: string, updates: Partial<User>) => Promise<void>;
  deleteUser: (id: string) => Promise<void>;
  inviteUser: (email: string, role: UserRole, displayName?: string, phone?: string, permissionTemplateId?: string, options?: any) => Promise<void>;
  addComment: (clientId: string, text: string, author?: string) => Promise<void>;
  addInteraction: (clientId: string, interaction: Omit<InteractionLog, 'id' | 'author'>) => Promise<void>;
  addPayment: (payment: Omit<Payment, 'id' | 'client_name' | 'amount_paid' | 'created_at' | 'package_category_type' | 'deleted_at'>) => Promise<void>;
  updateSalesTarget: (target: number, ptTarget?: number, classesTarget?: number, membershipsTarget?: number) => Promise<void>;
  updateUserTarget: (userId: string, month: string, total: number, ptTarget?: number, classesTarget?: number, membershipsTarget?: number) => Promise<void>;
  addPTPackageRecord: (session: Omit<PTPackageRecord, 'id'>) => Promise<void>;
  updatePTPackageRecord: (id: string, updates: Partial<PTPackageRecord>) => Promise<void>;
  addTask: (task: Omit<Task, 'id' | 'createdAt' | 'createdBy'>) => Promise<void>;
  updateTask: (id: string, updates: Partial<Task>) => Promise<void>;
  deleteTask: (id: string) => Promise<void>;
  addPackage: (pkg: Omit<Package, 'id'>) => Promise<void>;
  updatePackage: (id: string, updates: Partial<Package>) => Promise<void>;
  togglePackageHold: (id: string, holdState: boolean) => Promise<void>;
  deletePackage: (id: string, reason?: string) => Promise<void>;
  restorePackage: (id: string) => Promise<void>;
  addCoach: (coach: Omit<Coach, 'id'>) => Promise<{ id: string; userId?: string; coachId?: string; email?: string } | void>;
  updateCoach: (id: string, updates: Partial<Coach>) => Promise<void>;
  deleteCoach: (id: string) => Promise<void>;
  createPortalAccountForCoach: (coach: Coach) => Promise<{ success: boolean; user?: User; error?: string }>;
  addImportBatch: (batch: Omit<ImportBatch, 'id'>) => Promise<string>;
  rollbackImport: (batchId: string) => Promise<void>;
  isAuthReady: boolean;
  branding: BrandingSettings;
  updateBranding: (branding: Partial<BrandingSettings>) => Promise<void>;
  features: FeatureFlags;
  updateFeatures: (updates: Partial<FeatureFlags>) => Promise<void>;
  previewRole: UserRole | null;
  setPreviewRole: (role: UserRole | null) => void;
  effectiveRole: UserRole | undefined;
  attendances: Attendance[];
  recordAttendance: (clientId: string, branch: Branch) => Promise<void>;
  deletePayment: (id: string) => Promise<void>;
  updatePayment: (id: string, updates: Partial<Payment>) => Promise<void>;
  wipeSystem: () => Promise<void>;
  bulkAddPayments: (payments: Payment[]) => Promise<void>;
  canDeletePayments: boolean;
  canAccessSettings: boolean;
  canViewGlobalDashboard: boolean;
  canDeleteRecords: boolean;
  canAssignLeads: boolean;
  recalculateAllPackages: () => Promise<void>;
  selfCheckIn: (identifier: string, pin: string, branch: Branch) => Promise<{ success: boolean; message: string }>;
  commissionRates: CommissionRates;
  updateCommissionRates: (rates: CommissionRates) => Promise<void>;
  defaultPayoutRates: PayoutConfig;
  updateDefaultPayoutRates: (rates: Partial<PayoutConfig>) => Promise<void>;
  isManagerOrSama: boolean;
  branches: Branch[];
  updateBranches: (branches: Branch[]) => Promise<void>;
  processPaymentTransaction: (params: PaymentTransactionParams) => Promise<void>;
  fetchClientDetails: (clientId: string) => Promise<{ comments: CRMComment[]; interactions: InteractionLog[] }>;
  createClientAccount: (clientId: string, memberId: string, clientName: string, phone?: string) => Promise<{ uid: string }>;
  resetClientPortalPassword: (clientId: string, memberId: string, clientName: string, portalUserId?: string, phone?: string) => Promise<{ uid: string }>;
  permissionTemplates: PermissionTemplate[];
  createPermissionTemplate: (template: Omit<PermissionTemplate, 'id' | 'createdAt' | 'updatedAt'>) => Promise<string>;
  updatePermissionTemplate: (id: string, updates: Partial<PermissionTemplate>) => Promise<void>;
  deletePermissionTemplate: (id: string) => Promise<void>;
  can: (permissionKey: string) => boolean;
  canAny: (permissionKeys: string[]) => boolean;
  canAll: (permissionKeys: string[]) => boolean;
  userPermissions: Record<string, boolean>;
  salesPolicy: SalesPolicySettings;
  updateSalesPolicy: (updates: Partial<SalesPolicySettings>) => Promise<void>;
}

export interface AttendanceSliceValue {
  attendances: Attendance[];
  recordAttendance: (clientId: string, branch: Branch) => Promise<void>;
}

export interface ClientsSliceValue {
  clients: Client[];
  allClients: Client[];
  loadingClients: boolean;
  isSearchingClients: boolean;
  loadingExpired: boolean;
  expiredLoaded: boolean;
  fetchExpiredMembers: () => Promise<void>;
}

export interface PaymentsSliceValue {
  payments: Payment[];
  loadingPayments: boolean;
  historicalPaymentsLoaded: boolean;
  loadingHistoricalPayments: boolean;
  fetchHistoricalPayments: () => Promise<void>;
  addPayment: (payment: Omit<Payment, 'id' | 'client_name' | 'amount_paid' | 'created_at' | 'package_category_type' | 'deleted_at'>) => Promise<void>;
  updatePayment: (id: string, updates: Partial<Payment>) => Promise<void>;
  deletePayment: (id: string) => Promise<void>;
  processPaymentTransaction: (params: PaymentTransactionParams) => Promise<void>;
}

export type AppDataContextType = Omit<
  AppContextType,
  | 'searchQuery'
  | 'setSearchQuery'
  | 'searchScope'
  | 'setSearchScope'
  | 'headerSearchResetNonce'
  | 'clearHeaderSearch'
  | 'activeTab'
  | 'setActiveTab'
  | 'activeClientId'
  | 'setActiveClientId'
  | 'prefilledLeadData'
  | 'setPrefilledLeadData'
  | 'canGoBack'
  | 'canGoForward'
  | 'previousNavEntry'
  | 'nextNavEntry'
  | 'goBack'
  | 'goForward'
  | 'registerScrollContainer'
>;

export { useAppNavigation, useAppNavigationActions, useAppSelection, useHeaderSearch, useHeaderSearchActions };

function getInitialUrlTab(): string {
  if (typeof window === 'undefined') return 'dashboard';
  const urlTab = new URLSearchParams(window.location.search).get('tab');
  if (urlTab === 'advanced-reports') return 'reports';
  return urlTab || 'dashboard';
}

const AppTabLatchObserver: React.FC<{
  importBatchesLatched: boolean;
  tasksLatched: boolean;
  targetsLatched: boolean;
  ptLatched: boolean;
  onLatchImportBatches: () => void;
  onLatchTasks: () => void;
  onLatchTargets: () => void;
  onLatchPt: () => void;
}> = React.memo(({
  importBatchesLatched,
  tasksLatched,
  targetsLatched,
  ptLatched,
  onLatchImportBatches,
  onLatchTasks,
  onLatchTargets,
  onLatchPt,
}) => {
  const { activeTab } = useAppNavigation();
  React.useEffect(() => {
    const needImports = !importBatchesLatched && ['clients', 'leads', 'settings', 'audit'].includes(activeTab);
    const needTasks = !tasksLatched && ['tasks', 'dashboard', 'operations', 'leads'].includes(activeTab);
    const needTargets = !targetsLatched && ['dashboard', 'reports', 'leads', 'payments', 'settings', 'management-hub', 'sgf-academy'].includes(activeTab);
    const needPt = !ptLatched && ['dashboard', 'attendance', 'calendar', 'coaches', 'reports', 'probation', 'operations', 'management'].includes(activeTab);
    if (!needImports && !needTasks && !needTargets && !needPt) return;

    // Defer secondary collection hydration slightly after paint so tab switches render in <16ms
    const timer = window.setTimeout(() => {
      if (needImports) onLatchImportBatches();
      if (needTasks) onLatchTasks();
      if (needTargets) onLatchTargets();
      if (needPt) onLatchPt();
    }, 280);
    return () => window.clearTimeout(timer);
  }, [activeTab, importBatchesLatched, tasksLatched, targetsLatched, ptLatched, onLatchImportBatches, onLatchTasks, onLatchTargets, onLatchPt]);
  return null;
});

const AppDataContext = createContext<AppDataContextType | undefined>(undefined);
const ClientsSliceContext = createContext<ClientsSliceValue | undefined>(undefined);
const AttendanceSliceContext = createContext<AttendanceSliceValue | undefined>(undefined);
const PaymentsSliceContext = createContext<PaymentsSliceValue | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { 
    currentUser, 
    users, 
    isAuthReady, 
    effectiveRole, 
    previewRole, 
    setPreviewRole, 
    logout, 
    updateUser, 
    deleteUser, 
    inviteUser,
    createClientAccount,
    resetClientPortalPassword
  } = useAuth();

  const { 
    branding, 
    updateBranding, 
    salesTarget, 
    updateSalesTarget,
    branches,
    updateBranches,
    commissionRates,
    updateCommissionRates,
    defaultPayoutRates,
    updateDefaultPayoutRates,
    features,
    updateFeatures,
    salesPolicy,
    updateSalesPolicy
  } = useSettings();

  const {
    searchQuery,
    searchScope,
  } = useHeaderSearch();

  const [clientLookupQuery, setClientLookupQuery] = useState('');

  // Strict tab-gating latches: heavy secondary collections stay idle on login until staff visits a tab that needs them.
  // Observed via AppTabLatchObserver so AppProvider never re-renders on activeTab transitions.
  const [importBatchesLatched, setImportBatchesLatched] = useState<boolean>(() =>
    ['clients', 'leads', 'settings', 'audit'].includes(getInitialUrlTab())
  );
  const [tasksLatched, setTasksLatched] = useState<boolean>(() =>
    ['tasks', 'dashboard', 'operations', 'leads'].includes(getInitialUrlTab())
  );
  const [targetsLatched, setTargetsLatched] = useState<boolean>(() =>
    ['dashboard', 'reports', 'leads', 'payments', 'settings', 'management-hub', 'sgf-academy'].includes(getInitialUrlTab())
  );
  const [ptLatched, setPtLatched] = useState<boolean>(() =>
    ['dashboard', 'attendance', 'calendar', 'coaches', 'reports', 'probation', 'operations', 'management'].includes(getInitialUrlTab())
  );
  const latchImportBatches = useCallback(() => setImportBatchesLatched(true), []);
  const latchTasks = useCallback(() => setTasksLatched(true), []);
  const latchTargets = useCallback(() => setTargetsLatched(true), []);
  const latchPt = useCallback(() => setPtLatched(true), []);

  const {
    clients,
    loading: loadingClients,
    isSearchingClients,
    loadingExpired,
    expiredLoaded,
    fetchExpiredMembers,
    addClient,
    bulkAddClients,
    updateClient,
    deleteClient,
    deleteMultipleClients,
    addComment,
    addInteraction,
    fetchClientDetails
  } = useClients(currentUser, searchQuery || clientLookupQuery);

  const { 
    payments, 
    loading: loadingPayments,
    historicalPaymentsLoaded,
    loadingHistoricalPayments,
    fetchHistoricalPayments,
    addPayment, 
    deletePayment,
    updatePayment
  } = usePayments({ 
    currentUser, 
    clients, 
    canDeletePayments: true 
  });

  const { 
    tasks, 
    allTasks, 
    addTask, 
    updateTask, 
    deleteTask 
  } = useTasks(tasksLatched);

  const { 
    packages, 
    loading: loadingPackages, 
    error: packagesError,
    addPackage, 
    updatePackage, 
    togglePackageHold,
    deletePackage,
    restorePackage,
    recalculateAllPackages
  } = usePackages();

  const { 
    coaches, 
    addCoach, 
    updateCoach, 
    deleteCoach,
    createPortalAccountForCoach
  } = useCoaches();

  const { 
    attendances, 
    recordAttendance 
  } = useAttendance(currentUser, clients);

  const { 
    importBatches, 
    addImportBatch, 
    rollbackImport 
  } = useImportBatches(currentUser, clients, payments, importBatchesLatched);

  const { ptPackageRecords, addPTPackageRecord, updatePTPackageRecord } = usePTSessions(currentUser, clients, ptLatched);
  const { userTargets, updateUserTarget } = useUserTargets(currentUser, targetsLatched);

  // Permission Templates & Granular Permissions Engine
  const [permissionTemplates, setPermissionTemplates] = useState<PermissionTemplate[]>([]);

  React.useEffect(() => {
    if (!isAuthReady || !currentUser || currentUser.role === 'client' || effectiveRole === 'client') {
      setPermissionTemplates([]);
      return;
    }
    const unsubscribe = subscribePermissionTemplates((templates) => {
      setPermissionTemplates(templates);
    });
    return () => unsubscribe();
  }, [isAuthReady, currentUser?.id, currentUser?.role, effectiveRole]);

  const permissionTemplatesMap = useMemo(() => {
    const map: Record<string, PermissionTemplate> = {};
    for (const tpl of permissionTemplates) {
      map[tpl.id] = tpl;
    }
    return map;
  }, [permissionTemplates]);

  // Evaluated user context (respects role preview if active)
  const effectiveUser = useMemo(() => {
    if (!currentUser) return null;
    if (previewRole) {
      return {
        ...currentUser,
        role: previewRole,
        permissionTemplateId: undefined,
        customPermissions: undefined
      };
    }
    return currentUser;
  }, [currentUser, previewRole]);

  const can = useCallback((permissionKey: string): boolean => {
    return hasPermission(effectiveUser, permissionKey, permissionTemplatesMap);
  }, [effectiveUser, permissionTemplatesMap]);

  const canAny = useCallback((permissionKeys: string[]): boolean => {
    return permissionKeys.some(key => can(key));
  }, [can]);

  const canAll = useCallback((permissionKeys: string[]): boolean => {
    return permissionKeys.every(key => can(key));
  }, [can]);

  const userPermissions = useMemo(() => {
    return getEffectiveUserPermissions(effectiveUser, permissionTemplatesMap);
  }, [effectiveUser, permissionTemplatesMap]);

  const createPermissionTemplate = useCallback(async (templateData: Omit<PermissionTemplate, 'id' | 'createdAt' | 'updatedAt'>) => {
    return createPermissionTemplateService(templateData, currentUser?.id);
  }, [currentUser?.id]);

  const updatePermissionTemplate = useCallback(async (id: string, updates: Partial<PermissionTemplate>) => {
    return updatePermissionTemplateService(id, updates);
  }, []);

  const deletePermissionTemplate = useCallback(async (id: string) => {
    return deletePermissionTemplateService(id);
  }, []);

  const isManagerOrSama = useMemo(() => {
    if (!currentUser) return false;
    const role = effectiveRole;
    return role === 'manager' || role === 'admin' || role === 'super_admin' || role === 'crm_admin';
  }, [currentUser, effectiveRole]);

  const canDeletePayments = useMemo(() => {
    if (!currentUser) return false;
    return can('payments.delete');
  }, [currentUser, can]);

  const canAccessSettings = useMemo(() => {
    if (!currentUser) return false;
    return can('settings.access');
  }, [currentUser, can]);

  const canViewGlobalDashboard = useMemo(() => {
    if (!currentUser) return false;
    return can('dashboard.view_global');
  }, [currentUser, can]);

  const canDeleteRecords = useMemo(() => {
    if (!currentUser) return false;
    return can('members.delete') || can('payments.delete');
  }, [currentUser, can]);

  const canAssignLeads = useMemo(() => {
    if (!currentUser) return false;
    return can('leads.assign');
  }, [currentUser, can]);

  const getCanonicalName = useCallback((name: string) => {
    if (!name) return '';
    return toCanonical(name).toLowerCase().trim();
  }, []);

  const clientByIdMap = useMemo(() => {
    const map = new Map<string, Client>();
    for (const c of clients) {
      if (c.id) map.set(c.id, c);
    }
    return map;
  }, [clients]);

  const isClientAssignedToRep = useCallback((client: any, repId: string, repName: string) => {
    const assigned = client.assignedTo || client.salesRep || client.salesName || client.recordedBy;
    if (!assigned) return false;
    if (client.assignedTo === repId || client.salesRep === repId) return true;
    
    const canonicalRep = getCanonicalName(repName);
    if (!canonicalRep) return false;
    if (client.assignedTo && getCanonicalName(client.assignedTo) === canonicalRep) return true;
    if (client.salesName && getCanonicalName(client.salesName) === canonicalRep) return true;
    if (client.salesRep && getCanonicalName(client.salesRep) === canonicalRep) return true;
    if (!client.assignedTo && !client.salesRep && !client.salesName && client.recordedBy && getCanonicalName(client.recordedBy) === canonicalRep) return true;
    return false;
  }, [getCanonicalName]);

  const isPaymentAttributedToRep = useCallback((payment: any, repId: string, repName: string, _visibleClientIds: Set<string>) => {
    // 1. Direct ID match (new payments created through the CRM)
    if (payment.sales_rep_id && payment.sales_rep_id === repId) return true;

    const canonicalRep = getCanonicalName(repName);

    // 2. Canonical name match on payment fields (legacy data)
    const salesName = (payment.salesName || payment.assigned_sales_name || '').trim();
    if (salesName && canonicalRep) {
      const canonicalSalesName = getCanonicalName(salesName);
      if (canonicalSalesName === canonicalRep) return true;
    }

    // 3. Transitive: look up the client in O(1) and check their salesName/assignedTo.
    const client = payment.clientId ? clientByIdMap.get(payment.clientId) : undefined;
    if (client) {
      if (client.assignedTo === repId) return true;
      const clientSalesName = (client.salesName || client.assignedTo || '').trim();
      if (clientSalesName && canonicalRep) {
        const canonicalClientSales = getCanonicalName(clientSalesName);
        if (canonicalClientSales === canonicalRep) return true;
      }
    }

    return false;
  }, [clientByIdMap, getCanonicalName]);

  const roleScopedClients = useMemo(() => {
    if (!currentUser) return [];
    let filtered = clients;
    const isUnrestrictedStaff =
      isFrontDeskUser(currentUser) ||
      isSalesManagerUser(currentUser) ||
      isFitnessManagerUser(currentUser) ||
      isGeneralManagerOrCEO(currentUser) ||
      currentUser.can_view_global_dashboard === true;
    const isRestrictedRep = (currentUser.role === 'rep' || effectiveRole === 'rep') &&
      !isUnrestrictedStaff &&
      !can('members.view_all_branches') &&
      !can('dashboard.view_global') &&
      currentUser.role !== 'admin' &&
      currentUser.role !== 'manager' &&
      currentUser.role !== 'super_admin' &&
      currentUser.role !== 'crm_admin';

    if (isRestrictedRep) {
      filtered = clients.filter(c => isClientAssignedToRep(c, currentUser.id, currentUser.name || ''));
    }
    return filtered;
  }, [clients, currentUser, effectiveRole, can, isClientAssignedToRep]);

  const deferredSearchQuery = React.useDeferredValue(searchQuery);
  const deferredSearchScope = React.useDeferredValue(searchScope);

  const visibleClients = useMemo(() => {
    if (!currentUser) return [];
    if (deferredSearchQuery) {
      if (deferredSearchScope === 'id') {
        return clients.filter(c => matchMemberIdOnly(c, deferredSearchQuery).matched);
      }
      if (deferredSearchScope === 'account') {
        return clients.filter(c => matchMemberAccountInfo(c, deferredSearchQuery).matched);
      }
      const q = deferredSearchQuery.toLowerCase().trim();
      const cleanId = q.replace(/^#/, '');
      const isPureIdQuery = /^\d{1,6}$/.test(cleanId) && !cleanId.startsWith('01');

      const matchesExactId = (c: typeof clients[number]): boolean =>
        (c.memberId != null && String(c.memberId).toLowerCase() === cleanId) ||
        (c.leadId != null && String(c.leadId).toLowerCase() === cleanId) ||
        (c.barcode != null && String(c.barcode).toLowerCase() === cleanId) ||
        (Array.isArray(c.secondaryBarcodes) && c.secondaryBarcodes.some(b => String(b || '').toLowerCase() === cleanId)) ||
        (Array.isArray(c.packages) && c.packages.some(p => p?.barcode && String(p.barcode).toLowerCase() === cleanId));

      if (isPureIdQuery) {
        const exactMatches = clients.filter(c => {
          const s = (c.status || '').toLowerCase().trim();
          if (s === 'merged' || (c as any).mergedInto) return false;
          return matchesExactId(c);
        });
        if (exactMatches.length > 0) {
          return exactMatches;
        }
      }

      return clients.filter(c => {
        const s = (c.status || '').toLowerCase().trim();
        if (s === 'merged' || (c as any).mergedInto) return false;
        return (
          matchesExactId(c) ||
          String(c.name || '').toLowerCase().includes(q) || 
          scoreNameMatch(c.name, q).matched ||
          (c.memberId != null && String(c.memberId).toLowerCase().includes(cleanId)) ||
          (c.leadId != null && String(c.leadId).toLowerCase().includes(cleanId)) ||
          (c.barcode != null && String(c.barcode).toLowerCase().includes(cleanId)) ||
          (Array.isArray(c.secondaryBarcodes) && c.secondaryBarcodes.some(b => String(b || '').toLowerCase().includes(cleanId))) ||
          (Array.isArray(c.packages) && c.packages.some(p => p?.barcode && String(p.barcode).toLowerCase().includes(cleanId))) ||
          (!isPureIdQuery && (
            String(c.phone || '').toLowerCase().includes(q) || 
            matchesPhoneSearch(c.phone, q) ||
            matchesPhoneSearch((c as any).parentPhone, q)
          ))
        );
      });
    }
    let filtered = clients;
    // Only restrict to assigned clients if the user is strictly a sales representative
    // without global or all-branch view rights. Admin, Manager, Front Desk, Super Admin MUST see all members!
    const isUnrestrictedStaff =
      isFrontDeskUser(currentUser) ||
      isSalesManagerUser(currentUser) ||
      isFitnessManagerUser(currentUser) ||
      isGeneralManagerOrCEO(currentUser) ||
      currentUser.can_view_global_dashboard === true;
    const isRestrictedRep = (currentUser.role === 'rep' || effectiveRole === 'rep') &&
      !isUnrestrictedStaff &&
      !can('members.view_all_branches') &&
      !can('dashboard.view_global') &&
      currentUser.role !== 'admin' &&
      currentUser.role !== 'manager' &&
      currentUser.role !== 'super_admin' &&
      currentUser.role !== 'crm_admin';

    if (isRestrictedRep) {
      filtered = clients.filter(c => isClientAssignedToRep(c, currentUser.id, currentUser.name || ''));
    }
    return filtered;
  }, [clients, currentUser, effectiveRole, deferredSearchQuery, deferredSearchScope, can, isClientAssignedToRep]);

  const visiblePayments = useMemo(() => {
    if (!currentUser) return [];
    if (canViewGlobalDashboard) return payments;
    
    const visibleClientIds = new Set(visibleClients.map(c => c.id));
    return payments.filter(p => isPaymentAttributedToRep(p, currentUser.id, currentUser.name || '', visibleClientIds));
  }, [payments, visibleClients, currentUser, canViewGlobalDashboard, isPaymentAttributedToRep]);


  const visibleTasks = useMemo(() => {
    if (!currentUser) return [];
    if (isManagerOrSama) return tasks;
    return tasks.filter(t => t.assignedTo === currentUser.id || t.createdBy === currentUser.id);
  }, [tasks, currentUser, isManagerOrSama]);

  const salesStats = useMemo(() => {
    const total = visiblePayments.reduce((acc: number, p: Payment) => acc + (Number(p.amount) || 0), 0);
    const privateSold = visiblePayments.filter((p: Payment) => p.packageType?.toLowerCase().includes('private') || p.packageType?.toLowerCase().includes('pt')).length;
    const groupSold = visiblePayments.filter((p: Payment) => p.packageType?.toLowerCase().includes('group') || p.packageType?.toLowerCase().includes('gt')).length;
    
    const currentMonthStr = new Date().toISOString().substring(0, 7); 

    let targetAmount = salesTarget?.targetAmount || 50000;

    if (currentUser?.role === 'rep') {
      const personalTarget = userTargets.find((t: UserSalesTarget) => t.userId === currentUser.id && t.month === currentMonthStr);
      if (personalTarget) {
        targetAmount = personalTarget.targetAmount;
      } else if (currentUser.salesTarget) {
        targetAmount = currentUser.salesTarget;
      }
    } else {
      const allMonthTargets = userTargets.filter((t: UserSalesTarget) => t.month === currentMonthStr);
      if (allMonthTargets.length > 0) {
        targetAmount = allMonthTargets.reduce((sum: number, t: UserSalesTarget) => sum + t.targetAmount, 0);
      }
    }

    return {
      targetAmount,
      currentAmount: total,
      privatePackagesSold: privateSold,
      groupPackagesSold: groupSold
    };
  }, [visiblePayments, salesTarget, currentUser, userTargets]);


  const selfCheckIn = useCallback(async (identifier: string, pin: string, branch: Branch) => {
    // Server-authoritative check-in: the server validates the daily PIN,
    // resolves the member, checks double check-in, records attendance, and
    // decrements sessions — so no Firestore rule grants are needed here.
    try {
      const res = await fetch('/api/attendance/self-checkin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: identifier.trim(), pin: pin.trim(), branch })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        console.error('[Check-in] Server error:', data?.error || res.status);
        return { success: false, message: 'Failed to record attendance. Please ask staff for help.' };
      }
      return { success: data.success === true, message: data.message || '' };
    } catch (err) {
      console.error('[Check-in] Network error:', err);
      return { success: false, message: 'Failed to record attendance. Please ask staff for help.' };
    }
  }, []);

  const wipeSystem = useCallback(async () => {
    if (!isManagerOrSama) return;
    console.warn('System wipe initiated!');
    const collections = ['clients', 'payments', 'attendance', 'tasks', 'interactions', 'importBatches'];
    for (const col of collections) {
      const snap = await getDocs(collection(db, col));
      if (snap.empty) continue;
      let batch = writeBatch(db);
      let count = 0;
      for (const d of snap.docs) {
        batch.delete(d.ref);
        count++;
        if (count === 450) {
          await batch.commit();
          batch = writeBatch(db);
          count = 0;
        }
      }
      if (count > 0) await batch.commit();
    }
    console.warn('System wipe complete.');
  }, [isManagerOrSama]);

  const bulkAddPayments = useCallback(async (newPayments: Payment[]) => {
    let batch = writeBatch(db);
    let count = 0;
    for (const p of newPayments) {
      const docRef = doc(collection(db, 'payments'));
      batch.set(docRef, cleanData(p));
      count++;
      if (count === 450) {
        await batch.commit();
        batch = writeBatch(db);
        count = 0;
      }
    }
    if (count > 0) await batch.commit();
  }, []);

  const effectiveCurrentUser = useMemo(
    () =>
      !currentUser
        ? null
        : currentUser.role === effectiveRole
          ? currentUser
          : ({ ...currentUser, role: effectiveRole as any } as User),
    [currentUser, effectiveRole]
  );

  const processPaymentWithGuards = useCallback(
    async (params: PaymentTransactionParams): Promise<void> => {
      const isFinanceOrGm = Boolean(
        effectiveCurrentUser &&
          (isGeneralManagerOrCEO(effectiveCurrentUser) ||
            isFinanceOrAccountantUser(effectiveCurrentUser) ||
            effectiveCurrentUser.role === 'super_admin')
      );
      const isGm = Boolean(
        effectiveCurrentUser &&
          (isGeneralManagerOrCEO(effectiveCurrentUser) || effectiveCurrentUser.role === 'super_admin')
      );
      const { processPaymentTransaction } = await import('./services/transactionService');
      return processPaymentTransaction({
        ...params,
        isFinanceOrGmActor: params.isFinanceOrGmActor ?? isFinanceOrGm,
        ...(isGm && !params.discountApprovalStatus && Number(params.discountValue || 0) > 0
          ? {
              discountApprovalStatus: 'approved' as const,
              discountApprovedBy: effectiveCurrentUser?.id,
              discountApprovedByName: effectiveCurrentUser?.name || effectiveCurrentUser?.email,
              discountApprovedAt: new Date().toISOString(),
            }
          : {}),
      });
    },
    [effectiveCurrentUser]
  );

  const clientsSliceValue = useMemo<ClientsSliceValue>(
    () => ({
      clients: visibleClients,
      allClients: roleScopedClients,
      loadingClients,
      isSearchingClients,
      loadingExpired,
      expiredLoaded,
      fetchExpiredMembers,
    }),
    [
      visibleClients,
      roleScopedClients,
      loadingClients,
      isSearchingClients,
      loadingExpired,
      expiredLoaded,
      fetchExpiredMembers,
    ]
  );

  const attendanceSliceValue = useMemo<AttendanceSliceValue>(
    () => ({ attendances, recordAttendance }),
    [attendances, recordAttendance]
  );

  const paymentsSliceValue = useMemo<PaymentsSliceValue>(
    () => ({
      payments: visiblePayments,
      loadingPayments,
      historicalPaymentsLoaded,
      loadingHistoricalPayments,
      fetchHistoricalPayments,
      addPayment,
      updatePayment,
      deletePayment,
      processPaymentTransaction: processPaymentWithGuards,
    }),
    [
      visiblePayments,
      loadingPayments,
      historicalPaymentsLoaded,
      loadingHistoricalPayments,
      fetchHistoricalPayments,
      addPayment,
      updatePayment,
      deletePayment,
      processPaymentWithGuards,
    ]
  );

  const appDataValue = useMemo<AppDataContextType>(() => ({
    currentUser: effectiveCurrentUser,
    users,
    logout,
    clients: visibleClients,
    allClients: roleScopedClients,
    loadingClients,
    isSearchingClients,
    loadingExpired,
    expiredLoaded,
    fetchExpiredMembers,
    salesTarget: salesStats,
    payments: visiblePayments,
    loadingPayments,
    historicalPaymentsLoaded,
    loadingHistoricalPayments,
    fetchHistoricalPayments,
    ptPackageRecords,
    tasks: visibleTasks,
    allTasks,
    packages,
    loadingPackages,
    packagesError,
    coaches,
    importBatches,
    userTargets,
    setClientLookupQuery,
    addClient,
    bulkAddClients,
    updateClient,
    deleteClient,
    deleteMultipleClients,
    updateUser,
    deleteUser,
    inviteUser,
    addComment,
    addInteraction,
    addPayment,
    updateSalesTarget,
    updateUserTarget,
    addPTPackageRecord,
    updatePTPackageRecord,
    addTask,
    updateTask,
    deleteTask,
    addPackage,
    updatePackage,
    togglePackageHold,
    deletePackage,
    restorePackage,
    addCoach,
    updateCoach,
    deleteCoach,
    createPortalAccountForCoach,
    addImportBatch,
    rollbackImport,
    isAuthReady,
    branding,
    updateBranding,
    features,
    updateFeatures,
    previewRole,
    setPreviewRole,
    effectiveRole,
    attendances,
    recordAttendance,
    deletePayment,
    updatePayment,
    wipeSystem,
    bulkAddPayments,
    canDeletePayments,
    canAccessSettings,
    canViewGlobalDashboard,
    canDeleteRecords,
    canAssignLeads,
    recalculateAllPackages,
    selfCheckIn,
    commissionRates,
    updateCommissionRates,
    defaultPayoutRates,
    updateDefaultPayoutRates,
    isManagerOrSama: ['super_admin', 'crm_admin', 'manager'].includes(effectiveRole || ''),
    branches,
    updateBranches,
    processPaymentTransaction: processPaymentWithGuards,
    fetchClientDetails,
    createClientAccount,
    resetClientPortalPassword,
    permissionTemplates,
    createPermissionTemplate,
    updatePermissionTemplate,
    deletePermissionTemplate,
    can,
    canAny,
    canAll,
    userPermissions,
    salesPolicy,
    updateSalesPolicy
  }), [
    effectiveCurrentUser, effectiveRole, users, visibleClients, roleScopedClients, loadingClients, isSearchingClients,
    loadingExpired, expiredLoaded, fetchExpiredMembers,
    salesStats, visiblePayments, loadingPayments, historicalPaymentsLoaded, loadingHistoricalPayments, fetchHistoricalPayments, ptPackageRecords,
    visibleTasks, allTasks, packages, loadingPackages,
    coaches, importBatches, userTargets, isAuthReady, branding,
    features, updateFeatures, previewRole, attendances, canDeletePayments, canAccessSettings,
    canViewGlobalDashboard, canDeleteRecords, canAssignLeads,
    commissionRates, isManagerOrSama, branches, fetchClientDetails, createClientAccount,
    updatePayment, permissionTemplates, can, canAny, canAll, userPermissions,
    createPermissionTemplate, updatePermissionTemplate, deletePermissionTemplate,
    salesPolicy, updateSalesPolicy
  ]);

  return (
    <AppDataContext.Provider value={appDataValue}>
      {(!importBatchesLatched || !tasksLatched || !targetsLatched || !ptLatched) && (
        <AppTabLatchObserver
          importBatchesLatched={importBatchesLatched}
          tasksLatched={tasksLatched}
          targetsLatched={targetsLatched}
          ptLatched={ptLatched}
          onLatchImportBatches={latchImportBatches}
          onLatchTasks={latchTasks}
          onLatchTargets={latchTargets}
          onLatchPt={latchPt}
        />
      )}
      <ClientsSliceContext.Provider value={clientsSliceValue}>
        <AttendanceSliceContext.Provider value={attendanceSliceValue}>
          <PaymentsSliceContext.Provider value={paymentsSliceValue}>
            {children}
          </PaymentsSliceContext.Provider>
        </AttendanceSliceContext.Provider>
      </ClientsSliceContext.Provider>
    </AppDataContext.Provider>
  );
};

export const useAppData = (): AppDataContextType => {
  const ctx = useContext(AppDataContext);
  if (ctx === undefined) {
    throw new Error('useAppData must be used within an AppProvider');
  }
  return ctx;
};

export const useClientsSlice = (): ClientsSliceValue => {
  const ctx = useContext(ClientsSliceContext);
  if (ctx === undefined) {
    throw new Error('useClientsSlice must be used within an AppProvider');
  }
  return ctx;
};

export const useAttendanceSlice = (): AttendanceSliceValue => {
  const ctx = useContext(AttendanceSliceContext);
  if (ctx === undefined) {
    throw new Error('useAttendanceSlice must be used within an AppProvider');
  }
  return ctx;
};

export const usePaymentsSlice = (): PaymentsSliceValue => {
  const ctx = useContext(PaymentsSliceContext);
  if (ctx === undefined) {
    throw new Error('usePaymentsSlice must be used within an AppProvider');
  }
  return ctx;
};

export const useAppContext = (): AppContextType => {
  const data = useAppData();
  const nav = useAppNavigation();
  const search = useHeaderSearch();
  return useMemo<AppContextType>(
    () => ({
      ...data,
      ...nav,
      ...search,
    }),
    [data, nav, search]
  );
};

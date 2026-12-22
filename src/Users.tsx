import React, { useState } from 'react';
import { useAuth } from './contexts/AuthContext';
import { useSettings } from './contexts/SettingsContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { UserRole, User, InzanDepartment, InzanJobTitle, UiModePolicy } from './types';
import { canUserAccessAdvancedMode, getEffectiveUiModePolicy } from './utils/uiMode';
import { Shield, User as UserIcon, Plus, Trash2, Edit, BarChart, Clock, KeyRound, Loader2, CheckCircle2, RotateCcw, Search, Building2, Sliders, SlidersHorizontal, Sparkles, Lock, Layers, Archive, ArchiveRestore, MoreVertical, Dumbbell, AlertCircle, Copy, AlertTriangle, Link2, Mail } from 'lucide-react';
import {
  detectCoachStaffDuplicate,
  isExplicitCoachOrFitnessManagerRole,
  isRealPersonalEmail,
  mergeDistinctPhones,
  type CoachStaffDuplicateMatch,
} from './utils/coachDirectory';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import Coaches from './Coaches';
import { isArchivedStaff, type StaffHistorySummary } from './utils/staffLifecycle';
import { toast } from 'sonner';
import { formatDistanceToNow, parseISO } from 'date-fns';
import { safeFormatDistanceToNow } from './utils/dateUtils';
import { UserPerformanceDialog } from './components/UserPerformanceDialog';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { auth, db, getTenantId } from './firebase';
import { collection, getDocs } from 'firebase/firestore';

import {
  INZAN_DEPARTMENTS,
  INZAN_JOB_TITLES,
  canViewExecutivePayroll,
  getManagementTierForJobTitle,
} from './utils/inzanOrg';
import { isGhostOrUnassignedTeamMember } from './utils/inzanLeaderboardRules';
import { TRANSFER_ACCOUNT_PRESET } from './utils/liveWorkoutSync';
import { useAppContext } from './context';
import { PermissionTemplatesTab } from './components/PermissionTemplatesTab';
import { PermissionMatrixEditor } from './components/PermissionMatrixEditor';
import { BulkStaffImportModal } from './components/BulkStaffImportModal';
import { StaffCoachMappingModal } from './components/StaffCoachMappingModal';
import { 
  syncLegacyFlags, 
  DEFAULT_ROLE_PERMISSIONS, 
  ALL_PERMISSIONS_FALSE,
  PERMISSION_DEFINITIONS,
  getRecommendedTemplateIdForJobTitle,
  hasPermission,
  isGeneralManagerOrCEO,
  isSalesManagerUser,
  isFitnessManagerUser
} from './utils/permissions';

export default function Users({ initialTab = 'staff' }: { initialTab?: 'staff' | 'coaches' | 'members' | 'templates' } = {}) {
  const { users, currentUser, updateUser, inviteUser, deleteUser, archiveUser, restoreUser, getStaffHistorySummary, activatePendingUser, passwordResetRequests, approvePasswordResetRequest, denyPasswordResetRequest } = useAuth();
  const [activeUsersTab, setActiveUsersTab] = useState<'staff' | 'coaches' | 'members' | 'templates'>(initialTab);
  const [archiveTargetUser, setArchiveTargetUser] = useState<User | null>(null);
  const [archiveReason, setArchiveReason] = useState('');
  const [archivingBusy, setArchivingBusy] = useState(false);
  const [deleteTargetUser, setDeleteTargetUser] = useState<User | null>(null);
  const [deleteHistory, setDeleteHistory] = useState<StaffHistorySummary | null>(null);
  const [checkingDeleteHistory, setCheckingDeleteHistory] = useState(false);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [restoringUserId, setRestoringUserId] = useState<string | null>(null);
  const { 
    permissionTemplates, 
    createPermissionTemplate, 
    updatePermissionTemplate, 
    deletePermissionTemplate,
    can,
    features,
    coaches,
    clients,
  } = useAppContext();
  const { branches } = useSettings();
  const isInzan = getTenantId() === 'inzanathletics';
  const showAdvancedMatrix = features?.advancedPermissionMatrix !== false;
  const showDepartmentOrg = features?.commercialGymWorkspaces !== undefined ? features.commercialGymWorkspaces : isInzan;
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [isBulkImportOpen, setIsBulkImportOpen] = useState(false);
  const [isCoachMappingOpen, setIsCoachMappingOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRecoveryEmail, setInviteRecoveryEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [invitePhone, setInvitePhone] = useState('');
  const [inviteSecondaryPhone, setInviteSecondaryPhone] = useState('');
  const [isLinkingInviteDuplicate, setIsLinkingInviteDuplicate] = useState(false);
  const [inviteRole, setInviteRole] = useState<UserRole>('rep');
  const [inviteBranch, setInviteBranch] = useState('');
  const [inviteTarget, setInviteTarget] = useState('');
  const [inviteStatus, setInviteStatus] = useState<'working' | 'nonworking'>('working');
  const [inviteDepartment, setInviteDepartment] = useState<string>('');
  const [inviteJobTitle, setInviteJobTitle] = useState<string>('');
  const [inviteTrainerType, setInviteTrainerType] = useState<string>('Full-Time');
  const [invitePermissionTemplateId, setInvitePermissionTemplateId] = useState<string>('');
  const [inviteUseCustomOverrides, setInviteUseCustomOverrides] = useState<boolean>(false);
  const [inviteCustomPermissions, setInviteCustomPermissions] = useState<Record<string, boolean>>({});
  const [inviteUiModePolicy, setInviteUiModePolicy] = useState<UiModePolicy>('simple_only');
  const [inviteCanTransferLeads, setInviteCanTransferLeads] = useState(false);
  const [inviteCanBlacklistMembers, setInviteCanBlacklistMembers] = useState(false);
  const [isInviting, setIsInviting] = useState(false);
  const [isCreatingTransferAcct, setIsCreatingTransferAcct] = useState(false);
  const [transferAcctCreatedCreds, setTransferAcctCreatedCreds] = useState<{ email: string; password: string } | null>(null);
  const existingTransferUser = React.useMemo(
    () => users.find((u) => String(u.email || '').trim().toLowerCase() === TRANSFER_ACCOUNT_PRESET.email),
    [users]
  );

  const handleProvisionTransferAccount = async () => {
    if (existingTransferUser) {
      toast.info(`Transfer account already exists (${existingTransferUser.email}).`);
      return;
    }
    setIsCreatingTransferAcct(true);
    try {
      await inviteUser(
        TRANSFER_ACCOUNT_PRESET.email,
        TRANSFER_ACCOUNT_PRESET.role,
        TRANSFER_ACCOUNT_PRESET.name,
        undefined,
        TRANSFER_ACCOUNT_PRESET.permissionTemplateId,
        {
          department: TRANSFER_ACCOUNT_PRESET.department,
          jobTitle: TRANSFER_ACCOUNT_PRESET.jobTitle,
          status: 'working',
          uiModePolicy: TRANSFER_ACCOUNT_PRESET.uiModePolicy,
          excludeFromSalesLeaderboard: TRANSFER_ACCOUNT_PRESET.excludeFromSalesLeaderboard,
          managedBy: TRANSFER_ACCOUNT_PRESET.managedBy,
          customPermissions: TRANSFER_ACCOUNT_PRESET.customPermissions,
          can_transfer_leads: true,
          can_blacklist_members: true,
          can_assign_leads: true,
          can_view_global_dashboard: true,
          can_access_settings_and_history: true,
        }
      );
      setTransferAcctCreatedCreds({ email: TRANSFER_ACCOUNT_PRESET.email, password: '12345678' });
      toast.success('Created Transfer Sales Management account for Adel (transfer@inzan.com)!');
    } catch (err: any) {
      console.error('[Users] Transfer account creation failed:', err);
      toast.error(`Failed to create Transfer account: ${err?.message || String(err)}`);
    } finally {
      setIsCreatingTransferAcct(false);
    }
  };
  const [activatingUserId, setActivatingUserId] = useState<string | null>(null);
  const [activatedUserId, setActivatedUserId] = useState<string | null>(null);
  const [approvingResetId, setApprovingResetId] = useState<string | null>(null);
  const [approvedResetId, setApprovedResetId] = useState<string | null>(null);
  const [forcingResetUserId, setForcingResetUserId] = useState<string | null>(null);
  
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editBranch, setEditBranch] = useState('');
  const [editTarget, setEditTarget] = useState('');
  const [editPermissionTemplateId, setEditPermissionTemplateId] = useState<string>('');
  const [editUseCustomOverrides, setEditUseCustomOverrides] = useState<boolean>(false);
  const [editCustomPermissions, setEditCustomPermissions] = useState<Record<string, boolean>>({});
  const [editCanDeletePayments, setEditCanDeletePayments] = useState(false);
  const [editCanViewGlobalDashboard, setEditCanViewGlobalDashboard] = useState(false);
  const [editCanAccessSettings, setEditCanAccessSettings] = useState(false);
  const [editPhone, setEditPhone] = useState('');
  const [editSecondaryPhone, setEditSecondaryPhone] = useState('');
  const [editRecoveryEmail, setEditRecoveryEmail] = useState('');
  const [editClientRecordId, setEditClientRecordId] = useState('');
  const [editStatus, setEditStatus] = useState<'working' | 'nonworking'>('working');
  const [editDepartment, setEditDepartment] = useState<string>('');
  const [editJobTitle, setEditJobTitle] = useState<string>('');
  const [editTrainerType, setEditTrainerType] = useState<string>('Full-Time');
  const [editUiModePolicy, setEditUiModePolicy] = useState<UiModePolicy>('simple_only');
  const [editLeaderboardPolicy, setEditLeaderboardPolicy] = useState<'auto' | 'include' | 'exclude'>('auto');
  const [editCanTransferLeads, setEditCanTransferLeads] = useState(false);
  const [editCanBlacklistMembers, setEditCanBlacklistMembers] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<User[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  const [staffSearchQuery, setStaffSearchQuery] = useState('');
  const [staffRoleFilter, setStaffRoleFilter] = useState<string>('all');
  const [staffBranchFilter, setStaffBranchFilter] = useState<string>('all');
  const [staffStatusFilter, setStaffStatusFilter] = useState<'working' | 'nonworking' | 'never_logged_in' | 'all'>('working');
  const [staffHygieneFilter, setStaffHygieneFilter] = useState<'all' | 'ghost'>('all');

  const hasEverSignedIn = (u: User) => Boolean(u.lastSeen || (u as any).lastLoginAt || (u as any).lastSignInAt);
  const workingUsersCount = React.useMemo(() => users.filter(u => !isArchivedStaff(u)).length, [users]);
  const archivedUsersCount = React.useMemo(() => users.filter(u => isArchivedStaff(u)).length, [users]);
  const neverLoggedInCount = React.useMemo(() => users.filter(u => !isArchivedStaff(u) && !hasEverSignedIn(u)).length, [users]);
  const availableBranches = React.useMemo(() => {
    const set = new Set<string>(branches.filter(Boolean));
    users.forEach(u => { if (u.branch && u.branch.trim()) set.add(u.branch.trim()); });
    if (isInzan) set.add('Garden 8');
    return Array.from(set).sort();
  }, [branches, users, isInzan]);

  const ghostAccountsCount = React.useMemo(
    () => users.filter(u => !isArchivedStaff(u) && isGhostOrUnassignedTeamMember(u)).length,
    [users]
  );

  const linkedCoachByUserId = React.useMemo(() => {
    const map = new Map<string, typeof coaches[number]>();
    for (const c of coaches || []) {
      if (c?.userId && !map.has(c.userId)) {
        map.set(c.userId, c);
      }
    }
    return map;
  }, [coaches]);

  const getEffectiveLoginBadgeId = React.useCallback(
    (u: User): { label: string; kind: 'coach' | 'staff' } | null => {
      const linkedCoach = linkedCoachByUserId.get(u.id);
      const rawCoachId = linkedCoach?.coachId || u.coachId;
      if (rawCoachId && /^COACH-\d+$/i.test(rawCoachId)) {
        return { label: rawCoachId.toUpperCase(), kind: 'coach' };
      }
      if (isExplicitCoachOrFitnessManagerRole(u.role, u.isFitnessManager) && rawCoachId) {
        return { label: String(rawCoachId).toUpperCase(), kind: 'coach' };
      }
      if (u.staffId && /^STAFF-\d+$/i.test(u.staffId)) {
        return { label: u.staffId.toUpperCase(), kind: 'staff' };
      }
      return null;
    },
    [linkedCoachByUserId]
  );

  const inviteDuplicateMatches = React.useMemo(() => {
    if (!isInviteOpen) return [];
    return detectCoachStaffDuplicate(
      {
        name: inviteName,
        email: inviteEmail,
        phone: invitePhone,
        secondaryPhone: inviteSecondaryPhone,
        role: inviteRole,
        isInzan,
      },
      users,
      coaches,
      clients
    );
  }, [
    isInviteOpen,
    inviteName,
    inviteEmail,
    invitePhone,
    inviteSecondaryPhone,
    inviteRole,
    isInzan,
    users,
    coaches,
    clients,
  ]);

  const handleLinkInviteDuplicate = async (match: CoachStaffDuplicateMatch) => {
    if (!match.userId && !match.user) {
      toast.error('Please link from the Coaches & Instructors tab to generate their Staff login first.');
      return;
    }
    const targetUid = match.userId || match.user!.id;
    const existingUser = users.find((u) => u.id === targetUid) || match.user;
    setIsLinkingInviteDuplicate(true);
    try {
      const mergedPhones = mergeDistinctPhones(
        existingUser?.phone,
        existingUser?.secondaryPhone,
        match.phone,
        match.secondaryPhone,
        invitePhone,
        inviteSecondaryPhone
      );
      const typedName = inviteName.trim();
      const nextName =
        typedName.split(/\s+/).filter(Boolean).length >
        String(existingUser?.name || match.displayName).split(/\s+/).filter(Boolean).length
          ? typedName
          : existingUser?.name || match.displayName;
      const typedEmail = inviteEmail.trim().toLowerCase();
      const existingEmail = String(existingUser?.email || match.email || '').trim().toLowerCase();
      const nextAliases = Array.from(
        new Set([
          ...(Array.isArray(existingUser?.emailAliases) ? existingUser!.emailAliases! : []),
          ...(typedEmail && typedEmail !== existingEmail ? [typedEmail] : []),
        ])
      );
      const cleanRecovery = inviteRecoveryEmail.trim().toLowerCase();

      await updateUser(targetUid, {
        name: nextName,
        ...(mergedPhones.phone ? { phone: mergedPhones.phone } : {}),
        ...(mergedPhones.secondaryPhone ? { secondaryPhone: mergedPhones.secondaryPhone } : {}),
        ...(nextAliases.length > 0 ? { emailAliases: nextAliases } : {}),
        ...(cleanRecovery ? { recoveryEmail: cleanRecovery, realEmailAttached: isRealPersonalEmail(cleanRecovery) } : {}),
        status: 'working',
      });

      toast.success(
        mergedPhones.secondaryPhone
          ? `Linked & saved ${mergedPhones.secondaryPhone} as 2nd phone on ${nextName} (${match.coachId || match.staffId || 'Existing Account'})!`
          : `Updated existing account ${nextName} (${match.coachId || match.staffId || 'Staff'}) without creating a duplicate!`
      );
      setIsInviteOpen(false);
    } catch (err: any) {
      toast.error(`Failed to link existing account: ${err?.message || String(err)}`);
    } finally {
      setIsLinkingInviteDuplicate(false);
    }
  };

  const filteredStaffUsers = React.useMemo(() => {
    const q = staffSearchQuery.trim().toLowerCase();
    return users.filter(u => {
      const archived = isArchivedStaff(u);
      const loggedIn = hasEverSignedIn(u);
      if (staffRoleFilter !== 'all' && u.role !== staffRoleFilter) return false;
      if (staffBranchFilter === '__unassigned__') {
        if (u.branch && u.branch.trim()) return false;
      } else if (staffBranchFilter !== 'all') {
        const matchesPrimary = (u.branch || '').trim() === staffBranchFilter;
        const matchesAllowed = Array.isArray((u as any).allowedBranches) && (u as any).allowedBranches.includes(staffBranchFilter);
        if (!matchesPrimary && !matchesAllowed) return false;
      }
      if (staffStatusFilter === 'working' && archived) return false;
      if (staffStatusFilter === 'nonworking' && !archived) return false;
      if (staffStatusFilter === 'never_logged_in' && (archived || loggedIn)) return false;
      if (staffHygieneFilter === 'ghost' && !isGhostOrUnassignedTeamMember(u)) return false;
      if (!q) return true;
      const linkedCoach = linkedCoachByUserId.get(u.id);
      const aliasStr = Array.isArray(u.emailAliases) ? u.emailAliases.join(' ') : '';
      const hay = `${u.name || ''} ${u.email || ''} ${u.recoveryEmail || ''} ${aliasStr} ${u.phone || ''} ${u.secondaryPhone || ''} ${linkedCoach?.phone || ''} ${linkedCoach?.secondaryPhone || ''} ${u.coachId || ''} ${linkedCoach?.coachId || ''} ${u.staffId || ''} ${u.role || ''} ${u.department || ''} ${u.jobTitle || ''} ${u.branch || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [users, staffSearchQuery, staffRoleFilter, staffBranchFilter, staffStatusFilter, staffHygieneFilter, linkedCoachByUserId]);

  const hiddenSearchMatchesCount = React.useMemo(() => {
    const q = staffSearchQuery.trim().toLowerCase();
    if (!q || staffStatusFilter === 'all') return 0;
    const totalMatches = users.filter(u => {
      const linkedCoach = linkedCoachByUserId.get(u.id);
      const aliasStr = Array.isArray(u.emailAliases) ? u.emailAliases.join(' ') : '';
      return `${u.name || ''} ${u.email || ''} ${u.recoveryEmail || ''} ${aliasStr} ${u.phone || ''} ${u.secondaryPhone || ''} ${linkedCoach?.phone || ''} ${linkedCoach?.secondaryPhone || ''} ${u.coachId || ''} ${linkedCoach?.coachId || ''} ${u.staffId || ''} ${u.role || ''} ${u.department || ''} ${u.jobTitle || ''} ${u.branch || ''}`.toLowerCase().includes(q);
    }).length;
    return Math.max(0, totalMatches - filteredStaffUsers.length);
  }, [users, staffSearchQuery, staffStatusFilter, filteredStaffUsers.length, linkedCoachByUserId]);

  const [performanceUser, setPerformanceUser] = useState<User | null>(null);

  const hasUsersPageAccess =
    currentUser?.role === 'manager' ||
    currentUser?.role === 'admin' ||
    currentUser?.role === 'super_admin' ||
    currentUser?.role === 'crm_admin' ||
    currentUser?.role === 'fitness_manager' ||
    isGeneralManagerOrCEO(currentUser) ||
    isSalesManagerUser(currentUser) ||
    isFitnessManagerUser(currentUser);

  if (!currentUser || !hasUsersPageAccess) {
    return (
      <div className="flex items-center justify-center h-[400px]">
        <p className="text-muted-foreground">You do not have permission to view this page.</p>
      </div>
    );
  }

  const canChangeRoles = currentUser?.role === 'super_admin' || currentUser?.role === 'crm_admin' || currentUser?.role === 'admin' || isGeneralManagerOrCEO(currentUser);
  const canInviteUsers = canChangeRoles || currentUser?.role === 'manager' || currentUser?.role === 'fitness_manager' || isSalesManagerUser(currentUser) || isFitnessManagerUser(currentUser);

  const handleRoleChange = async (userId: string, newRole: UserRole) => {
    const targetUser = users.find((u) => u.id === userId);
    const updates: Partial<User> = { role: newRole };
    if (newRole !== 'super_admin' && targetUser?.permissionTemplateId === 'sys-super-admin') {
      updates.permissionTemplateId = '';
    }
    if (newRole === 'fitness_manager') {
      updates.isFitnessManager = true;
      updates.department = 'Fitness';
      updates.jobTitle = 'Fitness Manager';
    } else if (newRole === 'coach') {
      updates.isFitnessManager = false;
      updates.department = 'Fitness';
      updates.jobTitle = 'Coach';
    } else if (newRole === 'instructor') {
      updates.isFitnessManager = false;
      updates.department = 'Fitness';
      updates.jobTitle = 'Group Class Instructor';
    }
    try {
      await updateUser(userId, updates);
    } catch (err: any) {
      window.alert('Failed to update role: ' + (err?.message || String(err)));
    }
  };

  const openEditDialog = (user: User) => {
    const linkedCoach = linkedCoachByUserId.get(user.id);
    const mergedPhones = mergeDistinctPhones(
      user.phone,
      user.secondaryPhone,
      linkedCoach?.phone,
      linkedCoach?.secondaryPhone
    );
    setEditingUser(user);
    setEditName(user.name);
    setEditEmail(user.email);
    setEditBranch(user.branch || '');
    setEditTarget(user.salesTarget?.toString() || '');
    setEditPhone(mergedPhones.phone || '');
    setEditSecondaryPhone(mergedPhones.secondaryPhone || '');
    setEditRecoveryEmail(
      user.recoveryEmail || (isRealPersonalEmail(user.email) ? user.email : '')
    );
    setEditClientRecordId(user.clientRecordId || '');
    setEditStatus(user.status || 'working');
    setEditDepartment(user.department || '');
    setEditJobTitle(user.jobTitle || '');
    setEditTrainerType(user.trainerType || 'Full-Time');
    setEditUiModePolicy(getEffectiveUiModePolicy(user));
    setEditLeaderboardPolicy(
      user.includeInSalesLeaderboard ? 'include' : user.excludeFromSalesLeaderboard ? 'exclude' : 'auto'
    );

    // Granular Permissions & Templates
    const templateId = user.permissionTemplateId || '';
    setEditPermissionTemplateId(templateId);

    const hasCustom = !!(user.customPermissions && Object.keys(user.customPermissions).length > 0);
    setEditUseCustomOverrides(hasCustom);

    if (hasCustom && user.customPermissions) {
      setEditCustomPermissions({ ...user.customPermissions });
    } else {
      const template = permissionTemplates.find(t => t.id === templateId);
      const initialPerms = template?.permissions || DEFAULT_ROLE_PERMISSIONS[user.role] || ALL_PERMISSIONS_FALSE;
      setEditCustomPermissions({ ...initialPerms });
    }

    setEditCanDeletePayments(user.can_delete_payments || false);
    setEditCanViewGlobalDashboard(user.can_view_global_dashboard || false);
    setEditCanAccessSettings(user.can_access_settings_and_history || false);
    const tplMap = Object.fromEntries(permissionTemplates.map(t => [t.id, t]));
    setEditCanTransferLeads(hasPermission(user, 'leads.transfer', tplMap));
    setEditCanBlacklistMembers(hasPermission(user, 'members.blacklist', tplMap));
  };

  const handleUpdateUserDetails = () => {
    if (editingUser) {
      const mergedPhones = mergeDistinctPhones(editPhone, editSecondaryPhone);
      const cleanRecovery = editRecoveryEmail.trim().toLowerCase();
      const updates: Partial<User> = {
        name: editName.trim() || editingUser.name,
        email: editEmail.trim() || editingUser.email,
        phone: mergedPhones.phone || undefined,
        secondaryPhone: mergedPhones.secondaryPhone || '',
        ...(editingUser.role !== 'client'
          ? {
              recoveryEmail: cleanRecovery || '',
              realEmailAttached:
                isRealPersonalEmail(editEmail.trim()) || isRealPersonalEmail(cleanRecovery),
            }
          : {}),
      };

      if (editingUser.role === 'client') {
        updates.clientRecordId = editClientRecordId || undefined;
      } else {
        updates.branch = editBranch || undefined;
        const editingIsExecutive =
          isInzan && getManagementTierForJobTitle(editingUser.jobTitle) === 'executive';
        if (!editingIsExecutive || canViewExecutivePayroll(currentUser)) {
          updates.salesTarget = editTarget ? parseFloat(editTarget) : undefined;
        }
        updates.status = editStatus;
        updates.uiModePolicy = editUiModePolicy;
        updates.includeInSalesLeaderboard = editLeaderboardPolicy === 'include';
        updates.excludeFromSalesLeaderboard = editLeaderboardPolicy === 'exclude';
        if (editUiModePolicy === 'simple_only') {
          updates.preferredUiMode = 'simple';
        }

        // Granular Permissions & Templates
        updates.permissionTemplateId = editPermissionTemplateId || undefined;
        updates.can_transfer_leads = editCanTransferLeads;
        updates.can_blacklist_members = editCanBlacklistMembers;
        if (!showAdvancedMatrix) {
          updates.can_view_global_dashboard = editCanViewGlobalDashboard;
          updates.can_delete_payments = editCanDeletePayments;
          updates.can_access_settings_and_history = editCanAccessSettings;
        } else if (editUseCustomOverrides) {
          const mergedCustom = {
            ...editCustomPermissions,
            'leads.transfer': editCanTransferLeads,
            'members.blacklist': editCanBlacklistMembers,
          };
          updates.customPermissions = mergedCustom;
          const legacy = syncLegacyFlags(mergedCustom);
          Object.assign(updates, legacy);
        } else {
          updates.customPermissions = undefined;
          const template = permissionTemplates.find(t => t.id === editPermissionTemplateId);
          const effective = template?.permissions || DEFAULT_ROLE_PERMISSIONS[editingUser.role] || {};
          const legacy = syncLegacyFlags(effective);
          Object.assign(updates, legacy);
          updates.can_transfer_leads = editCanTransferLeads;
          updates.can_blacklist_members = editCanBlacklistMembers;
        }

        if (editDepartment) {
          updates.department = (editDepartment as InzanDepartment) || undefined;
          updates.jobTitle = (editJobTitle as InzanJobTitle) || undefined;
          if (editDepartment === 'Fitness') {
            updates.trainerType = (editTrainerType as 'Full-Time' | 'Part-Time') || undefined;
          }
        } else {
          updates.department = undefined;
          updates.jobTitle = undefined;
        }
      }

      updateUser(editingUser.id, updates);
      
      // Update in searchResults state so the UI reflects the changes immediately
      setSearchResults(prev => prev.map(r => r.id === editingUser.id ? { ...r, ...updates } : r));
      
      setEditingUser(null);
    }
  };

  const handleMemberSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const term = searchQuery.trim();
    if (!term) {
      setSearchResults([]);
      return;
    }
    setIsSearching(true);
    try {
      const snap = await getDocs(collection(db, 'users'));
      const allUsers: User[] = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as User));

      const results: User[] = [];
      const termLower = term.toLowerCase();
      const capitalizedTerm = term.charAt(0).toUpperCase() + term.slice(1);

      allUsers.forEach((u: User) => {
        if (u.role !== 'client' && u.role !== 'coach') return;
        let match = false;

        if (/^\d+$/.test(term)) {
          match = String(u.clientRecordId || '') === term || String(u.coachId || '') === term || String(u.phone || '').includes(term);
        } else {
          const hay = `${u.name || ''} ${u.email || ''} ${u.clientRecordId || ''} ${u.coachId || ''}`.toLowerCase();
          match = hay.includes(termLower);
        }

        if (match && !results.some(r => r.id === u.id)) {
          results.push(u);
        }
      });
      
      setSearchResults(results);
    } catch (err: any) {
      console.error("Error searching member portal users:", err);
      window.alert("Failed to search members: " + (err.message || String(err)));
    } finally {
      setIsSearching(false);
    }
  };

  const handleOpenDeleteCheck = async (target: User) => {
    setDeleteTargetUser(target);
    setDeleteHistory(null);
    setCheckingDeleteHistory(true);
    try {
      const summary = await getStaffHistorySummary(target);
      setDeleteHistory(summary);
    } catch (err: any) {
      toast.error('Failed to check account history: ' + (err?.message || String(err)));
      setDeleteHistory({
        userId: target.id,
        hasSignedIn: Boolean(target.lastSeen),
        lastSeen: target.lastSeen || null,
        counts: { attendance: 0, classSchedules: 0, sessions: 0, payments: 0, notes: 0, auditLogs: 0, assignedClients: 0, tasks: 0 },
        totalRecords: 0,
        canDelete: false,
        reasons: ['Unable to verify history right now. Use Archive instead.'],
      });
    } finally {
      setCheckingDeleteHistory(false);
    }
  };

  const handleConfirmArchive = async () => {
    if (!archiveTargetUser) return;
    setArchivingBusy(true);
    try {
      await archiveUser(archiveTargetUser.id, archiveReason.trim() || undefined);
      toast.success(`${archiveTargetUser.name} archived. All historical records stay intact.`);
      setArchiveTargetUser(null);
      setArchiveReason('');
    } catch (err: any) {
      toast.error('Failed to archive staff member: ' + (err?.message || String(err)));
    } finally {
      setArchivingBusy(false);
    }
  };

  const handleRestoreUser = async (target: User) => {
    setRestoringUserId(target.id);
    try {
      await restoreUser(target.id);
      toast.success(`${target.name} restored to active Working staff.`);
    } catch (err: any) {
      toast.error('Failed to restore staff member: ' + (err?.message || String(err)));
    } finally {
      setRestoringUserId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTargetUser) return;
    setDeletingBusy(true);
    try {
      await deleteUser(deleteTargetUser.id);
      toast.success(`Deleted empty account: ${deleteTargetUser.name}`);
      setDeleteTargetUser(null);
      setDeleteHistory(null);
    } catch (err: any) {
      toast.error(err?.message || 'Delete blocked. Archive instead.');
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleForcePasswordReset = async (user: User) => {
    if (!window.confirm(`Force reset password for ${user.name}?\n\nThis will reset their password to "12345678" and they will be required to change it on next login.`)) return;

    setForcingResetUserId(user.id);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error("No authorization token found. You must be signed in.");

      const response = await fetch('/api/tenant/reset-user-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ targetUserId: user.id })
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || `Server returned ${response.status}`);
      }

      window.alert(`Done! ${user.name}'s password has been reset to "12345678". They will be prompted to change it on next login.`);
    } catch (err: any) {
      window.alert(`Failed to reset password: ${err?.message || 'Unknown error'}`);
    } finally {
      setForcingResetUserId(null);
    }
  };

  const handleActivatePending = async (user: User) => {
    if (!window.confirm(`Create a login account for ${user.name} (${user.email})?\n\nThey will be able to sign in with email + password "12345678". They should change this after first login.`)) return;
    setActivatingUserId(user.id);
    try {
      await activatePendingUser(user.id, user.email, user.role, user.name);
      setActivatedUserId(user.id);
      setTimeout(() => setActivatedUserId(null), 3000);
      window.alert(`Done! ${user.name} (${user.email}) has been activated with default password "12345678".`);
    } catch (err: any) {
      window.alert(`Failed to activate account: ${err?.message || 'Unknown error'}`);
    } finally {
      setActivatingUserId(null);
    }
  };

  const getRoleBadge = (role: UserRole) => {
    switch (role) {
      case 'manager': return <Badge className="bg-purple-500"><Shield className="w-3 h-3 mr-1" /> Manager</Badge>;
      case 'admin': return <Badge className="bg-blue-500">Admin</Badge>;
      case 'super_admin': return <Badge className="bg-red-500"><Shield className="w-3 h-3 mr-1" /> Super Admin</Badge>;
      case 'crm_admin': return <Badge className="bg-emerald-500"><Shield className="w-3 h-3 mr-1" /> CRM Admin</Badge>;
      case 'fitness_manager': return <Badge className="bg-amber-600 text-white"><Shield className="w-3 h-3 mr-1" /> Fitness Manager</Badge>;
      case 'studio_manager': return <Badge className="bg-cyan-600 text-white"><Shield className="w-3 h-3 mr-1" /> Studio Manager</Badge>;
      case 'coach': return <Badge className="bg-indigo-600 text-white">Coach</Badge>;
      case 'rep': return <Badge variant="secondary">Sales / Rep</Badge>;
      default: return <Badge variant="outline">{role}</Badge>;
    }
  };

  const openInviteModal = () => {
    setInviteEmail('');
    setInviteRecoveryEmail('');
    setInviteName('');
    setInvitePhone('');
    setInviteSecondaryPhone('');
    setInviteRole('rep');
    setInviteBranch('');
    setInviteTarget('');
    setInviteStatus('working');
    setInviteDepartment('');
    setInviteJobTitle('');
    setInviteTrainerType('Full-Time');

    const repTemplate = permissionTemplates.find(t => t.baseRole === 'rep') || permissionTemplates.find(t => t.id === 'sales-rep');
    const templateId = repTemplate?.id || '';
    setInvitePermissionTemplateId(templateId);
    setInviteUseCustomOverrides(false);

    const basePerms = repTemplate?.permissions || DEFAULT_ROLE_PERMISSIONS['rep'] || ALL_PERMISSIONS_FALSE;
    setInviteCustomPermissions({ ...basePerms });
    setInviteCanTransferLeads(!!basePerms['leads.transfer']);
    setInviteCanBlacklistMembers(!!basePerms['members.blacklist']);
    setIsInviteOpen(true);
  };

  const handleInviteRoleChange = (newRole: UserRole) => {
    setInviteRole(newRole);
    if (!inviteUseCustomOverrides) {
      const matchingTpl = permissionTemplates.find(t => t.baseRole === newRole);
      if (matchingTpl) {
        setInvitePermissionTemplateId(matchingTpl.id);
        setInviteCustomPermissions({ ...matchingTpl.permissions });
        setInviteCanTransferLeads(!!matchingTpl.permissions['leads.transfer']);
        setInviteCanBlacklistMembers(!!matchingTpl.permissions['members.blacklist']);
      } else {
        setInvitePermissionTemplateId('');
        const rolePerms = DEFAULT_ROLE_PERMISSIONS[newRole] || ALL_PERMISSIONS_FALSE;
        setInviteCustomPermissions({ ...rolePerms });
        setInviteCanTransferLeads(!!rolePerms['leads.transfer']);
        setInviteCanBlacklistMembers(!!rolePerms['members.blacklist']);
      }
    }
  };

  const handleInviteTemplateChange = (tplId: string) => {
    setInvitePermissionTemplateId(tplId);
    if (!inviteUseCustomOverrides) {
      const template = permissionTemplates.find(t => t.id === tplId);
      const basePerms = template?.permissions || (inviteRole ? DEFAULT_ROLE_PERMISSIONS[inviteRole] : undefined) || ALL_PERMISSIONS_FALSE;
      setInviteCustomPermissions({ ...basePerms });
      setInviteCanTransferLeads(!!basePerms['leads.transfer']);
      setInviteCanBlacklistMembers(!!basePerms['members.blacklist']);
    }
  };

  const handleInvite = async () => {
    const cleanEmail = inviteEmail.trim().toLowerCase();
    const cleanName = inviteName.trim();

    if (!cleanEmail) {
      window.alert("Please enter a valid email address.");
      return;
    }
    if (!cleanName) {
      window.alert("Please enter the user's full name.");
      return;
    }

    setIsInviting(true);
    try {
      let customPermissions: Record<string, boolean> | undefined = undefined;
      let legacy: any = {};

      if (inviteUseCustomOverrides) {
        const merged = {
          ...inviteCustomPermissions,
          'leads.transfer': inviteCanTransferLeads,
          'members.blacklist': inviteCanBlacklistMembers,
        };
        customPermissions = merged;
        legacy = syncLegacyFlags(merged);
      } else {
        const template = permissionTemplates.find(t => t.id === invitePermissionTemplateId);
        const effective = template?.permissions || DEFAULT_ROLE_PERMISSIONS[inviteRole] || {};
        legacy = {
          ...syncLegacyFlags(effective),
          can_transfer_leads: inviteCanTransferLeads,
          can_blacklist_members: inviteCanBlacklistMembers,
        };
      }

      const mergedInvitePhones = mergeDistinctPhones(invitePhone, inviteSecondaryPhone);
      const cleanRecovery = inviteRecoveryEmail.trim().toLowerCase();

      await inviteUser(
        cleanEmail, 
        inviteRole, 
        cleanName, 
        mergedInvitePhones.phone,
        invitePermissionTemplateId || undefined,
        {
          secondaryPhone: mergedInvitePhones.secondaryPhone,
          recoveryEmail: cleanRecovery || (isRealPersonalEmail(cleanEmail) ? cleanEmail : undefined),
          realEmailAttached: isRealPersonalEmail(cleanEmail) || isRealPersonalEmail(cleanRecovery),
          branch: inviteBranch || undefined,
          salesTarget: inviteTarget ? parseFloat(inviteTarget) : undefined,
          status: inviteStatus,
          department: (inviteDepartment as InzanDepartment) || (inviteRole === 'fitness_manager' || inviteRole === 'coach' ? 'Fitness' : inviteRole === 'rep' ? 'Sales' : undefined),
          jobTitle: (inviteJobTitle as InzanJobTitle) || (inviteRole === 'fitness_manager' ? 'Fitness Manager' : undefined),
          trainerType: (inviteDepartment === 'Fitness' || inviteRole === 'fitness_manager' || inviteRole === 'coach') ? (inviteTrainerType as 'Full-Time' | 'Part-Time') : undefined,
          isFitnessManager: inviteRole === 'fitness_manager',
          uiModePolicy: inviteUiModePolicy,
          customPermissions,
          ...legacy
        }
      );

      setIsInviteOpen(false);
      window.alert(`Successfully invited ${cleanName}! An account has been created with default password "12345678".`);
    } catch (err: any) {
      console.error("Invite user failed:", err);
      window.alert(`Failed to invite user: ${err?.message || String(err)}`);
    } finally {
      setIsInviting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <h2 className="text-2xl font-bold tracking-tight">User Management</h2>
      </div>

      <Tabs value={activeUsersTab} onValueChange={(v) => setActiveUsersTab(v as any)} className="space-y-6">
        <TabsList className="flex flex-wrap sm:inline-flex w-full sm:w-fit h-auto bg-muted rounded-lg p-1 gap-1">
          <TabsTrigger value="staff" className="data-[state=active]:bg-background data-[state=active]:shadow-sm px-3 sm:px-4 py-1.5 text-xs sm:text-sm">
            Staff Accounts ({workingUsersCount})
          </TabsTrigger>
          <TabsTrigger value="coaches" className="data-[state=active]:bg-background data-[state=active]:shadow-sm px-3 sm:px-4 py-1.5 text-xs sm:text-sm">
            <Dumbbell className="w-3.5 h-3.5 mr-1.5 inline-block" />
            Coaches &amp; Instructors
          </TabsTrigger>
          <TabsTrigger value="members" className="data-[state=active]:bg-background data-[state=active]:shadow-sm px-3 sm:px-4 py-1.5 text-xs sm:text-sm">
            Member Portal Accounts
          </TabsTrigger>
          {showAdvancedMatrix && (
            <TabsTrigger value="templates" className="data-[state=active]:bg-background data-[state=active]:shadow-sm px-3 sm:px-4 py-1.5 text-xs sm:text-sm">
              <Shield className="w-3.5 h-3.5 mr-1.5 inline-block" />
              Permission Templates & Roles
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="coaches" className="m-0 outline-none">
          <Coaches />
        </TabsContent>

        <TabsContent value="staff" className="space-y-6 m-0 outline-none">
          {transferAcctCreatedCreds && (
            <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5 text-xs">
                <p className="font-black uppercase tracking-wide text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4" />
                  Transfer Management Account Ready (Matched RedGITS trasnfer)
                </p>
                <p className="font-mono text-muted-foreground">
                  Email: <strong className="text-foreground">{transferAcctCreatedCreds.email}</strong> · Default Password: <strong className="text-foreground">{transferAcctCreatedCreds.password}</strong> (must change on first login · excluded from personal rep leaderboards)
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={async () => {
                  await navigator.clipboard.writeText(
                    `Transfer Sales Management Account\nEmail: ${transferAcctCreatedCreds.email}\nDefault Password: ${transferAcctCreatedCreds.password} (must change on first login)`
                  ).catch(() => {});
                  toast.success('Copied Transfer account credentials!');
                }}
                className="h-8 text-xs font-bold border-emerald-500/40 text-emerald-400 shrink-0"
              >
                <Copy className="h-3.5 w-3.5 mr-1" /> Copy Credentials
              </Button>
            </div>
          )}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm text-muted-foreground">Manage CRM access, phone numbers, and target metrics for gym staff.</p>
            </div>
            {canInviteUsers && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {isInzan && (
                    existingTransferUser ? (
                      <Badge variant="outline" className="h-9 px-3 rounded-xl border-emerald-500/40 bg-emerald-500/10 text-emerald-500 font-bold text-xs gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Transfer Account Active ({existingTransferUser.email})
                      </Badge>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={isCreatingTransferAcct}
                        onClick={handleProvisionTransferAccount}
                        className="h-10 rounded-xl border-amber-500/40 text-amber-500 hover:bg-amber-500/10 font-bold text-xs shrink-0"
                      >
                        {isCreatingTransferAcct ? (
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Shield className="mr-1.5 h-3.5 w-3.5" />
                        )}
                        Create Transfer Account (Adel)
                      </Button>
                    )
                  )}
                  <Button type="button" variant="outline" onClick={() => setIsCoachMappingOpen(true)} className="h-10 rounded-xl shrink-0 text-xs font-semibold">
                    <Dumbbell className="mr-1.5 h-4 w-4" /> Map Staff → Coach
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setIsBulkImportOpen(true)} className="h-10 rounded-xl shrink-0 text-xs font-semibold">
                    <Layers className="mr-1.5 h-4 w-4" /> Bulk Import CSV
                  </Button>
                  <Button onClick={openInviteModal} className="h-11 px-5 rounded-xl font-bold shrink-0">
                    <Plus className="mr-2 h-4 w-4" /> Invite User
                  </Button>
                </div>

                <BulkStaffImportModal
                  open={isBulkImportOpen}
                  onOpenChange={setIsBulkImportOpen}
                  existingEmails={new Set(users.map(u => (u.email || '').trim().toLowerCase()).filter(Boolean))}
                  defaultBranch={isInzan ? 'Garden 8' : (branches[0] || '')}
                  inviteUser={inviteUser as any}
                />
                <StaffCoachMappingModal
                  open={isCoachMappingOpen}
                  onOpenChange={setIsCoachMappingOpen}
                  users={users}
                  updateUser={updateUser}
                />

                <Dialog open={isInviteOpen} onOpenChange={setIsInviteOpen}>
                  <DialogContent className="w-[min(96vw,1380px)] !max-w-[calc(100vw-1.5rem)] h-[92dvh] max-h-[92dvh] p-0 flex flex-col gap-0 rounded-3xl border shadow-2xl bg-background overflow-hidden">
                    {/* Sticky Header */}
                    <div className="px-6 py-4 border-b bg-card/80 backdrop-blur-sm flex items-center justify-between shrink-0 pr-14">
                      <div className="flex items-center gap-3">
                        <div className="h-10 w-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center font-bold text-base shrink-0">
                          {inviteName ? inviteName.charAt(0).toUpperCase() : <UserIcon className="h-5 w-5" />}
                        </div>
                        <div>
                          <DialogTitle className="text-lg sm:text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
                            Invite New Staff Member
                            <Badge variant="outline" className="text-xs font-mono uppercase tracking-wider">
                              {inviteRole}
                            </Badge>
                          </DialogTitle>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Create staff profile, configure branch & sales target, and customize granular permissions.
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Main Workbench Body: 2 Columns on Desktop */}
                    <div className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden">
                      <div className="grid grid-cols-1 lg:grid-cols-12 h-full divide-y lg:divide-y-0 lg:divide-x">
                        
                        {/* Left Column: Staff Identity & Profile */}
                        <div className="lg:col-span-4 xl:col-span-4 min-w-0 px-5 sm:px-6 py-5 overflow-y-auto space-y-5 bg-muted/15">
                          {/* Role Selection */}
                          <div className="space-y-1.5 p-3.5 rounded-2xl bg-card border shadow-xs">
                            <Label className="text-xs font-semibold text-foreground flex items-center justify-between">
                              <span>System Role</span>
                              <span className="text-[10px] text-muted-foreground font-mono">Access Level</span>
                            </Label>
                            <Select value={inviteRole} onValueChange={(v) => handleInviteRoleChange(v as UserRole)}>
                              <SelectTrigger className="h-10 rounded-xl bg-background">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="rep">Sales / Rep</SelectItem>
                                <SelectItem value="manager">Manager</SelectItem>
                                <SelectItem value="fitness_manager">Fitness Manager</SelectItem>
                                <SelectItem value="studio_manager">Studio Manager</SelectItem>
                                <SelectItem value="coach">Coach (PT)</SelectItem>
                                <SelectItem value="instructor">Instructor (Classes)</SelectItem>
                                <SelectItem value="kitchen">Kitchen (Earth's Kitchen)</SelectItem>
                                {canInviteUsers && (
                                  <SelectItem value="admin">Admin</SelectItem>
                                )}
                                {canChangeRoles && (
                                  <>
                                    <SelectItem value="crm_admin">CRM Admin</SelectItem>
                                    <SelectItem value="super_admin">Super Admin</SelectItem>
                                  </>
                                )}
                              </SelectContent>
                            </Select>
                          </div>

                          {/* Personal Information Group */}
                          <div className="space-y-3.5">
                            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                              <UserIcon className="h-3.5 w-3.5 text-primary" /> Personal Information
                            </h4>

                            <div className="space-y-1.5">
                              <Label className="text-xs font-semibold">Full Name *</Label>
                              <Input 
                                value={inviteName} 
                                onChange={(e) => setInviteName(e.target.value)} 
                                placeholder="e.g. Maison Mohamed"
                                className="h-10 rounded-xl bg-background"
                              />
                            </div>

                            <div className="space-y-1.5">
                              <Label className="text-xs font-semibold">Login Email Address *</Label>
                              <Input 
                                type="email"
                                value={inviteEmail} 
                                onChange={(e) => setInviteEmail(e.target.value)} 
                                placeholder="e.g. ahmed@gmail.com or user@inzan.com"
                                className="h-11 rounded-xl bg-background"
                              />
                              <p className="text-[11px] text-muted-foreground">
                                Tip: Enter their real Gmail/Outlook here (or below) for $0 free automated email password resets!
                              </p>
                            </div>

                            <div className="space-y-1.5">
                              <Label className="text-xs font-semibold flex items-center gap-1.5">
                                <Mail className="h-3.5 w-3.5 text-emerald-500" />
                                Real Personal Email (Optional — Free Email Resets)
                              </Label>
                              <Input
                                type="email"
                                value={inviteRecoveryEmail}
                                onChange={(e) => setInviteRecoveryEmail(e.target.value)}
                                placeholder="e.g. staff.personal@gmail.com"
                                className="h-11 rounded-xl bg-background"
                              />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3">
                              <div className="space-y-1.5">
                                <Label className="text-xs font-semibold">Primary Mobile Phone Number</Label>
                                <Input 
                                  type="tel"
                                  value={invitePhone} 
                                  onChange={(e) => setInvitePhone(e.target.value)} 
                                  placeholder="e.g. 01151714366"
                                  className="h-11 rounded-xl bg-background"
                                />
                              </div>

                              <div className="space-y-1.5">
                                <Label className="text-xs font-semibold">Secondary Phone Number (Optional)</Label>
                                <Input 
                                  type="tel"
                                  value={inviteSecondaryPhone} 
                                  onChange={(e) => setInviteSecondaryPhone(e.target.value)} 
                                  placeholder="2nd SIM / WhatsApp e.g. 01554368339"
                                  className="h-11 rounded-xl bg-background"
                                />
                                <p className="text-[11px] text-muted-foreground">Staff &amp; coaches can log in with either phone number, Staff/Coach ID, or email.</p>
                              </div>
                            </div>

                            {inviteDuplicateMatches.length > 0 && (
                              <div className="rounded-2xl border-2 border-amber-500/60 bg-amber-500/10 p-3.5 space-y-2.5">
                                <div className="flex items-start gap-2">
                                  <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                                  <div className="space-y-0.5">
                                    <p className="text-xs font-extrabold text-amber-900 dark:text-amber-200">
                                      Stop — Matching Coach or Staff Already Exists!
                                    </p>
                                    <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90">
                                      Save their new phone on the existing profile instead of creating a duplicate:
                                    </p>
                                  </div>
                                </div>
                                <div className="space-y-2">
                                  {inviteDuplicateMatches.slice(0, 2).map((m) => (
                                    <div
                                      key={`${m.userId || ''}-${m.coachDocId || m.displayName}`}
                                      className="rounded-xl border border-amber-500/40 bg-background/95 p-3 space-y-2"
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <span className="font-bold text-xs text-foreground">{m.displayName}</span>
                                          {(m.coachId || m.staffId) && (
                                            <Badge className="font-mono text-[10px] bg-primary/15 text-primary border border-primary/30 px-1.5 py-0">
                                              {m.coachId || m.staffId}
                                            </Badge>
                                          )}
                                          {m.isFitnessManager && (
                                            <Badge className="bg-amber-600 text-white text-[9px] px-1.5 py-0">
                                              Fitness Manager
                                            </Badge>
                                          )}
                                        </div>
                                        {m.assignedMembersCount > 0 && (
                                          <Badge variant="outline" className="text-[10px] font-bold border-emerald-500/40 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10">
                                            {m.assignedMembersCount} Member{m.assignedMembersCount === 1 ? '' : 's'}
                                          </Badge>
                                        )}
                                      </div>
                                      <div className="text-[11px] text-muted-foreground font-mono flex flex-wrap gap-x-2 gap-y-0.5">
                                        {m.email && <span>{m.email}</span>}
                                        {m.phone && <span>• {m.phone}</span>}
                                        {m.secondaryPhone && <span>• 2nd: {m.secondaryPhone}</span>}
                                      </div>
                                      <Button
                                        type="button"
                                        disabled={isLinkingInviteDuplicate}
                                        onClick={() => void handleLinkInviteDuplicate(m)}
                                        className="w-full min-h-[48px] h-12 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs gap-1.5 whitespace-normal py-1.5"
                                      >
                                        <Link2 className="h-3.5 w-3.5 shrink-0" />
                                        <span>
                                          {m.suggestedSecondPhone
                                            ? `Click Here: Link & Save ${m.suggestedSecondPhone} as 2nd Phone on ${m.displayName} (${m.coachId || m.staffId || 'Existing'})`
                                            : `Click Here: Link & Update Existing ${m.displayName} (${m.coachId || m.staffId || 'Account'})`}
                                        </span>
                                      </Button>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Branch & Employment Group */}
                          <div className="space-y-3.5 pt-4 border-t">
                            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                              <Building2 className="h-3.5 w-3.5 text-primary" /> Branch & Targets
                            </h4>

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3">
                              {!(isInzan || branches.length <= 1) && (
                                <div className="space-y-1.5">
                                  <Label className="text-xs font-semibold">Assigned Branch</Label>
                                  <Select value={inviteBranch} onValueChange={(v) => setInviteBranch(v || '')}>
                                    <SelectTrigger className="h-10 rounded-xl bg-background">
                                      <SelectValue placeholder="All Branches" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="">All Branches</SelectItem>
                                      {branches.map(b => (
                                        <SelectItem key={b} value={b}>{b}</SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </div>
                              )}

                              <div className="space-y-1.5">
                                <Label className="text-xs font-semibold">Employment Status</Label>
                                <Select value={inviteStatus} onValueChange={(val: any) => val && setInviteStatus(val)}>
                                  <SelectTrigger className="h-10 rounded-xl bg-background">
                                    <SelectValue placeholder="Select Status" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="working">Working</SelectItem>
                                    <SelectItem value="nonworking">Non-Working</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                            </div>

                            <div className="space-y-1.5">
                              <Label className="text-xs font-semibold">Personal Sales Target (Optional)</Label>
                              <Input 
                                type="number"
                                value={inviteTarget} 
                                onChange={(e) => setInviteTarget(e.target.value)} 
                                placeholder="Leave blank to use global target"
                                className="h-10 rounded-xl bg-background"
                              />
                            </div>
                          </div>

                          {/* Organization & Department Structure */}
                          {showDepartmentOrg && (
                            <div className="space-y-3.5 pt-4 border-t">
                              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                                <Building2 className="h-3.5 w-3.5 text-primary" /> Department & Job Title
                              </h4>

                              <div className="space-y-1.5">
                                <Label className="text-xs font-semibold">Department</Label>
                                <Select 
                                  value={inviteDepartment} 
                                  onValueChange={(val: any) => {
                                    setInviteDepartment(val || '');
                                    setInviteJobTitle('');
                                  }}
                                >
                                  <SelectTrigger className="h-10 rounded-xl bg-background">
                                    <SelectValue placeholder="Select Department" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="">None / Unassigned</SelectItem>
                                    {INZAN_DEPARTMENTS.map(dept => (
                                      <SelectItem key={dept} value={dept}>{dept}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>

                              {inviteDepartment && (
                                <div className="space-y-1.5">
                                  <Label className="text-xs font-semibold">Job Title / Position</Label>
                                  <Select
                                    value={inviteJobTitle}
                                    onValueChange={(val: any) => {
                                      const nextTitle = val || '';
                                      setInviteJobTitle(nextTitle);
                                      const autoTpl = getRecommendedTemplateIdForJobTitle(nextTitle);
                                      if (autoTpl && !inviteUseCustomOverrides) {
                                        handleInviteTemplateChange(autoTpl);
                                      }
                                    }}
                                  >
                                    <SelectTrigger className="h-10 rounded-xl bg-background">
                                      <SelectValue placeholder="Select Job Title" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="">None / Unassigned</SelectItem>
                                      {(INZAN_JOB_TITLES[inviteDepartment as InzanDepartment] || []).map(title => (
                                        <SelectItem key={title} value={title}>{title}</SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </div>
                              )}

                              {inviteDepartment === 'Fitness' && (
                                <div className="space-y-1.5">
                                  <Label className="text-xs font-semibold">Trainer Contract Type</Label>
                                  <Select value={inviteTrainerType} onValueChange={(val: any) => setInviteTrainerType(val || 'Full-Time')}>
                                    <SelectTrigger className="h-10 rounded-xl bg-background">
                                      <SelectValue placeholder="Select Contract Type" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="Full-Time">Full-Time Trainer (1-12)</SelectItem>
                                      <SelectItem value="Part-Time">Part-Time Trainer (1-10)</SelectItem>
                                    </SelectContent>
                                  </Select>
                                </div>
                              )}
                            </div>
                          )}

                          {/* UI / UX Display Mode Policy (Invite) */}
                          <div className="space-y-2.5 pt-4 border-t">
                            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                              <Sparkles className="h-3.5 w-3.5 text-primary" /> UI / UX Display Mode
                            </h4>
                            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-card border">
                              <div>
                                <p className="text-xs font-semibold text-foreground">
                                  {inviteUiModePolicy === 'allow_advanced' ? 'Advanced Mode Allowed' : 'Simple Mode Only (Default)'}
                                </p>
                                <p className="text-[11px] text-muted-foreground">
                                  {inviteUiModePolicy === 'allow_advanced'
                                    ? 'Can switch between Simple Mode and full CRM layout.'
                                    : 'Locked into foolproof Simple Mode.'}
                                </p>
                              </div>
                              <Switch
                                checked={inviteUiModePolicy === 'allow_advanced'}
                                onCheckedChange={(checked) => setInviteUiModePolicy(checked ? 'allow_advanced' : 'simple_only')}
                                aria-label="Allow Advanced Mode"
                              />
                            </div>

                            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-card border">
                              <div>
                                <p className="text-xs font-semibold text-foreground">Transfer &amp; Rotate Leads</p>
                                <p className="text-[11px] text-muted-foreground">
                                  Allow Transfer Leads filter table, Change SalesMan &amp; Rotation Data.
                                </p>
                              </div>
                              <Switch
                                checked={inviteCanTransferLeads}
                                onCheckedChange={(checked) => {
                                  setInviteCanTransferLeads(checked);
                                  setInviteCustomPermissions((prev) => ({ ...prev, 'leads.transfer': checked }));
                                }}
                                aria-label="Transfer Leads Access"
                              />
                            </div>

                            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-card border">
                              <div>
                                <p className="text-xs font-semibold text-foreground">Blacklist / Reject Members</p>
                                <p className="text-[11px] text-muted-foreground">
                                  Allow moving members/leads to Black-List &amp; syncing RedGITS Black-List.
                                </p>
                              </div>
                              <Switch
                                checked={inviteCanBlacklistMembers}
                                onCheckedChange={(checked) => {
                                  setInviteCanBlacklistMembers(checked);
                                  setInviteCustomPermissions((prev) => ({ ...prev, 'members.blacklist': checked }));
                                }}
                                aria-label="Blacklist Members Access"
                              />
                            </div>
                          </div>

                          <p className="text-[11px] text-muted-foreground pt-1">
                            Note: Account created with default password <span className="font-mono font-semibold text-foreground">12345678</span>. User is prompted to change on first login.
                          </p>
                        </div>

                        {/* Right Column: Permissions & Access Engine */}
                        <div className="lg:col-span-8 xl:col-span-8 min-w-0 px-5 sm:px-6 py-5 overflow-y-auto space-y-5 bg-background">
                          {showAdvancedMatrix ? (
                            <>
                              {/* Banner Card */}
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-card border shadow-xs">
                                <div>
                                  <div className="flex items-center gap-2">
                                    <Shield className="h-4 w-4 text-primary" />
                                    <h4 className="font-bold text-sm text-foreground">Operational Permissions & Access</h4>
                                    <Badge variant="outline" className="text-xs font-semibold border-primary/30 text-primary bg-primary/5">
                                      {Object.values(inviteUseCustomOverrides ? inviteCustomPermissions : (permissionTemplates.find(t => t.id === invitePermissionTemplateId)?.permissions || DEFAULT_ROLE_PERMISSIONS[inviteRole] || {})).filter(Boolean).length} / {PERMISSION_DEFINITIONS.length} active
                                    </Badge>
                                  </div>
                                  <p className="text-xs text-muted-foreground mt-1">
                                    Assign an operational template or customize specific user-level permission overrides.
                                  </p>
                                </div>

                                <div className="flex items-center gap-2 bg-muted/60 p-1.5 rounded-xl border shrink-0">
                                  <span className={`text-xs ${!inviteUseCustomOverrides ? 'font-bold text-primary' : 'text-muted-foreground'}`}>
                                    Template
                                  </span>
                                  <Switch
                                    checked={inviteUseCustomOverrides}
                                    onCheckedChange={(checked) => {
                                      setInviteUseCustomOverrides(checked);
                                      if (checked && Object.keys(inviteCustomPermissions).length === 0) {
                                        const template = permissionTemplates.find(t => t.id === invitePermissionTemplateId);
                                        const basePerms = template?.permissions || DEFAULT_ROLE_PERMISSIONS[inviteRole] || ALL_PERMISSIONS_FALSE;
                                        setInviteCustomPermissions({ ...basePerms });
                                      }
                                    }}
                                  />
                                  <span className={`text-xs ${inviteUseCustomOverrides ? 'font-bold text-primary' : 'text-muted-foreground'}`}>
                                    Custom Overrides
                                  </span>
                                </div>
                              </div>

                              {/* Template Selection Dropdown */}
                              <div className="space-y-1.5 p-3.5 rounded-2xl bg-muted/30 border">
                                <div className="flex flex-col gap-1">
                                  <Label className="text-xs font-semibold text-foreground">Assigned Permission Template</Label>
                                  {invitePermissionTemplateId && (
                                    <span className="text-[11px] text-muted-foreground leading-relaxed">
                                      {permissionTemplates.find(t => t.id === invitePermissionTemplateId)?.description || ''}
                                    </span>
                                  )}
                                </div>
                                <Select 
                                  value={invitePermissionTemplateId} 
                                  onValueChange={(val: any) => handleInviteTemplateChange(val || '')}
                                >
                                  <SelectTrigger className="h-10 w-full rounded-xl bg-background">
                                    <SelectValue placeholder="Select a Permission Template..." />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="">Role Defaults (Inherit from {inviteRole})</SelectItem>
                                    {permissionTemplates.map(tpl => (
                                      <SelectItem key={tpl.id} value={tpl.id}>
                                        {tpl.name} {tpl.isSystem ? '• (System Default)' : '• (Custom Template)'}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>

                              {/* Permission Matrix or Preview */}
                              {inviteUseCustomOverrides ? (
                                <div className="space-y-3">
                                  <div className="flex items-center justify-between text-xs px-1 text-muted-foreground">
                                    <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-medium">
                                      <Sparkles className="h-3.5 w-3.5 shrink-0" />
                                      Custom overrides are active. Adjust any of the {PERMISSION_DEFINITIONS.length} checkboxes below.
                                    </span>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      onClick={() => {
                                        const template = permissionTemplates.find(t => t.id === invitePermissionTemplateId);
                                        const basePerms = template?.permissions || DEFAULT_ROLE_PERMISSIONS[inviteRole] || ALL_PERMISSIONS_FALSE;
                                        setInviteCustomPermissions({ ...basePerms });
                                      }}
                                      className="h-7 text-xs text-primary hover:underline px-2.5 rounded-lg"
                                    >
                                      Reset to Template Defaults
                                    </Button>
                                  </div>

                                  <PermissionMatrixEditor
                                    permissions={inviteCustomPermissions}
                                    onChange={setInviteCustomPermissions}
                                    defaultExpanded={false}
                                    singleColumnBelowXl={true}
                                  />
                                </div>
                              ) : (
                                <div className="space-y-3">
                                  <div className="text-xs text-muted-foreground px-1">
                                    Permissions are currently inherited from{' '}
                                    <strong className="text-foreground">
                                      {permissionTemplates.find(t => t.id === invitePermissionTemplateId)?.name || `Default ${inviteRole} role`}
                                    </strong>. Toggle <strong>"Custom Overrides"</strong> above to adjust individual permissions.
                                  </div>
                                  <PermissionMatrixEditor
                                    permissions={
                                      (permissionTemplates.find(t => t.id === invitePermissionTemplateId)?.permissions) ||
                                      (inviteRole ? DEFAULT_ROLE_PERMISSIONS[inviteRole] : undefined) ||
                                      ALL_PERMISSIONS_FALSE
                                    }
                                    onChange={() => {}}
                                    readOnly={true}
                                    defaultExpanded={false}
                                    singleColumnBelowXl={true}
                                  />
                                </div>
                              )}
                            </>
                          ) : (
                            <div className="space-y-4">
                              <div className="p-4 rounded-2xl bg-card border shadow-xs space-y-1">
                                <div className="flex items-center gap-2">
                                  <Shield className="h-4 w-4 text-primary" />
                                  <h4 className="font-bold text-sm text-foreground">Basic Role Permissions</h4>
                                  <Badge variant="outline" className="text-xs font-mono uppercase">{inviteRole}</Badge>
                                </div>
                                <p className="text-xs text-muted-foreground">
                                  Standard role-based access is active. Enable the {PERMISSION_DEFINITIONS.length}-Permission Matrix in Platform Admin Hub if you need granular checkbox overrides.
                                </p>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Sticky Footer */}
                    <div className="px-6 py-3.5 border-t bg-card/90 backdrop-blur-sm flex items-center justify-between shrink-0">
                      <div className="text-xs text-muted-foreground hidden sm:flex items-center gap-1.5">
                        <Shield className="h-3.5 w-3.5 text-primary" /> Changes will be saved to the staff registry.
                      </div>
                      <div className="flex items-center gap-2.5 ml-auto">
                        <Button variant="outline" onClick={() => setIsInviteOpen(false)} disabled={isInviting} className="h-11 rounded-xl px-5 font-semibold">
                          Cancel
                        </Button>
                        <Button onClick={handleInvite} disabled={isInviting} className="h-11 rounded-xl px-6 font-bold">
                          {isInviting ? (
                            <>
                              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              Creating Account...
                            </>
                          ) : (
                            'Send Invitation'
                          )}
                        </Button>
                      </div>
                    </div>
                  </DialogContent>
                </Dialog>
              </>
            )}
          </div>

          {/* Staff Search & Filter Bar */}
          <div className="flex flex-wrap items-center gap-2.5 p-3 rounded-xl border border-border bg-card shadow-xs">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
              <Input
                value={staffSearchQuery}
                onChange={(e) => setStaffSearchQuery(e.target.value)}
                placeholder="Search staff by name, email, phone, role, department, or branch..."
                className="pl-9 h-10 rounded-lg bg-muted/30 border-border/60 text-sm"
              />
              {staffSearchQuery && (
                <button
                  type="button"
                  onClick={() => setStaffSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs font-bold"
                  title="Clear search"
                >
                  ✕
                </button>
              )}
            </div>

            <select
              value={staffRoleFilter}
              onChange={(e) => setStaffRoleFilter(e.target.value)}
              className="h-10 rounded-lg border border-border/60 bg-muted/30 px-3 text-xs sm:text-sm font-medium focus:outline-none focus:ring-1 focus:ring-primary"
              aria-label="Filter by role"
            >
              <option value="all">All Roles ({workingUsersCount} active)</option>
              <option value="rep">Sales / Rep</option>
              <option value="coach">Coach (PT)</option>
              <option value="instructor">Instructor (Classes)</option>
              <option value="sgf_owner">SGF Academy Owner</option>
              <option value="fitness_manager">Fitness Manager</option>
              <option value="studio_manager">Studio Manager</option>
              <option value="kitchen">Earth's Kitchen</option>
              <option value="manager">Manager</option>
              <option value="admin">Admin</option>
              <option value="crm_admin">CRM Admin</option>
              <option value="super_admin">Super Admin</option>
            </select>

            <select
              value={staffBranchFilter}
              onChange={(e) => setStaffBranchFilter(e.target.value)}
              className="h-10 rounded-lg border border-border/60 bg-muted/30 px-3 text-xs sm:text-sm font-medium focus:outline-none focus:ring-1 focus:ring-primary"
              aria-label="Filter by branch"
            >
              <option value="all">All Branches</option>
              {availableBranches.map(b => (
                <option key={b} value={b}>{b}</option>
              ))}
              <option value="__unassigned__">Unassigned Branch</option>
            </select>

            <select
              value={staffStatusFilter}
              onChange={(e) => setStaffStatusFilter(e.target.value as any)}
              className="h-10 rounded-lg border border-border/60 bg-muted/30 px-3 text-xs sm:text-sm font-bold focus:outline-none focus:ring-1 focus:ring-primary"
              aria-label="Filter by employment status"
            >
              <option value="working">Active / Working ({workingUsersCount})</option>
              <option value="never_logged_in">Never Logged In ({neverLoggedInCount})</option>
              <option value="nonworking">Non-Working / Archived ({archivedUsersCount})</option>
              <option value="all">All Statuses ({users.length})</option>
            </select>

            {hiddenSearchMatchesCount > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setStaffStatusFilter('all')}
                className="h-9 text-xs font-semibold text-amber-600 border-amber-500/40"
              >
                Show {hiddenSearchMatchesCount} hidden match{hiddenSearchMatchesCount === 1 ? '' : 'es'} in All Statuses
              </Button>
            )}

            {isInzan && (
              <Button
                type="button"
                variant={staffHygieneFilter === 'ghost' ? 'default' : 'outline'}
                size="sm"
                onClick={() => setStaffHygieneFilter(prev => (prev === 'ghost' ? 'all' : 'ghost'))}
                className="h-10 text-xs font-semibold gap-1.5"
              >
                Roster Hygiene [{ghostAccountsCount} Unassigned]
              </Button>
            )}

            <Badge variant="secondary" className="text-xs font-semibold px-2.5 py-1 h-8">
              Showing {filteredStaffUsers.length} of {staffStatusFilter === 'working' ? workingUsersCount : staffStatusFilter === 'nonworking' ? archivedUsersCount : users.length}
            </Badge>
          </div>

          {/* Mobile Staff Cards (< md) for Samsung Flips, iPhones & narrow tablets */}
          <div className="md:hidden space-y-3">
            {filteredStaffUsers.length === 0 ? (
              <Card>
                <CardContent className="text-center py-8 text-muted-foreground text-sm">
                  No staff members match your search or filters.
                </CardContent>
              </Card>
            ) : filteredStaffUsers.map((user) => {
              const loginBadge = getEffectiveLoginBadgeId(user);
              const linkedCoach = linkedCoachByUserId.get(user.id);
              const rowPhones = mergeDistinctPhones(user.phone, user.secondaryPhone, linkedCoach?.phone, linkedCoach?.secondaryPhone);
              return (
              <Card key={`mobile-${user.id}`} className="overflow-hidden border border-border bg-card">
                <CardContent className="p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-sm text-foreground">{user.name}</span>
                        {loginBadge && (
                          <Badge
                            variant="outline"
                            className={`font-mono text-[10px] font-bold px-1.5 py-0 ${
                              loginBadge.kind === 'coach'
                                ? 'bg-primary/10 text-primary border-primary/30'
                                : 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 border-indigo-500/30'
                            }`}
                          >
                            {loginBadge.label}
                          </Badge>
                        )}
                        {user.id === currentUser.id && <Badge variant="outline" className="text-[10px] px-1.5 py-0">You</Badge>}
                        {isArchivedStaff(user) ? (
                          <Badge className="bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/35 text-[10px] font-extrabold uppercase tracking-wide px-1.5 py-0">
                            NON-WORKING
                          </Badge>
                        ) : (
                          <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/35 text-[10px] font-extrabold uppercase tracking-wide px-1.5 py-0">
                            WORKING
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground break-all">{user.email}</p>
                      {user.recoveryEmail && user.recoveryEmail.toLowerCase() !== String(user.email || '').toLowerCase() && (
                        <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-mono break-all">
                          Reset Email: {user.recoveryEmail}
                        </p>
                      )}
                      <p className="text-xs font-mono text-foreground/80">
                        {rowPhones.phone || 'No Phone'}
                        {rowPhones.secondaryPhone ? ` · 2nd: ${rowPhones.secondaryPhone}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {getRoleBadge(user.role)}
                      {user.department && (
                        <span className="text-[10px] text-muted-foreground font-semibold">{user.department}</span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
                    <Badge
                      variant="outline"
                      className={`text-[10px] font-semibold px-2 py-0.5 ${
                        canUserAccessAdvancedMode(user)
                          ? 'border-amber-500/40 text-amber-600 dark:text-amber-300 bg-amber-500/10'
                          : 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10'
                      }`}
                    >
                      {canUserAccessAdvancedMode(user) ? 'Advanced Allowed' : 'Simple Only'}
                    </Badge>
                    <div className="flex items-center gap-1">
                      {canChangeRoles &&
                        user.id !== currentUser.id &&
                        (!isInzan ||
                          getManagementTierForJobTitle(user.jobTitle) !== 'executive' ||
                          canViewExecutivePayroll(currentUser)) && (
                        <>
                          <Button variant="outline" size="sm" className="h-8 text-xs gap-1" onClick={() => openEditDialog(user)}>
                            <Edit className="h-3.5 w-3.5" /> Edit
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-amber-600"
                            onClick={() => handleForcePasswordReset(user)}
                            disabled={forcingResetUserId === user.id}
                            title="Force password reset"
                          >
                            {forcingResetUserId === user.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                          </Button>
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`More actions for ${user.name}`} />
                              }
                            >
                              <MoreVertical className="h-4 w-4" />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-72">
                              {isArchivedStaff(user) ? (
                                <DropdownMenuItem
                                  onClick={() => handleRestoreUser(user)}
                                  disabled={restoringUserId === user.id}
                                  className="flex flex-col items-start gap-0.5 py-2"
                                >
                                  <span className="flex items-center gap-1.5 font-bold text-emerald-600 dark:text-emerald-400">
                                    <ArchiveRestore className="h-3.5 w-3.5" /> Restore Account
                                  </span>
                                  <span className="text-[11px] text-muted-foreground leading-snug">
                                    Re-enables sign-in and returns them to active staff lists.
                                  </span>
                                </DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem
                                  onClick={() => { setArchiveTargetUser(user); setArchiveReason(''); }}
                                  disabled={user.role === 'super_admin'}
                                  className="flex flex-col items-start gap-0.5 py-2"
                                >
                                  <span className="flex items-center gap-1.5 font-bold text-amber-600 dark:text-amber-400">
                                    <Archive className="h-3.5 w-3.5" /> Archive
                                  </span>
                                  <span className="text-[11px] text-muted-foreground leading-snug">
                                    Blocks sign-in &amp; hides from active lists. Keeps all history intact.
                                  </span>
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() => void handleOpenDeleteCheck(user)}
                                disabled={user.role === 'super_admin' || Boolean(user.lastSeen)}
                                className="flex flex-col items-start gap-0.5 py-2 text-destructive focus:text-destructive"
                              >
                                <span className="flex items-center gap-1.5 font-bold">
                                  <Trash2 className="h-3.5 w-3.5" /> Delete
                                </span>
                                <span className="text-[11px] text-muted-foreground leading-snug">
                                  {user.lastSeen
                                    ? 'Disabled: account has signed in. Use Archive instead.'
                                    : 'Permanently removes this empty account (no data left behind).'}
                                </span>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
            })}
          </div>

          <Card className="hidden md:block overflow-hidden">
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Staff Member & Contact</TableHead>
                    <TableHead className="hidden sm:table-cell">Branch & Activity</TableHead>
                    <TableHead>Role & Department</TableHead>
                    <TableHead className="hidden lg:table-cell">Status & UI Mode</TableHead>
                    <TableHead className="hidden md:table-cell">Access & Role Switcher</TableHead>
                    <TableHead className="text-right pr-4">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredStaffUsers.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center py-8 text-muted-foreground text-sm">
                        No staff members match your search or filters.
                      </TableCell>
                    </TableRow>
                  ) : filteredStaffUsers.map(user => {
                    const loginBadge = getEffectiveLoginBadgeId(user);
                    const linkedCoach = linkedCoachByUserId.get(user.id);
                    const rowPhones = mergeDistinctPhones(user.phone, user.secondaryPhone, linkedCoach?.phone, linkedCoach?.secondaryPhone);
                    return (
                    <TableRow key={user.id} className="group hover:bg-muted/40 transition-colors">
                      {/* Column 1: Name + Status Badges + Email + Phone */}
                      <TableCell className="pl-4 py-3 align-top font-medium">
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <UserIcon className="h-4 w-4 text-muted-foreground shrink-0" />
                            <span className="font-bold text-sm text-foreground">{user.name}</span>
                            {loginBadge && (
                              <Badge
                                variant="outline"
                                className={`font-mono text-[10px] font-bold px-2 py-0 ${
                                  loginBadge.kind === 'coach'
                                    ? 'bg-primary/10 text-primary border-primary/30'
                                    : 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 border-indigo-500/30'
                                }`}
                              >
                                {loginBadge.label}
                              </Badge>
                            )}
                            {user.id === currentUser.id && <Badge variant="outline" className="text-[10px] px-1.5 py-0">You</Badge>}
                            {isArchivedStaff(user) ? (
                              <Badge className="bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/35 text-[10px] font-extrabold uppercase tracking-wide px-1.5 py-0">
                                NON-WORKING{user.archivedAt ? ' · ARCHIVED' : ''}
                              </Badge>
                            ) : (
                              <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/35 text-[10px] font-extrabold uppercase tracking-wide px-1.5 py-0">
                                WORKING
                              </Badge>
                            )}
                            {(user.realEmailAttached || isRealPersonalEmail(user.email) || isRealPersonalEmail(user.recoveryEmail)) && (
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-emerald-500/35 text-emerald-600 dark:text-emerald-400 bg-emerald-500/5">
                                Real Email Linked
                              </Badge>
                            )}
                            {user.isPending && (
                              <Badge variant="outline" className="text-amber-600 border-amber-400 bg-amber-50 gap-1 text-[10px] px-1.5 py-0">
                                <Clock className="h-2.5 w-2.5" /> Pending Invite
                              </Badge>
                            )}
                          </div>
                          {user.lastSeen && (
                            <span className="text-[10px] text-amber-600/90 dark:text-amber-400/90 font-medium">
                              Delete blocked (signed in) — use Archive
                            </span>
                          )}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                            <span className="truncate max-w-[220px]">{user.email}</span>
                            {user.recoveryEmail && user.recoveryEmail.toLowerCase() !== String(user.email || '').toLowerCase() && (
                              <>
                                <span>•</span>
                                <span className="text-emerald-600 dark:text-emerald-400 font-mono text-[11px]" title="Personal Recovery Email">
                                  {user.recoveryEmail}
                                </span>
                              </>
                            )}
                            <span>•</span>
                            {rowPhones.phone ? (
                              <span className="font-mono text-xs text-foreground/80">
                                {rowPhones.phone}
                                {rowPhones.secondaryPhone && (
                                  <span className="text-muted-foreground ml-1.5">
                                    (2nd: <span className="text-foreground/80">{rowPhones.secondaryPhone}</span>)
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span className="text-amber-600 text-[11px]">No Phone</span>
                            )}
                          </div>
                        </div>
                      </TableCell>

                      {/* Column 2: Branch + Last Seen */}
                      <TableCell className="hidden sm:table-cell py-3 align-top">
                        <div className="flex flex-col gap-1 items-start">
                          {user.branch ? (
                            <Badge variant="outline" className="font-medium text-xs">{user.branch}</Badge>
                          ) : !(isInzan || branches.length <= 1) ? (
                            <Badge variant="secondary" className="text-xs font-normal">All Branches</Badge>
                          ) : (
                            <Badge variant="outline" className="font-medium text-xs">{branches[0] || 'Garden 8'}</Badge>
                          )}
                          <span className="text-[11px] text-muted-foreground">
                            Seen: {safeFormatDistanceToNow(user.lastSeen, { addSuffix: true }, 'Never')}
                          </span>
                        </div>
                      </TableCell>

                      {/* Column 3: Role + Department/Job Title */}
                      <TableCell className="py-3 align-top">
                        <div className="flex flex-col gap-1 items-start">
                          {getRoleBadge(user.role)}
                          {user.department && (
                            <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                              <span className="font-semibold text-foreground/80">{user.department}</span>
                              {user.jobTitle && <span>• {user.jobTitle}</span>}
                              {user.trainerType && <span className="text-[10px] text-primary font-mono">({user.trainerType})</span>}
                            </div>
                          )}
                        </div>
                      </TableCell>

                      {/* Column 3b: Bold Employment Status + Per-User UI Display Mode Toggle */}
                      <TableCell className="hidden lg:table-cell py-3 align-top">
                        <div className="flex flex-col gap-1.5 items-start">
                          <span
                            className={`text-xs font-extrabold uppercase tracking-wider ${
                              isArchivedStaff(user)
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {isArchivedStaff(user) ? 'NON-WORKING' : 'WORKING'}
                          </span>
                          <div className="flex items-center gap-2 flex-wrap">
                          {canChangeRoles && String(user.email || '').toLowerCase() !== 'michaelmitry13@gmail.com' ? (
                            <Switch
                              checked={canUserAccessAdvancedMode(user)}
                              onCheckedChange={async (checked) => {
                                const nextPolicy: UiModePolicy = checked ? 'allow_advanced' : 'simple_only';
                                try {
                                  await updateUser(user.id, {
                                    uiModePolicy: nextPolicy,
                                    ...(nextPolicy === 'simple_only' ? { preferredUiMode: 'simple' } : {}),
                                  });
                                } catch (err: any) {
                                  window.alert('Failed to update display mode: ' + (err?.message || String(err)));
                                }
                              }}
                              aria-label={`Toggle Advanced Mode for ${user.name}`}
                            />
                          ) : null}
                          <Badge
                            variant="outline"
                            className={`text-[10px] font-semibold px-2 py-0.5 ${
                              canUserAccessAdvancedMode(user)
                                ? 'border-amber-500/40 text-amber-600 dark:text-amber-300 bg-amber-500/10'
                                : 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10'
                            }`}
                          >
                            {canUserAccessAdvancedMode(user) ? 'Advanced Allowed' : 'Simple Only'}
                          </Badge>
                          {hasPermission(user, 'leads.transfer') && (
                            <Badge variant="outline" className="text-[10px] font-semibold px-1.5 py-0.5 border-cyan-500/40 text-cyan-600 dark:text-cyan-300 bg-cyan-500/10">
                              Transfer Leads
                            </Badge>
                          )}
                          {hasPermission(user, 'members.blacklist') && (
                            <Badge variant="outline" className="text-[10px] font-semibold px-1.5 py-0.5 border-red-500/40 text-red-600 dark:text-red-300 bg-red-500/10">
                              Blacklist
                            </Badge>
                          )}
                          </div>
                        </div>
                      </TableCell>

                      {/* Column 4: Permissions & Role Switcher */}
                      <TableCell className="hidden md:table-cell py-3 align-top">
                        <div className="flex flex-col gap-1.5 items-start">
                          {canChangeRoles &&
                           (!isInzan ||
                             getManagementTierForJobTitle(user.jobTitle) !== 'executive' ||
                             canViewExecutivePayroll(currentUser)) ? (
                            <Select
                              value={user.role}
                              onValueChange={(v) => handleRoleChange(user.id, v as UserRole)}
                              disabled={user.id === currentUser.id}
                            >
                              <SelectTrigger className="w-[140px] h-8 text-xs">
                                <SelectValue placeholder="Select role" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="rep">Sales / Rep</SelectItem>
                                <SelectItem value="manager">Manager</SelectItem>
                                <SelectItem value="fitness_manager">Fitness Manager</SelectItem>
                                <SelectItem value="studio_manager">Studio Manager</SelectItem>
                                <SelectItem value="coach">Coach (PT)</SelectItem>
                                <SelectItem value="instructor">Instructor (Classes)</SelectItem>
                                <SelectItem value="admin">Admin</SelectItem>
                                <SelectItem value="crm_admin">CRM Admin</SelectItem>
                                <SelectItem value="super_admin">Super Admin</SelectItem>
                              </SelectContent>
                            </Select>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              {isInzan && getManagementTierForJobTitle(user.jobTitle) === 'executive'
                                ? 'Executive Protected'
                                : 'Restricted'}
                            </span>
                          )}
                          <div className="flex flex-wrap items-center gap-1">
                            {user.permissionTemplateId ? (
                              <Badge variant="outline" className="w-fit text-[10px] font-medium border-primary/40 text-primary bg-primary/5 px-1.5 py-0">
                                <Sliders className="w-2.5 h-2.5 mr-1" />
                                {permissionTemplates.find(t => t.id === user.permissionTemplateId)?.name || 'Assigned Template'}
                              </Badge>
                            ) : (
                              <span className="text-[10px] text-muted-foreground">Role Defaults</span>
                            )}
                            {user.customPermissions && Object.keys(user.customPermissions).length > 0 && (
                              <Badge className="w-fit text-[9px] bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 px-1.5 py-0">
                                Custom Overrides
                              </Badge>
                            )}
                          </div>
                        </div>
                      </TableCell>

                      {/* Column 5: Actions */}
                      <TableCell className="text-right pr-4 py-3 align-top whitespace-nowrap">
                        <div className="flex items-center justify-end gap-0.5">
                          {user.isPending && canChangeRoles && user.id !== currentUser.id && (
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleActivatePending(user)}
                              disabled={activatingUserId === user.id}
                              title="Activate account — creates login with password 12345678"
                              className="h-8 w-8 text-amber-600 hover:bg-amber-50"
                            >
                              {activatingUserId === user.id ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : activatedUserId === user.id ? (
                                <CheckCircle2 className="h-4 w-4 text-green-500" />
                              ) : (
                                <KeyRound className="h-4 w-4" />
                              )}
                            </Button>
                          )}
                          {(user.role === 'rep' || user.role === 'manager') &&
                            (!isInzan ||
                              getManagementTierForJobTitle(user.jobTitle) !== 'executive' ||
                              canViewExecutivePayroll(currentUser)) && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              onClick={() => setPerformanceUser(user)}
                              title="View Performance & Save Targets"
                            >
                              <BarChart className="h-4 w-4 text-blue-500" />
                            </Button>
                          )}
                          {canChangeRoles &&
                            user.id !== currentUser.id &&
                            (!isInzan ||
                              getManagementTierForJobTitle(user.jobTitle) !== 'executive' ||
                              canViewExecutivePayroll(currentUser)) && (
                            <>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8"
                                onClick={() => openEditDialog(user)}
                                title="Edit User & Permissions"
                              >
                                <Edit className="h-4 w-4 text-muted-foreground" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-amber-600 hover:bg-amber-50"
                                onClick={() => handleForcePasswordReset(user)}
                                disabled={forcingResetUserId === user.id}
                                title="Force password reset on next login"
                              >
                                {forcingResetUserId === user.id
                                  ? <Loader2 className="h-4 w-4 animate-spin" />
                                  : <RotateCcw className="h-4 w-4" />}
                              </Button>
                              {/* Unified Removal Menu: Archive (or Restore) & Delete side by side */}
                              <DropdownMenu>
                                <DropdownMenuTrigger
                                  render={
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="h-8 w-8 text-muted-foreground hover:text-foreground"
                                      aria-label={`Archive or delete ${user.name}`}
                                      title="Archive or Delete"
                                    />
                                  }
                                >
                                  <MoreVertical className="h-4 w-4" />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-80">
                                  {isArchivedStaff(user) ? (
                                    <DropdownMenuItem
                                      onClick={() => handleRestoreUser(user)}
                                      disabled={restoringUserId === user.id}
                                      className="flex flex-col items-start gap-0.5 py-2.5 cursor-pointer"
                                    >
                                      <span className="flex items-center gap-1.5 font-bold text-emerald-600 dark:text-emerald-400">
                                        {restoringUserId === user.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArchiveRestore className="h-3.5 w-3.5" />}
                                        Restore
                                      </span>
                                      <span className="text-[11px] text-muted-foreground leading-snug">
                                        Re-enables sign-in and returns this staff member to active lists.
                                      </span>
                                    </DropdownMenuItem>
                                  ) : (
                                    <DropdownMenuItem
                                      onClick={() => { setArchiveTargetUser(user); setArchiveReason(''); }}
                                      disabled={user.role === 'super_admin'}
                                      className="flex flex-col items-start gap-0.5 py-2.5 cursor-pointer"
                                    >
                                      <span className="flex items-center gap-1.5 font-bold text-amber-600 dark:text-amber-400">
                                        <Archive className="h-3.5 w-3.5" /> Archive
                                      </span>
                                      <span className="text-[11px] text-muted-foreground leading-snug">
                                        Blocks sign-in &amp; hides from active lists. Keeps all history intact.
                                      </span>
                                    </DropdownMenuItem>
                                  )}
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    onClick={() => void handleOpenDeleteCheck(user)}
                                    disabled={user.role === 'super_admin' || Boolean(user.lastSeen)}
                                    className="flex flex-col items-start gap-0.5 py-2.5 text-destructive focus:text-destructive cursor-pointer"
                                  >
                                    <span className="flex items-center gap-1.5 font-bold">
                                      <Trash2 className="h-3.5 w-3.5" /> Delete
                                    </span>
                                    <span className="text-[11px] text-muted-foreground leading-snug">
                                      {user.lastSeen
                                        ? 'Disabled: account has signed in (use Archive instead).'
                                        : 'Permanently removes this empty account (no data left behind).'}
                                    </span>
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {/* Password Reset Requests */}
          {passwordResetRequests.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <KeyRound className="h-4 w-4" />
                  Password Reset Requests
                  <span className="ml-1 rounded-full bg-destructive px-2 py-0.5 text-xs text-destructive-foreground">
                    {passwordResetRequests.length}
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Email</TableHead>
                      <TableHead>Requested</TableHead>
                      <TableHead className="text-right sticky right-0 bg-background/95 backdrop-blur z-20 shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.06)] dark:shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.3)] pr-4">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {passwordResetRequests.map((req) => (
                      <TableRow key={req.id}>
                        <TableCell className="font-medium">{req.name || '—'}</TableCell>
                        <TableCell>{req.email}</TableCell>
                        <TableCell className="text-muted-foreground text-sm">
                          {safeFormatDistanceToNow(req.requestedAt, { addSuffix: true }, 'Recently')}
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-2">
                            <Button
                              size="sm"
                              disabled={approvingResetId === req.id || approvedResetId === req.id}
                              onClick={async () => {
                                setApprovingResetId(req.id);
                                try {
                                  await approvePasswordResetRequest(req.id, req.email);
                                  setApprovedResetId(req.id);
                                  setTimeout(() => setApprovedResetId(null), 3000);
                                } catch (err: any) {
                                  window.alert(`Failed to send reset email: ${err?.message || 'Unknown error'}`);
                                } finally {
                                  setApprovingResetId(null);
                                }
                              }}
                              title="Resets password to temporary 12345678 (works for fake/internal emails) and forces change on next login"
                            >
                              {approvingResetId === req.id ? (
                                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                              ) : approvedResetId === req.id ? (
                                <CheckCircle2 className="mr-1 h-3 w-3 text-green-500" />
                              ) : (
                                <CheckCircle2 className="mr-1 h-3 w-3" />
                              )}
                              {approvedResetId === req.id ? 'Reset!' : 'Approve & Reset (12345678)'}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={async () => { await denyPasswordResetRequest(req.id); }}
                            >
                              Deny
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="members" className="space-y-4 m-0 outline-none">
          <div className="flex flex-col gap-1">
            <p className="text-sm text-muted-foreground">Look up member or coach portal credentials and account access status by ID, email, or name.</p>
          </div>

          <form onSubmit={handleMemberSearch} className="flex gap-2 max-w-md">
            <div className="relative flex-grow">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                type="search"
                placeholder="Search member ID or name..."
                className="pl-9"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <Button type="submit" disabled={isSearching}>
              {isSearching ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              Search
            </Button>
          </form>

          {searchResults.length > 0 ? (
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Account ID</TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Email (Login Username)</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right sticky right-0 bg-background/95 backdrop-blur z-20 shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.06)] dark:shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.3)] pr-4">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {searchResults.map(user => (
                      <TableRow key={user.id} className="group hover:bg-muted/40 transition-colors">
                        <TableCell className="font-mono text-sm">{user.clientRecordId || user.coachId || '—'}</TableCell>
                        <TableCell className="font-semibold">{user.name}</TableCell>
                        <TableCell>
                          <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium bg-muted text-muted-foreground">
                            {user.role === 'coach' ? 'Coach' : 'Member'}
                          </span>
                        </TableCell>
                        <TableCell>{user.email}</TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-1">
                            <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                              user.isPending
                                ? 'text-amber-600'
                                : user.status === 'nonworking'
                                  ? 'text-muted-foreground'
                                  : 'text-green-600'
                            }`}>
                              <span className={`h-1.5 w-1.5 rounded-full ${
                                user.isPending
                                  ? 'bg-amber-500'
                                  : user.status === 'nonworking'
                                    ? 'bg-muted-foreground'
                                    : 'bg-green-500'
                              }`} />
                              {user.isPending ? 'Pending (not logged in yet)' : isArchivedStaff(user) ? 'NON-WORKING (Archived)' : 'WORKING'}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {user.lastSeen ? `Last seen ${safeFormatDistanceToNow(user.lastSeen, { addSuffix: true })}` : 'Never logged in'}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right sticky right-0 bg-background/95 backdrop-blur z-10 shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.06)] dark:shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.3)] pr-4 group-hover:bg-muted/95 transition-colors">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => openEditDialog(user)}
                              title="Edit member credentials"
                            >
                              <Edit className="h-4 w-4 text-muted-foreground" />
                            </Button>
                            
                            <Button
                              variant="ghost"
                              size="icon"
                              className="text-amber-600 hover:bg-amber-50"
                              onClick={() => handleForcePasswordReset(user)}
                              disabled={forcingResetUserId === user.id}
                              title="Reset portal password to default (12345678)"
                            >
                              {forcingResetUserId === user.id ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <RotateCcw className="h-4 w-4" />
                              )}
                            </Button>

                            <Button
                              variant="ghost"
                              size="icon"
                              className="text-destructive hover:bg-destructive/10"
                              onClick={() => handleOpenDeleteCheck(user)}
                              title="Check history & safely archive or delete account"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          ) : searchQuery && !isSearching ? (
            <div className="py-12 text-center text-muted-foreground border border-dashed rounded-xl bg-card">
              No portal accounts found matching "{searchQuery}".
            </div>
          ) : (
            <div className="py-12 text-center text-muted-foreground border border-dashed rounded-xl bg-card flex flex-col items-center justify-center gap-2">
              <Search className="h-8 w-8 opacity-20" />
              <p className="text-sm font-medium">Enter a Member ID, Coach ID, email, or full name to view portal account status.</p>
            </div>
          )}
        </TabsContent>

        <TabsContent value="templates" className="space-y-6 m-0 outline-none">
          <PermissionTemplatesTab
            users={users}
            currentUser={currentUser}
            templates={permissionTemplates}
            onCreateTemplate={createPermissionTemplate}
            onUpdateTemplate={updatePermissionTemplate}
            onDeleteTemplate={deletePermissionTemplate}
          />
        </TabsContent>
      </Tabs>

      <Dialog open={!!editingUser} onOpenChange={(open) => !open && setEditingUser(null)}>
        {editingUser?.role === 'client' ? (
          <DialogContent className="w-[95vw] sm:max-w-lg rounded-3xl p-6">
            <DialogHeader>
              <DialogTitle>Edit Member Portal Credentials</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label>Name</Label>
                <Input 
                  value={editName} 
                  onChange={(e) => setEditName(e.target.value)} 
                  placeholder="User's full name"
                  className="h-10 rounded-xl"
                />
              </div>
              <div className="space-y-2">
                <Label>Email</Label>
                <Input 
                  type="email"
                  value={editEmail} 
                  onChange={(e) => setEditEmail(e.target.value)} 
                  placeholder="User's email"
                  className="h-10 rounded-xl"
                />
              </div>
              <div className="space-y-2">
                <Label>Mobile Phone Number</Label>
                <Input 
                  type="tel"
                  value={editPhone} 
                  onChange={(e) => setEditPhone(e.target.value)} 
                  placeholder="e.g. +201000680580"
                  className="h-10 rounded-xl"
                />
                <p className="text-xs text-muted-foreground">Used for SMS password resets and login verification.</p>
              </div>
              <div className="space-y-2">
                <Label>Member ID (clientRecordId)</Label>
                <Input 
                  value={editClientRecordId} 
                  onChange={(e) => setEditClientRecordId(e.target.value)} 
                  placeholder="e.g. 1043"
                  className="h-10 rounded-xl"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setEditingUser(null)}>Cancel</Button>
              <Button onClick={handleUpdateUserDetails}>Save Changes</Button>
            </DialogFooter>
          </DialogContent>
        ) : (
          <DialogContent className="w-[min(96vw,1380px)] !max-w-[calc(100vw-1.5rem)] h-[92dvh] max-h-[92dvh] p-0 flex flex-col gap-0 rounded-3xl border shadow-2xl bg-background overflow-hidden">
            {/* Sticky Header */}
            <div className="px-6 py-4 border-b bg-card/80 backdrop-blur-sm flex items-center justify-between shrink-0 pr-14">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center font-bold text-base shrink-0">
                  {editName ? editName.charAt(0).toUpperCase() : <UserIcon className="h-5 w-5" />}
                </div>
                <div>
                  <DialogTitle className="text-lg sm:text-xl font-bold tracking-tight text-foreground flex items-center gap-2 flex-wrap">
                    {editingUser?.name || 'Edit Staff Profile'}
                    {editingUser && getEffectiveLoginBadgeId(editingUser) && (
                      <Badge className="font-mono text-xs bg-primary/15 text-primary border border-primary/30">
                        {getEffectiveLoginBadgeId(editingUser)!.label}
                      </Badge>
                    )}
                    {editingUser?.role && (
                      <Badge variant="outline" className="text-xs font-mono uppercase tracking-wider">
                        {editingUser.role}
                      </Badge>
                    )}
                  </DialogTitle>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Manage staff profile, branch assignments, sales targets, and granular permission access.
                  </p>
                </div>
              </div>
            </div>

            {/* Main Workbench Body: 2 Columns on Desktop */}
            <div className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden">
              <div className="grid grid-cols-1 lg:grid-cols-12 h-full divide-y lg:divide-y-0 lg:divide-x">
                
                {/* Left Column: Staff Identity & Profile */}
                <div className="lg:col-span-4 xl:col-span-4 min-w-0 px-5 sm:px-6 py-5 overflow-y-auto space-y-5 bg-muted/15">
                  {/* Identity Preview Card */}
                  <div className="p-4 rounded-2xl border bg-card/60 shadow-xs flex items-center gap-3.5">
                    <div className="h-12 w-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center font-bold text-lg shrink-0">
                      {editName ? editName.charAt(0).toUpperCase() : <UserIcon className="h-6 w-6" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="font-bold text-base text-foreground truncate">{editName || 'Staff Member'}</h3>
                      <p className="text-xs text-muted-foreground truncate">{editEmail || 'No email'}</p>
                      <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                        {editingUser?.role && getRoleBadge(editingUser.role)}
                        <Badge variant={editStatus === 'working' ? 'outline' : 'secondary'} className={`text-[10px] ${editStatus === 'working' ? 'border-emerald-500/40 text-emerald-600 bg-emerald-500/10' : 'text-muted-foreground'}`}>
                          {editStatus === 'working' ? 'Working' : 'Non-Working'}
                        </Badge>
                        {editBranch && (
                          <Badge variant="outline" className="text-[10px]">
                            {editBranch}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Personal Information Group */}
                  <div className="space-y-3.5">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <UserIcon className="h-3.5 w-3.5 text-primary" /> Personal Information
                    </h4>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-semibold">Full Name *</Label>
                      <Input 
                        value={editName} 
                        onChange={(e) => setEditName(e.target.value)} 
                        placeholder="User's full name"
                        className="h-10 rounded-xl bg-background"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-semibold">Login Email Address *</Label>
                      <Input 
                        type="email"
                        value={editEmail} 
                        onChange={(e) => setEditEmail(e.target.value)} 
                        placeholder="User's login email"
                        className="h-11 rounded-xl bg-background"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-semibold flex items-center gap-1.5">
                        <Mail className="h-3.5 w-3.5 text-emerald-500" />
                        Real Personal Email (Gmail / iCloud / Outlook)
                      </Label>
                      <Input
                        type="email"
                        value={editRecoveryEmail}
                        onChange={(e) => setEditRecoveryEmail(e.target.value)}
                        placeholder="e.g. staff.personal@gmail.com"
                        className="h-11 rounded-xl bg-background"
                      />
                      <p className="text-[11px] text-muted-foreground">
                        Enables 100% free automated email password resets when they forget their password.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3">
                      <div className="space-y-1.5">
                        <Label className="text-xs font-semibold">Primary Mobile Phone Number</Label>
                        <Input 
                          type="tel"
                          value={editPhone} 
                          onChange={(e) => setEditPhone(e.target.value)} 
                          placeholder="e.g. 01151714366"
                          className="h-11 rounded-xl bg-background"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-xs font-semibold">Secondary Phone Number (Optional)</Label>
                        <Input 
                          type="tel"
                          value={editSecondaryPhone} 
                          onChange={(e) => setEditSecondaryPhone(e.target.value)} 
                          placeholder="2nd SIM / WhatsApp e.g. 01554368339"
                          className="h-11 rounded-xl bg-background"
                        />
                        <p className="text-[11px] text-muted-foreground">Can log in with either phone number, Staff/Coach ID, or email.</p>
                      </div>
                    </div>
                  </div>

                  {/* Branch & Employment Group */}
                  <div className="space-y-3.5 pt-4 border-t">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Building2 className="h-3.5 w-3.5 text-primary" /> Branch & Targets
                    </h4>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3">
                      {!(isInzan || branches.length <= 1) && (
                        <div className="space-y-1.5">
                          <Label className="text-xs font-semibold">Assigned Branch</Label>
                          <Select value={editBranch} onValueChange={(v) => setEditBranch(v || '')}>
                            <SelectTrigger className="h-10 rounded-xl bg-background">
                              <SelectValue placeholder="All Branches" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="">All Branches</SelectItem>
                              {branches.map(b => (
                                <SelectItem key={b} value={b}>{b}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <Label className="text-xs font-semibold">Employment Status</Label>
                        <Select value={editStatus} onValueChange={(val: any) => val && setEditStatus(val)}>
                          <SelectTrigger className="h-10 rounded-xl bg-background">
                            <SelectValue placeholder="Select Status" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="working">Working</SelectItem>
                            <SelectItem value="nonworking">Non-Working</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-semibold">Personal Sales Target (Optional)</Label>
                      {isInzan &&
                      editingUser &&
                      getManagementTierForJobTitle(editingUser.jobTitle) === 'executive' &&
                      !canViewExecutivePayroll(currentUser) ? (
                        <div className="h-10 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 flex items-center text-xs font-mono text-amber-500">
                          [EXECUTIVE CONFIDENTIAL]
                        </div>
                      ) : (
                        <Input 
                          type="number"
                          value={editTarget} 
                          onChange={(e) => setEditTarget(e.target.value)} 
                          placeholder="Leave blank to use global target"
                          className="h-10 rounded-xl bg-background"
                        />
                      )}
                    </div>

                    {isInzan && (
                      <div className="space-y-1.5">
                        <Label className="text-xs font-semibold">Sales Leaderboard Eligibility</Label>
                        <Select
                          value={editLeaderboardPolicy}
                          onValueChange={(val: any) => val && setEditLeaderboardPolicy(val)}
                        >
                          <SelectTrigger className="h-10 rounded-xl bg-background text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="auto">Auto (Sales Dept Only)</SelectItem>
                            <SelectItem value="include">Force Include on Sales Board</SelectItem>
                            <SelectItem value="exclude">Exclude from Sales Board</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>

                  {/* Department & Job Title Structure */}
                  {showDepartmentOrg && (
                    <div className="space-y-3.5 pt-4 border-t">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                        <Building2 className="h-3.5 w-3.5 text-primary" /> Department & Job Title
                      </h4>

                      <div className="space-y-1.5">
                        <Label className="text-xs font-semibold">Department</Label>
                        <Select 
                          value={editDepartment} 
                          onValueChange={(val: any) => {
                            setEditDepartment(val || '');
                            setEditJobTitle('');
                          }}
                        >
                          <SelectTrigger className="h-10 rounded-xl bg-background">
                            <SelectValue placeholder="Select Department" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="">None / Unassigned</SelectItem>
                            {INZAN_DEPARTMENTS.map(dept => (
                              <SelectItem key={dept} value={dept}>{dept}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      {editDepartment && (
                        <div className="space-y-1.5">
                          <Label className="text-xs font-semibold">Job Title / Position</Label>
                          <Select
                            value={editJobTitle}
                            onValueChange={(val: any) => {
                              const nextTitle = val || '';
                              setEditJobTitle(nextTitle);
                              const autoTpl = getRecommendedTemplateIdForJobTitle(nextTitle);
                              if (autoTpl && !editUseCustomOverrides) {
                                setEditPermissionTemplateId(autoTpl);
                              }
                            }}
                          >
                            <SelectTrigger className="h-10 rounded-xl bg-background">
                              <SelectValue placeholder="Select Job Title" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="">None / Unassigned</SelectItem>
                              {(INZAN_JOB_TITLES[editDepartment as InzanDepartment] || []).map(title => (
                                <SelectItem key={title} value={title}>{title}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      )}

                      {editDepartment === 'Fitness' && (
                        <div className="space-y-1.5">
                          <Label className="text-xs font-semibold">Trainer Contract Type</Label>
                          <Select value={editTrainerType} onValueChange={(val: any) => setEditTrainerType(val || 'Full-Time')}>
                            <SelectTrigger className="h-10 rounded-xl bg-background">
                              <SelectValue placeholder="Select Contract Type" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="Full-Time">Full-Time Trainer (1-12)</SelectItem>
                              <SelectItem value="Part-Time">Part-Time Trainer (1-10)</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      )}
                    </div>
                  )}

                  {/* UI / UX Display Mode Policy (Edit) */}
                  {String(editingUser?.role || '') !== 'client' && (
                    <div className="space-y-2.5 pt-4 border-t">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5 text-primary" /> UI / UX Display Mode
                      </h4>
                      <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-card border">
                        <div>
                          <p className="text-xs font-semibold text-foreground">
                            {editUiModePolicy === 'allow_advanced' ? 'Advanced Mode Allowed' : 'Simple Mode Only (Default)'}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {editUiModePolicy === 'allow_advanced'
                              ? 'Can switch between Simple Mode and Classic CRM.'
                              : 'Locked to Simple Mode for everyday speed.'}
                          </p>
                        </div>
                        <Switch
                          checked={editUiModePolicy === 'allow_advanced'}
                          disabled={String(editingUser?.email || '').toLowerCase() === 'michaelmitry13@gmail.com'}
                          onCheckedChange={(checked) => setEditUiModePolicy(checked ? 'allow_advanced' : 'simple_only')}
                          aria-label="Allow Advanced Mode"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-card border">
                        <div>
                          <p className="text-xs font-semibold text-foreground">Transfer &amp; Rotate Leads</p>
                          <p className="text-[11px] text-muted-foreground">
                            Allow Transfer Leads filter table, Change SalesMan &amp; Rotation Data.
                          </p>
                        </div>
                        <Switch
                          checked={editCanTransferLeads}
                          onCheckedChange={(checked) => {
                            setEditCanTransferLeads(checked);
                            setEditCustomPermissions((prev) => ({ ...prev, 'leads.transfer': checked }));
                          }}
                          aria-label="Transfer Leads Access"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-card border">
                        <div>
                          <p className="text-xs font-semibold text-foreground">Blacklist / Reject Members</p>
                          <p className="text-[11px] text-muted-foreground">
                            Allow moving members/leads to Black-List &amp; syncing RedGITS Black-List.
                          </p>
                        </div>
                        <Switch
                          checked={editCanBlacklistMembers}
                          onCheckedChange={(checked) => {
                            setEditCanBlacklistMembers(checked);
                            setEditCustomPermissions((prev) => ({ ...prev, 'members.blacklist': checked }));
                          }}
                          aria-label="Blacklist Members Access"
                        />
                      </div>
                    </div>
                  )}

                  <p className="text-[11px] text-muted-foreground pt-1">
                    Note: Updating email allows user to login with the new email address.
                  </p>
                </div>

                {/* Right Column: Permissions & Access Engine */}
                <div className="lg:col-span-8 xl:col-span-8 min-w-0 px-5 sm:px-6 py-5 overflow-y-auto space-y-5 bg-background">
                  {showAdvancedMatrix ? (
                    <>
                      {/* Banner Card */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-card border shadow-xs">
                        <div>
                          <div className="flex items-center gap-2">
                            <Shield className="h-4 w-4 text-primary" />
                            <h4 className="font-bold text-sm text-foreground">Operational Permissions & Access</h4>
                            <Badge variant="outline" className="text-xs font-semibold border-primary/30 text-primary bg-primary/5">
                              {Object.values(editUseCustomOverrides ? editCustomPermissions : (permissionTemplates.find(t => t.id === editPermissionTemplateId)?.permissions || (editingUser?.role ? DEFAULT_ROLE_PERMISSIONS[editingUser.role] : undefined) || {})).filter(Boolean).length} / {PERMISSION_DEFINITIONS.length} active
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground mt-1">
                            Select a gym permission template or customize granular user overrides.
                          </p>
                        </div>

                        <div className="flex items-center gap-2 bg-muted/60 p-1.5 rounded-xl border shrink-0">
                          <span className={`text-xs ${!editUseCustomOverrides ? 'font-bold text-primary' : 'text-muted-foreground'}`}>
                            Template
                          </span>
                          <Switch
                            checked={editUseCustomOverrides}
                            onCheckedChange={(checked) => {
                              setEditUseCustomOverrides(checked);
                              if (checked && Object.keys(editCustomPermissions).length === 0) {
                                const template = permissionTemplates.find(t => t.id === editPermissionTemplateId);
                                const basePerms = template?.permissions || (editingUser?.role ? DEFAULT_ROLE_PERMISSIONS[editingUser.role] : undefined) || ALL_PERMISSIONS_FALSE;
                                setEditCustomPermissions({ ...basePerms });
                              }
                            }}
                          />
                          <span className={`text-xs ${editUseCustomOverrides ? 'font-bold text-primary' : 'text-muted-foreground'}`}>
                            Custom Overrides
                          </span>
                        </div>
                      </div>

                      {/* Template Selection Dropdown */}
                      <div className="space-y-1.5 p-3.5 rounded-2xl bg-muted/30 border">
                        <div className="flex flex-col gap-1">
                          <Label className="text-xs font-semibold text-foreground">Assigned Permission Template</Label>
                          {editPermissionTemplateId && (
                            <span className="text-[11px] text-muted-foreground leading-relaxed">
                              {permissionTemplates.find(t => t.id === editPermissionTemplateId)?.description || ''}
                            </span>
                          )}
                        </div>
                        <Select 
                          value={editPermissionTemplateId} 
                          onValueChange={(val: any) => {
                            const newTplId = val || '';
                            setEditPermissionTemplateId(newTplId);
                            if (!editUseCustomOverrides) {
                              const template = permissionTemplates.find(t => t.id === newTplId);
                              const basePerms = template?.permissions || (editingUser?.role ? DEFAULT_ROLE_PERMISSIONS[editingUser.role] : undefined) || ALL_PERMISSIONS_FALSE;
                              setEditCustomPermissions({ ...basePerms });
                            }
                          }}
                        >
                          <SelectTrigger className="h-10 w-full rounded-xl bg-background">
                            <SelectValue placeholder="Select a Permission Template..." />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="">Role Defaults (Inherit from {editingUser?.role || 'role'})</SelectItem>
                            {permissionTemplates.map(tpl => (
                              <SelectItem key={tpl.id} value={tpl.id}>
                                {tpl.name} {tpl.isSystem ? '• (System Default)' : '• (Custom Template)'}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      {/* Permission Matrix or Preview */}
                      {editUseCustomOverrides ? (
                        <div className="space-y-3">
                          <div className="flex items-center justify-between text-xs px-1 text-muted-foreground">
                            <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-medium">
                              <Sparkles className="h-3.5 w-3.5 shrink-0" />
                              Custom overrides are active. Adjust any of the 88 checkboxes below.
                            </span>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                const template = permissionTemplates.find(t => t.id === editPermissionTemplateId);
                                const basePerms = template?.permissions || (editingUser?.role ? DEFAULT_ROLE_PERMISSIONS[editingUser.role] : undefined) || ALL_PERMISSIONS_FALSE;
                                setEditCustomPermissions({ ...basePerms });
                              }}
                              className="h-7 text-xs text-primary hover:underline px-2.5 rounded-lg"
                            >
                              Reset to Template Defaults
                            </Button>
                          </div>

                          <PermissionMatrixEditor
                            permissions={editCustomPermissions}
                            onChange={setEditCustomPermissions}
                            defaultExpanded={false}
                            singleColumnBelowXl={true}
                          />
                        </div>
                      ) : (
                        <div className="space-y-3">
                          <div className="text-xs text-muted-foreground px-1">
                            Permissions are currently inherited from{' '}
                            <strong className="text-foreground">
                              {permissionTemplates.find(t => t.id === editPermissionTemplateId)?.name || `Default ${editingUser?.role || 'role'} role`}
                            </strong>. Toggle <strong>"Custom Overrides"</strong> above to adjust individual permissions.
                          </div>
                          <PermissionMatrixEditor
                            permissions={
                              (permissionTemplates.find(t => t.id === editPermissionTemplateId)?.permissions) ||
                              (editingUser?.role ? DEFAULT_ROLE_PERMISSIONS[editingUser.role] : undefined) ||
                              ALL_PERMISSIONS_FALSE
                            }
                            onChange={() => {}}
                            readOnly={true}
                            defaultExpanded={false}
                            singleColumnBelowXl={true}
                          />
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="space-y-4">
                      <div className="p-4 rounded-2xl bg-card border shadow-xs space-y-1">
                        <div className="flex items-center gap-2">
                          <Shield className="h-4 w-4 text-primary" />
                          <h4 className="font-bold text-sm text-foreground">Basic Role Permissions (Classic Mode)</h4>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Toggle essential permissions for this staff member. You can switch to the {PERMISSION_DEFINITIONS.length}-Permission Matrix anytime in the Platform Admin Hub.
                        </p>
                      </div>

                      <div className="space-y-3">
                        <div className="flex items-center justify-between p-4 rounded-2xl border bg-card/50">
                          <div>
                            <div className="font-semibold text-sm">View Global Dashboard & Analytics</div>
                            <div className="text-xs text-muted-foreground">Allow viewing overall club revenue and executive metrics</div>
                          </div>
                          <Switch checked={editCanViewGlobalDashboard} onCheckedChange={setEditCanViewGlobalDashboard} />
                        </div>

                        <div className="flex items-center justify-between p-4 rounded-2xl border bg-card/50">
                          <div>
                            <div className="font-semibold text-sm">Delete Payment Records</div>
                            <div className="text-xs text-muted-foreground">Allow deleting or voiding financial receipts</div>
                          </div>
                          <Switch checked={editCanDeletePayments} onCheckedChange={setEditCanDeletePayments} />
                        </div>

                        <div className="flex items-center justify-between p-4 rounded-2xl border bg-card/50">
                          <div>
                            <div className="font-semibold text-sm">Access System Settings & Audit History</div>
                            <div className="text-xs text-muted-foreground">Allow configuring packages, branding, and viewing audit logs</div>
                          </div>
                          <Switch checked={editCanAccessSettings} onCheckedChange={setEditCanAccessSettings} />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Sticky Footer */}
            <div className="px-6 py-3.5 border-t bg-card/90 backdrop-blur-sm flex items-center justify-between shrink-0">
              <div className="text-xs text-muted-foreground hidden sm:flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5 text-primary" /> Changes will be saved and recorded to audit logs.
              </div>
              <div className="flex items-center gap-2.5 ml-auto">
                <Button variant="outline" onClick={() => setEditingUser(null)} className="h-11 rounded-xl px-5 font-semibold">
                  Cancel
                </Button>
                <Button onClick={handleUpdateUserDetails} className="h-11 rounded-xl px-6 font-bold">
                  Save Changes
                </Button>
              </div>
            </div>
          </DialogContent>
        )}
      </Dialog>

      {performanceUser && (
        <UserPerformanceDialog
          user={performanceUser}
          isOpen={!!performanceUser}
          onClose={() => setPerformanceUser(null)}
        />
      )}

      {/* 1-Step Archive Confirmation Dialog */}
      <Dialog open={Boolean(archiveTargetUser)} onOpenChange={(open) => { if (!open) { setArchiveTargetUser(null); setArchiveReason(''); } }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
              <Archive className="h-5 w-5" /> Archive {archiveTargetUser?.name}?
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <p className="text-muted-foreground">
              This immediately blocks sign-in and removes <strong>{archiveTargetUser?.name}</strong> from active staff lists, filters, assignment pickers, and headcounts.
            </p>
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-xs text-emerald-700 dark:text-emerald-300">
              Every record they created (attendance, sessions, payments, notes, audit logs) stays completely intact and marked <strong>(Archived)</strong>. You can restore them anytime.
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Reason (optional)</Label>
              <Input
                value={archiveReason}
                onChange={(e) => setArchiveReason(e.target.value)}
                placeholder="e.g. Left the club, contract ended"
                className="h-9"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setArchiveTargetUser(null)} disabled={archivingBusy}>
              Cancel
            </Button>
            <Button
              onClick={handleConfirmArchive}
              disabled={archivingBusy}
              className="bg-amber-600 hover:bg-amber-700 text-white font-bold gap-1.5"
            >
              {archivingBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Archive className="h-4 w-4" />}
              Archive Staff Member
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Safe Delete Eligibility Check Dialog */}
      <Dialog open={Boolean(deleteTargetUser)} onOpenChange={(open) => { if (!open) { setDeleteTargetUser(null); setDeleteHistory(null); } }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-5 w-5" /> Delete {deleteTargetUser?.name}?
            </DialogTitle>
          </DialogHeader>
          {checkingDeleteHistory ? (
            <div className="py-6 flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Checking account history…
            </div>
          ) : deleteHistory && !deleteHistory.canDelete ? (
            <div className="space-y-3 text-sm">
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 flex items-start gap-2.5 text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold">Delete is blocked for this account</p>
                  <p className="text-xs">
                    Found: {deleteHistory.reasons.join(', ')}.
                  </p>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                To keep attendance, sessions, payments, and audit trails intact, <strong>Archive</strong> this account instead.
              </p>
            </div>
          ) : (
            <div className="space-y-3 text-sm">
              <p className="text-muted-foreground">
                This account has <strong>never signed in</strong> and has <strong>zero records</strong>. Deleting it will permanently remove the account and leave no orphaned rows behind.
              </p>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => { setDeleteTargetUser(null); setDeleteHistory(null); }} disabled={deletingBusy}>
              Cancel
            </Button>
            {deleteHistory && !deleteHistory.canDelete ? (
              <Button
                onClick={() => {
                  const target = deleteTargetUser;
                  setDeleteTargetUser(null);
                  setDeleteHistory(null);
                  if (target) {
                    setArchiveTargetUser(target);
                    setArchiveReason('');
                  }
                }}
                className="bg-amber-600 hover:bg-amber-700 text-white font-bold gap-1.5"
              >
                <Archive className="h-4 w-4" /> Archive Instead
              </Button>
            ) : (
              <Button
                variant="destructive"
                onClick={handleConfirmDelete}
                disabled={checkingDeleteHistory || deletingBusy || !deleteHistory?.canDelete}
                className="font-bold gap-1.5"
              >
                {deletingBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                Delete Empty Account
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

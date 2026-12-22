import React, { useState } from 'react';
import { useAppContext } from './context';

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Coach } from './types';
import { Plus, Edit, Trash2, Calendar, Phone, DollarSign, Users, Shield, Save, Briefcase, Mail, RotateCcw, Sparkles, Copy, CheckCircle2, Search, X, Upload } from 'lucide-react';
import { ConfirmDialog } from './components/ConfirmDialog';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import { doc, getDoc, setDoc, updateDoc, runTransaction } from 'firebase/firestore';
import { db, auth, getTenantId } from './firebase';
import { format, parseISO } from 'date-fns';
import PayoutCalculator from './components/PayoutCalculator';
import { FitnessAssessmentQueue } from './components/FitnessAssessmentQueue';
import { GymPayrollHub } from './components/GymPayrollHub';
import { BulkCoachAssignmentModal } from './components/BulkCoachAssignmentModal';
import { CoachesFreeNowCard } from './components/CoachesFreeNowCard';
import {
  CoachRosterSchedulerModal,
  CoachRosterSchedulerPanel,
  CoachTargetRef,
  clientBelongsToCoach,
} from './components/CoachRosterSchedulerModal';

export default function Coaches() {
  const { currentUser, canAccessSettings, ptPackageRecords, clients, payments, users, features, coaches, addCoach, updateCoach, deleteCoach, createPortalAccountForCoach } = useAppContext();
  const isInzan = getTenantId() === 'inzanathletics' || features?.fitnessAssessmentQueue === true || features?.commercialGymWorkspaces === true || currentUser?.department === 'Fitness';

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isConfirmDeleteOpen, setIsConfirmDeleteOpen] = useState(false);
  const [coachToDelete, setCoachToDelete] = useState<string | null>(null);
  const [editingCoach, setEditingCoach] = useState<Coach | null>(null);
  const [activeCoachTab, setActiveCoachTab] = useState<'coaches' | 'assessments' | 'payroll'>('coaches');
  const [coachSearch, setCoachSearch] = useState('');
  const [coachStatusFilter, setCoachStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [active, setActive] = useState(true);
  const [isFitnessManager, setIsFitnessManager] = useState(false);

  // Manage Coach State
  const [isManageOpen, setIsManageOpen] = useState(false);
  const [managingCoach, setManagingCoach] = useState<Coach | null>(null);
  const [coachSchedule, setCoachSchedule] = useState<Record<string, { enabled: boolean; startTime: string; endTime: string }>>({});
  const [loadingSchedule, setLoadingSchedule] = useState(false);
  const [isSavingSchedule, setIsSavingSchedule] = useState(false);

  // Account creation & password reset states
  const [isCreatingAccount, setIsCreatingAccount] = useState(false);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [copiedCoachId, setCopiedCoachId] = useState<string | null>(null);
  const [rosterCoachModal, setRosterCoachModal] = useState<CoachTargetRef | null>(null);
  const [rosterInitialTab, setRosterInitialTab] = useState<'assign' | 'schedule'>('assign');
  const [isBulkAssignOpen, setIsBulkAssignOpen] = useState(false);

  const handleCreatePortalAccount = async () => {
    if (!managingCoach) return;
    setIsCreatingAccount(true);
    try {
      const res = await createPortalAccountForCoach(managingCoach);
      if (res.success && res.user) {
        setManagingCoach(prev => prev ? { ...prev, userId: res.user!.id } : null);
        alert(`Success! Created Coach Portal account for ${managingCoach.name}.\n\nCoach ID: ${res.user.coachId}\nDefault Password: 12345678\n\nThe coach can now sign in using the Coach tab on the login screen.`);
      } else {
        alert(`Failed to create coach portal account: ${res.error || 'Unknown error'}`);
      }
    } catch (err: any) {
      alert(`Error creating portal account: ${err?.message || String(err)}`);
    } finally {
      setIsCreatingAccount(false);
    }
  };

  const handleResetCoachPassword = async (targetUserId: string, coachName: string) => {
    if (!window.confirm(`Reset password for Coach ${coachName}?\n\nThis will reset their password to "12345678" and require them to change it upon their next login.`)) return;
    setIsResettingPassword(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error("No authorization token found. You must be signed in.");

      const response = await fetch('/api/tenant/reset-user-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          targetUserId,
          email: managingCoach?.email || linkedUser?.email,
          name: managingCoach?.name || linkedUser?.name || coachName,
        })
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || `Server returned ${response.status}`);
      }

      alert(`Done! Coach ${coachName}'s password has been reset to "12345678".`);
    } catch (err: any) {
      alert(`Failed to reset password: ${err?.message || 'Unknown error'}`);
    } finally {
      setIsResettingPassword(false);
    }
  };

  const DAYS = [
    { key: 'monday',    label: 'Monday' },
    { key: 'tuesday',   label: 'Tuesday' },
    { key: 'wednesday', label: 'Wednesday' },
    { key: 'thursday',  label: 'Thursday' },
    { key: 'friday',    label: 'Friday' },
    { key: 'saturday',  label: 'Saturday' },
    { key: 'sunday',    label: 'Sunday' },
  ];

  const handleAdd = async () => {
    if (name) {
      await addCoach({
        name,
        active,
        phone,
        isFitnessManager
      });
      setIsAddOpen(false);
      resetForm();
    }
  };

  const handleEdit = async () => {
    if (editingCoach && name) {
      await updateCoach(editingCoach.id, {
        name,
        active,
        phone,
        isFitnessManager
      });
      setIsEditOpen(false);
      setEditingCoach(null);
      resetForm();
    }
  };

  const handleDelete = async (id: string) => {
    setCoachToDelete(id);
    setIsConfirmDeleteOpen(true);
  };

  const confirmDelete = async () => {
    if (coachToDelete) {
      const target = coaches.find(c => c.id === coachToDelete);
      const hasLinkedUser = Boolean(target?.userId);
      if (hasLinkedUser) {
        // Archive coach by default instead of hard-deleting historical profile
        await updateCoach(coachToDelete, { active: false, status: 'Inactive' } as any);
      } else {
        await deleteCoach(coachToDelete);
      }
      setCoachToDelete(null);
    }
  };

  const openEdit = (coach: Coach) => {
    setEditingCoach(coach);
    setName(coach.name);
    setActive(coach.active);
    setPhone(coach.phone || '');
    const coachUser = users.find(u => u.id === coach.userId || ((u.role === 'coach' || u.role === 'fitness_manager') && u.name?.toLowerCase() === coach.name.toLowerCase()));
    setIsFitnessManager(Boolean(coach.isFitnessManager || coachUser?.isFitnessManager || coachUser?.role === 'fitness_manager'));
    setIsEditOpen(true);
  };

  const resetForm = () => {
    setName('');
    setPhone('');
    setActive(true);
    setIsFitnessManager(false);
  };

  // Manage functions
  const openManage = (coach: Coach) => {
    setManagingCoach(coach);
    setIsManageOpen(true);
    if (coach.userId) {
      fetchCoachSchedule(coach.userId);
    } else {
      setCoachSchedule({});
    }
  };

  const fetchCoachSchedule = async (coachUserId: string) => {
    setLoadingSchedule(true);
    try {
      const ref = doc(db, 'coachSchedules', coachUserId);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        setCoachSchedule(snap.data().days || {});
      } else {
        const defaultSched = Object.fromEntries(
          DAYS.map(d => [d.key, { enabled: d.key !== 'sunday', startTime: '09:00', endTime: '21:00' }])
        );
        setCoachSchedule(defaultSched);
      }
    } catch (err) {
      console.error("Error fetching coach schedule:", err);
    } finally {
      setLoadingSchedule(false);
    }
  };

  const handleSaveSchedule = async (coachUserId: string) => {
    setIsSavingSchedule(true);
    try {
      await setDoc(doc(db, 'coachSchedules', coachUserId), {
        coachId: coachUserId,
        days: coachSchedule,
        updatedAt: new Date().toISOString(),
      }, { merge: true });
      alert("Coach schedule saved successfully!");
    } catch (err) {
      console.error("Error saving coach schedule:", err);
      alert("Failed to save coach schedule.");
    } finally {
      setIsSavingSchedule(false);
    }
  };

  const updateDay = (day: string, field: 'enabled' | 'startTime' | 'endTime', value: boolean | string) => {
    setCoachSchedule(prev => {
      const dayData = prev[day] || { enabled: false, startTime: '09:00', endTime: '21:00' };
      return {
        ...prev,
        [day]: { ...dayData, [field]: value }
      };
    });
  };

  // Memoized stats for the active coach
  const coachClients = React.useMemo(() => {
    if (!managingCoach || !managingCoach.userId) return [];
    const trainerSessions = ptPackageRecords.filter(r => r.trainerId === managingCoach.userId);
    const clientIds = Array.from(new Set(trainerSessions.map(s => s.clientId)));
    
    return clientIds.map(cid => {
      const client = clients.find(c => c.id === cid);
      if (!client) return null;
      
      const attendedCount = trainerSessions.filter(s => s.clientId === cid && s.status === 'Attended').length;
      const scheduledCount = trainerSessions.filter(s => s.clientId === cid && s.status === 'Scheduled').length;
      
      return {
        id: client.id,
        name: client.name,
        phone: client.phone,
        status: client.status,
        packageType: client.packageType || 'N/A',
        sessionsTrained: attendedCount,
        sessionsScheduled: scheduledCount,
        sessionsRemaining: client.sessionsRemaining
      };
    }).filter(Boolean);
  }, [managingCoach, ptPackageRecords, clients]);

  const revenueDetails = React.useMemo(() => {
    if (!managingCoach) return { total: 0, thisMonth: 0, payments: [] };
    const coachPayments = payments.filter(p => 
      (p.coachName || '').toLowerCase() === managingCoach.name.toLowerCase() ||
      (p.coach_name || '').toLowerCase() === managingCoach.name.toLowerCase()
    );
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();

    const total = coachPayments.reduce((acc, p) => acc + (Number(p.amount_paid) || Number(p.amount) || 0), 0);
    const thisMonth = coachPayments.reduce((acc, p) => {
      const pDate = p.date ? new Date(p.date) : p.created_at ? new Date(p.created_at) : null;
      if (pDate && pDate.getFullYear() === currentYear && pDate.getMonth() === currentMonth) {
        return acc + (Number(p.amount_paid) || Number(p.amount) || 0);
      }
      return acc;
    }, 0);

    return {
      total,
      thisMonth,
      payments: coachPayments.sort((a, b) => {
        const dateA = a.date || a.created_at || '';
        const dateB = b.date || b.created_at || '';
        return dateB.localeCompare(dateA);
      })
    };
  }, [managingCoach, payments]);

  const linkedUser = React.useMemo(() => {
    if (!managingCoach) return null;
    return users.find(u => u.id === managingCoach.userId || ((u.role === 'coach' || u.role === 'fitness_manager') && u.name?.toLowerCase() === managingCoach.name?.toLowerCase()));
  }, [managingCoach, users]);

  const rawEffectiveCoachId = managingCoach?.coachId || linkedUser?.coachId;
  const effectiveCoachId = rawEffectiveCoachId && /^COACH-\d+$/i.test(rawEffectiveCoachId) ? rawEffectiveCoachId : undefined;
  const effectiveEmail = managingCoach?.email || linkedUser?.email;
  const effectiveUserId = managingCoach?.userId || linkedUser?.id;
  const hasAccount = Boolean(effectiveUserId);

  const visibleCoaches = React.useMemo(() => {
    const q = coachSearch.trim().toLowerCase();
    return coaches
      .filter((c) => {
        if (coachStatusFilter === 'active' && !c.active) return false;
        if (coachStatusFilter === 'inactive' && c.active) return false;
        if (q) {
          const hay = `${c.name || ''} ${c.coachId || ''} ${c.phone || ''} ${c.email || ''} ${(c as any).specialty || ''} ${(c as any).department || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.active !== b.active) return a.active ? -1 : 1;
        return String(a.name || '').localeCompare(String(b.name || ''));
      });
  }, [coaches, coachSearch, coachStatusFilter]);

  const activeCoachCount = React.useMemo(() => coaches.filter(c => c.active).length, [coaches]);
  const inactiveCoachCount = React.useMemo(() => coaches.filter(c => !c.active).length, [coaches]);

  if (!canAccessSettings) {
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-muted-foreground">You do not have permission to view this page.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {isInzan && (
        <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-1.5 rounded-xl bg-muted/60 p-1.5 border border-border w-full sm:max-w-2xl">
          {[
            { id: 'coaches' as const, label: 'Trainers & Coaches', icon: Users },
            { id: 'assessments' as const, label: 'Assessment Queue', icon: Briefcase },
            { id: 'payroll' as const, label: 'Monthly Payroll', icon: DollarSign },
          ].map((tab) => {
            const Icon = tab.icon;
            const activeTab = activeCoachTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-pill="true"
                onClick={() => setActiveCoachTab(tab.id)}
                className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer text-center ${
                  activeTab
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/80'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {activeCoachTab === 'assessments' ? (
        <FitnessAssessmentQueue currentUser={currentUser} coaches={coaches} />
      ) : activeCoachTab === 'payroll' ? (
        <GymPayrollHub coaches={coaches} onManageCoach={openManage} />
      ) : (

        <>
          <CoachesFreeNowCard coaches={coaches} users={users} />
          <div className="flex flex-wrap justify-between items-center gap-3">
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight">Coach Management</h2>
            <div className="flex flex-wrap items-center gap-2">
              {isInzan && (
                <Button variant="outline" onClick={() => setIsBulkAssignOpen(true)}>
                  <Upload className="mr-2 h-4 w-4" /> Bulk Assign Sheet
                </Button>
              )}
              <Dialog open={isAddOpen} onOpenChange={(open) => { setIsAddOpen(open); if (!open) resetForm(); }}>
                <DialogTrigger render={<Button />}>
                  <Plus className="mr-2 h-4 w-4" /> Add Coach
                </DialogTrigger>
          <DialogContent className="w-[95vw] sm:max-w-xl md:max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-8">
            <DialogHeader>
              <DialogTitle className="text-xl md:text-2xl font-bold">Add New Coach</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label>Coach Name</Label>
                <Input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. SHADY YOUSSEF" />
              </div>
              <div className="space-y-2">
                <Label>Phone Number</Label>
                <Input value={phone} onChange={e => setPhone(e.target.value)} placeholder="e.g. +20 123 456 7890" />
              </div>
              <div className="space-y-2">
                <Label>Active Status</Label>
                <Select value={active ? "true" : "false"} onValueChange={v => v && setActive(v === "true")}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="true">Active</SelectItem>
                    <SelectItem value="false">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {isInzan && (
                <div className="flex items-center justify-between rounded-xl border border-amber-200/60 dark:border-amber-900/40 bg-amber-50/50 dark:bg-amber-950/20 p-3.5">
                  <div className="space-y-0.5">
                    <Label className="text-sm font-semibold text-amber-950 dark:text-amber-100 flex items-center gap-1.5">
                      <Shield className="h-4 w-4 text-amber-600" /> Fitness Manager Role
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Grants access to Fitness Manager Triage board to distribute assessment requests and oversee all members & coaches.
                    </p>
                  </div>
                  <Switch
                    checked={isFitnessManager}
                    onCheckedChange={setIsFitnessManager}
                  />
                </div>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setIsAddOpen(false)}>Cancel</Button>
              <Button onClick={handleAdd}>Save Coach</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
            </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={coachSearch}
            onChange={(e) => setCoachSearch(e.target.value)}
            placeholder="Search coaches by name, ID, phone, or specialty..."
            className="pl-9 pr-9 h-10 rounded-xl"
          />
          {coachSearch && (
            <button
              type="button"
              onClick={() => setCoachSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="grid grid-cols-3 sm:flex items-center gap-1 bg-muted/50 p-1 rounded-xl border w-full sm:w-fit">
          {([
            { id: 'all', label: `All (${coaches.length})` },
            { id: 'active', label: `Active (${activeCoachCount})` },
            { id: 'inactive', label: `Inactive (${inactiveCoachCount})` },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              type="button"
              data-pill="true"
              onClick={() => setCoachStatusFilter(tab.id)}
              className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer truncate ${
                coachStatusFilter === tab.id
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Responsive Mobile & Tablet Cards (< lg) — fits 320px foldables, iPhones & iPads with zero horizontal overflow */}
      <div className="lg:hidden space-y-3">
        {visibleCoaches.map((coach, idx) => {
          const coachUser = users.find((u) => u.id === coach.userId || ((u.role === 'coach' || u.role === 'fitness_manager') && u.name?.toLowerCase() === coach.name.toLowerCase()));
          const rawCoachId = coach.coachId || coachUser?.coachId;
          const rowCoachId = rawCoachId && /^COACH-\d+$/i.test(rawCoachId) ? rawCoachId : undefined;
          const rowEmail = coach.email || coachUser?.email;
          const rowUserId = coach.userId || coachUser?.id;
          const coachRef: CoachTargetRef = {
            id: rowUserId || coach.id,
            userId: rowUserId,
            coachDocId: coach.id,
            coachId: rowCoachId || rawCoachId,
            name: coach.name,
            email: rowEmail,
            phone: coach.phone,
          };
          const assignedMembersCount = clients.filter((cl) => clientBelongsToCoach(cl, coachRef)).length;
          const isManagerRole = isInzan && (coach.isFitnessManager || coachUser?.isFitnessManager || coachUser?.role === 'fitness_manager');

          return (
            <Card
              key={coach.id}
              className="overflow-hidden border border-border bg-card apple-card-enter apple-card-interactive"
              style={{ '--stagger': Math.min(idx, 8) } as React.CSSProperties}
            >
              <CardContent className="p-3.5 sm:p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    {rowCoachId ? (
                      <span className="font-mono font-bold text-xs bg-primary/10 text-primary px-2.5 py-1 rounded-md">
                        {rowCoachId}
                      </span>
                    ) : rowUserId ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-[11px] gap-1 border-dashed border-amber-400/60 text-amber-600 dark:text-amber-300"
                        onClick={async () => {
                          try {
                            const counterRef = doc(db, 'counters', 'coaches');
                            const nextId = await runTransaction(db, async (transaction) => {
                              const counterDoc = await transaction.get(counterRef);
                              const currentId = counterDoc.exists() ? (counterDoc.data().lastId || 0) : 0;
                              transaction.set(counterRef, { lastId: currentId + 1 }, { merge: true });
                              return currentId + 1;
                            });
                            const newCoachId = `COACH-${String(nextId).padStart(3, '0')}`;
                            await updateDoc(doc(db, 'coaches', coach.id), { coachId: newCoachId });
                            await updateDoc(doc(db, 'users', rowUserId), { coachId: newCoachId });
                            alert(`Assigned Coach ID: ${newCoachId} to ${coach.name}`);
                          } catch (err: any) {
                            alert(`Failed to assign ID: ${err?.message || String(err)}`);
                          }
                        }}
                      >
                        <Sparkles className="h-3 w-3" /> Assign ID
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-[11px] gap-1 border-dashed border-primary/40 text-primary"
                        onClick={async () => {
                          const res = await createPortalAccountForCoach(coach);
                          if (res.success && res.user) {
                            alert(`Created Coach Portal account for ${coach.name}.\nCoach ID: ${res.user.coachId}\nDefault Password: 12345678`);
                          } else {
                            alert(`Failed to create account: ${res.error || 'Unknown error'}`);
                          }
                        }}
                      >
                        <Sparkles className="h-3 w-3" /> Create ID
                      </Button>
                    )}
                  </div>
                  {coach.active ? (
                    <Badge className="bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/20" variant="outline">Active</Badge>
                  ) : (
                    <Badge variant="outline" className="text-muted-foreground border-muted-foreground/20">Inactive</Badge>
                  )}
                </div>

                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="font-bold text-sm text-foreground">{coach.name}</p>
                    {(coach as any).specialty && (
                      <Badge variant="outline" className="text-[10px] font-medium bg-muted/60 text-muted-foreground">
                        {(coach as any).specialty}
                      </Badge>
                    )}
                    {isManagerRole && (
                      <Badge variant="outline" className="bg-amber-500/10 text-amber-600 dark:text-amber-300 border-amber-500/30 text-[10px] gap-1 font-semibold">
                        <Shield className="w-2.5 h-2.5" /> Fitness Manager
                      </Badge>
                    )}
                  </div>
                  {rowEmail && (
                    <p className="text-[11px] text-muted-foreground font-mono break-all">{rowEmail}</p>
                  )}
                  <p className="text-xs font-mono text-foreground/80 flex items-center gap-1.5">
                    <Phone className="h-3 w-3 text-muted-foreground shrink-0" />
                    <span>{coach.phone || 'No phone on file'}</span>
                  </p>
                </div>

                <div className="flex flex-col gap-2 pt-2.5 border-t border-border/60">
                  <Button
                    variant="default"
                    size="sm"
                    className={`w-full h-10 text-xs gap-1.5 font-bold whitespace-nowrap ${
                      isInzan ? '' : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    }`}
                    onClick={() => {
                      setRosterInitialTab('assign');
                      setRosterCoachModal(coachRef);
                    }}
                  >
                    <Users className="h-3.5 w-3.5 shrink-0" />
                    <span>Members ({assignedMembersCount}) &amp; Schedule</span>
                  </Button>
                  <div className="flex items-center gap-1.5">
                    {rowUserId && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1 min-w-0 h-9 text-xs gap-1 px-2.5 text-amber-600 dark:text-amber-300 border-amber-500/40 whitespace-nowrap"
                        onClick={() => handleResetCoachPassword(rowUserId, coach.name)}
                      >
                        <RotateCcw className="h-3 w-3 shrink-0" />
                        <span className="truncate">Reset PW</span>
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1 min-w-0 h-9 gap-1.5 px-2.5 text-xs whitespace-nowrap"
                      onClick={() => openManage(coach)}
                    >
                      <Briefcase className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">Manage</span>
                    </Button>
                    <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0" onClick={() => openEdit(coach)} aria-label="Edit coach">
                      <Edit className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" className="text-destructive h-9 w-9 shrink-0 hover:bg-destructive/10" onClick={() => handleDelete(coach.id)} aria-label="Delete coach">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
        {visibleCoaches.length === 0 && (
          <Card>
            <CardContent className="text-center text-muted-foreground py-8 text-sm">
              {coaches.length === 0 ? 'No coaches found. Create one to get started.' : 'No coaches match your current search or filter.'}
            </CardContent>
          </Card>
        )}
      </div>

      {/* Desktop Full Table (>= lg) */}
      <Card className="hidden lg:block overflow-hidden">
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Coach ID</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleCoaches.map(coach => {
                const coachUser = users.find(u => u.id === coach.userId || ((u.role === 'coach' || u.role === 'fitness_manager') && u.name?.toLowerCase() === coach.name.toLowerCase()));
                const rawCoachId = coach.coachId || coachUser?.coachId;
                // Only treat as a valid coach ID if it matches COACH-XXX pattern
                const rowCoachId = rawCoachId && /^COACH-\d+$/i.test(rawCoachId) ? rawCoachId : undefined;
                const rowEmail = coach.email || coachUser?.email;
                const rowUserId = coach.userId || coachUser?.id;
                const rowHasAccount = Boolean(rowUserId);
                const coachRef: CoachTargetRef = {
                  id: rowUserId || coach.id,
                  userId: rowUserId,
                  coachDocId: coach.id,
                  coachId: rowCoachId || rawCoachId,
                  name: coach.name,
                  email: rowEmail,
                  phone: coach.phone,
                };
                const assignedMembersCount = clients.filter((cl) => clientBelongsToCoach(cl, coachRef)).length;

                return (
                  <TableRow key={coach.id}>
                    <TableCell>
                      {rowCoachId ? (
                        <span className="font-mono font-bold text-xs bg-primary/10 text-primary px-2.5 py-1 rounded-md">
                          {rowCoachId}
                        </span>
                      ) : rowUserId ? (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 text-[11px] gap-1 border-dashed border-amber-400/60 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/30"
                          onClick={async () => {
                            try {
                              const counterRef = doc(db, 'counters', 'coaches');
                              const nextId = await runTransaction(db, async (transaction) => {
                                const counterDoc = await transaction.get(counterRef);
                                let currentId = 0;
                                if (counterDoc.exists()) {
                                  currentId = counterDoc.data().lastId || 0;
                                }
                                transaction.set(counterRef, { lastId: currentId + 1 }, { merge: true });
                                return currentId + 1;
                              });
                              const newCoachId = `COACH-${String(nextId).padStart(3, '0')}`;
                              // Update the coaches document
                              await updateDoc(doc(db, 'coaches', coach.id), { coachId: newCoachId });
                              // Update the users document too
                              await updateDoc(doc(db, 'users', rowUserId), { coachId: newCoachId });
                              alert(`Assigned Coach ID: ${newCoachId} to ${coach.name}`);
                            } catch (err: any) {
                              alert(`Failed to assign ID: ${err?.message || String(err)}`);
                            }
                          }}
                        >
                          <Sparkles className="h-3 w-3" /> Assign ID
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 text-[11px] gap-1 border-dashed border-primary/40 text-primary hover:bg-primary/10"
                          onClick={async () => {
                            const res = await createPortalAccountForCoach(coach);
                            if (res.success && res.user) {
                              alert(`Success! Created Coach Portal account for ${coach.name}.\n\nCoach ID: ${res.user.coachId}\nDefault Password: 12345678\n\nThe coach can now sign in using the Coach tab on the login screen.`);
                            } else {
                              alert(`Failed to create account: ${res.error || 'Unknown error'}`);
                            }
                          }}
                        >
                          <Sparkles className="h-3 w-3" /> Create ID
                        </Button>
                      )}
                    </TableCell>
                    <TableCell className="font-medium">
                      <div>
                        <div className="flex items-center gap-2">
                          <p>{coach.name}</p>
                          {(coach as any).specialty && (
                            <Badge variant="outline" className="text-[10px] font-medium bg-muted/60 text-muted-foreground">
                              {(coach as any).specialty}
                            </Badge>
                          )}
                          {isInzan && (coach.isFitnessManager || coachUser?.isFitnessManager || coachUser?.role === 'fitness_manager') && (
                            <Badge variant="outline" className="bg-amber-500/10 text-amber-600 border-amber-500/30 text-[10px] gap-1 font-semibold">
                              <Shield className="w-2.5 h-2.5" /> Fitness Manager
                            </Badge>
                          )}
                        </div>
                        {rowEmail && (
                          <p className="text-[11px] text-muted-foreground font-mono truncate max-w-[180px]">{rowEmail}</p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>{coach.phone || '-'}</TableCell>
                    <TableCell>
                      {coach.active ? (
                        <Badge className="bg-green-500/10 text-green-500 hover:bg-green-500/20 border-green-500/20" variant="outline">Active</Badge>
                      ) : (
                        <Badge variant="outline" className="text-muted-foreground border-muted-foreground/20">Inactive</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end items-center gap-1.5 flex-wrap">
                        <Button
                          variant="default"
                          size="sm"
                          className="h-8 text-xs gap-1.5 font-bold bg-emerald-600 hover:bg-emerald-500 text-white"
                          onClick={() => {
                            setRosterInitialTab('assign');
                            setRosterCoachModal(coachRef);
                          }}
                        >
                          <Users className="h-3.5 w-3.5" /> Members ({assignedMembersCount}) &amp; Schedule
                        </Button>
                        {rowUserId && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 text-xs gap-1 text-amber-600 border-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30"
                            onClick={() => handleResetCoachPassword(rowUserId, coach.name)}
                            title="Reset password to 12345678"
                          >
                            <RotateCcw className="h-3 w-3" /> Reset PW
                          </Button>
                        )}
                        <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => openManage(coach)}>
                          <Briefcase className="h-3.5 w-3.5" /> Manage
                        </Button>
                        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => openEdit(coach)}>
                          <Edit className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" className="text-destructive h-8 w-8 hover:bg-destructive/10" onClick={() => handleDelete(coach.id)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
              {visibleCoaches.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-muted-foreground py-8">
                    {coaches.length === 0 ? 'No coaches found. Create one to get started.' : 'No coaches match your current search or filter.'}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      </>
      )}

      {/* Edit Coach Modal */}
      <Dialog open={isEditOpen} onOpenChange={(open) => { setIsEditOpen(open); if (!open) resetForm(); }}>
        <DialogContent className="w-[95vw] sm:max-w-xl md:max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-8">
          <DialogHeader>
            <DialogTitle className="text-xl md:text-2xl font-bold">Edit Coach</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Coach Name</Label>
              <Input value={name} onChange={e => setName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Phone Number</Label>
              <Input value={phone} onChange={e => setPhone(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Active Status</Label>
              <Select value={active ? "true" : "false"} onValueChange={v => v && setActive(v === "true")}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="true">Active</SelectItem>
                  <SelectItem value="false">Inactive</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {isInzan && (
              <div className="flex items-center justify-between rounded-xl border border-amber-200/60 dark:border-amber-900/40 bg-amber-50/50 dark:bg-amber-950/20 p-3.5">
                <div className="space-y-0.5">
                  <Label className="text-sm font-semibold text-amber-950 dark:text-amber-100 flex items-center gap-1.5">
                    <Shield className="h-4 w-4 text-amber-600" /> Fitness Manager Role
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Grants access to Fitness Manager Triage board to distribute assessment requests and oversee all members & coaches.
                  </p>
                </div>
                <Switch
                  checked={isFitnessManager}
                  onCheckedChange={setIsFitnessManager}
                />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsEditOpen(false)}>Cancel</Button>
            <Button onClick={handleEdit}>Update Coach</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Manage Coach Dialog */}
      <Dialog open={isManageOpen} onOpenChange={setIsManageOpen}>
        <DialogContent className="sm:max-w-[640px] max-h-[85vh] flex flex-col p-0 overflow-hidden">
          <DialogHeader className="p-6 pb-2">
            <DialogTitle className="flex items-center gap-2 text-xl font-bold">
              <Briefcase className="h-5 w-5 text-primary" />
              Manage Coach: {managingCoach?.name}
            </DialogTitle>
            <DialogDescription>
              View detailed statistics, clients roster, scheduling, and payment revenue.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto px-6 pb-6">
            <Tabs defaultValue="profile" className="w-full">
              <TabsList className="flex sm:grid w-full sm:grid-cols-5 mb-4 overflow-x-auto no-scrollbar">
                <TabsTrigger value="profile">Profile</TabsTrigger>
                <TabsTrigger value="schedule">Schedule</TabsTrigger>
                <TabsTrigger value="clients">Clients</TabsTrigger>
                <TabsTrigger value="revenue">Revenue</TabsTrigger>
                <TabsTrigger value="payouts">Payouts & Rates</TabsTrigger>
              </TabsList>

              {/* Profile Tab */}
              <TabsContent value="profile" className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Card className="bg-muted/30">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                        <Phone className="h-4 w-4" /> Contact Information
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-1">
                      <p className="text-sm font-semibold">{managingCoach?.name}</p>
                      <p className="text-sm text-muted-foreground">{managingCoach?.phone || 'No phone recorded'}</p>
                      <div className="mt-2">
                        {managingCoach?.active ? (
                          <Badge className="bg-green-500/10 text-green-500 border-green-500/20" variant="outline">Active status</Badge>
                        ) : (
                          <Badge variant="outline" className="text-muted-foreground border-muted-foreground/20">Inactive status</Badge>
                        )}
                      </div>
                    </CardContent>
                  </Card>

                  <Card className="bg-muted/30">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-medium text-muted-foreground flex items-center justify-between">
                        <span className="flex items-center gap-2">
                          <Shield className="h-4 w-4 text-primary" /> Portal Account Details
                        </span>
                        {hasAccount && (
                          <Badge variant="outline" className="bg-emerald-500/10 text-emerald-600 border-emerald-500/20 text-[10px]">
                            Active Account
                          </Badge>
                        )}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {hasAccount ? (
                        <div className="space-y-3 text-sm">
                          <div className="bg-background/80 p-3 rounded-lg border border-border/60 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs text-muted-foreground font-medium">Coach ID (Login ID):</span>
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-bold text-xs bg-primary/10 text-primary px-2 py-0.5 rounded">
                                  {effectiveCoachId || 'COACH-001'}
                                </span>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="h-6 w-6"
                                  onClick={() => {
                                    navigator.clipboard.writeText(effectiveCoachId || '');
                                    setCopiedCoachId(effectiveCoachId || null);
                                    setTimeout(() => setCopiedCoachId(null), 2000);
                                  }}
                                  title="Copy Coach ID"
                                >
                                  {copiedCoachId === effectiveCoachId ? <CheckCircle2 className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                                </Button>
                              </div>
                            </div>

                            {effectiveEmail && (
                              <div className="flex items-center justify-between text-xs">
                                <span className="text-muted-foreground">Login Email:</span>
                                <span className="font-mono text-muted-foreground truncate max-w-[200px]" title={effectiveEmail}>
                                  {effectiveEmail}
                                </span>
                              </div>
                            )}

                            <div className="flex items-center justify-between text-xs pt-1 border-t border-border/40">
                              <span className="text-muted-foreground">Default Password:</span>
                              <span className="font-mono text-xs font-semibold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.2 rounded">
                                12345678
                              </span>
                            </div>
                          </div>

                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-[11px] text-muted-foreground bg-muted/50 p-2 rounded">
                              <span>How to log in:</span>
                              <span className="font-medium text-foreground">Select Coach tab → Enter Coach ID & Password</span>
                            </div>

                            {effectiveUserId && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="w-full text-xs h-8 gap-1.5 text-amber-600 hover:text-amber-700 hover:bg-amber-50 dark:hover:bg-amber-950/30 border-amber-300"
                                disabled={isResettingPassword}
                                onClick={() => handleResetCoachPassword(effectiveUserId, managingCoach?.name || 'Coach')}
                              >
                                <RotateCcw className={`h-3.5 w-3.5 ${isResettingPassword ? 'animate-spin' : ''}`} />
                                {isResettingPassword ? 'Resetting Password...' : 'Reset Password to "12345678"'}
                              </Button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="text-sm space-y-3 py-1">
                          <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-lg text-xs space-y-1">
                            <p className="font-semibold text-amber-800 dark:text-amber-400">No login account linked</p>
                            <p className="text-muted-foreground">
                              This coach cannot log in yet. Click below to create their Coach Portal login credentials.
                            </p>
                          </div>

                          <Button
                            type="button"
                            size="sm"
                            className="w-full text-xs h-9 gap-1.5 font-semibold bg-primary hover:bg-primary/90 text-primary-foreground shadow-sm"
                            disabled={isCreatingAccount || !managingCoach}
                            onClick={handleCreatePortalAccount}
                          >
                            <Sparkles className={`h-3.5 w-3.5 ${isCreatingAccount ? 'animate-spin' : ''}`} />
                            {isCreatingAccount ? 'Creating Account...' : '✨ Create Coach Portal Account'}
                          </Button>
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  {isInzan && (
                    <Card className="bg-muted/30 md:col-span-2 border-amber-200/60 dark:border-amber-900/40">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-medium text-muted-foreground flex items-center justify-between">
                          <span className="flex items-center gap-2">
                            <Shield className="h-4 w-4 text-amber-600" /> Fitness Manager Role
                          </span>
                          {(managingCoach?.isFitnessManager || linkedUser?.isFitnessManager || linkedUser?.role === 'fitness_manager') ? (
                            <Badge className="bg-amber-600 text-white text-[10px]">
                              Active Fitness Manager
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-muted-foreground text-[10px]">
                              Standard Coach
                            </Badge>
                          )}
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="space-y-0.5">
                            <p className="text-sm font-semibold">Triage & Assignment Privileges</p>
                            <p className="text-xs text-muted-foreground">
                              When enabled, this coach logs in through the Coach Portal with the Fitness Manager Triage queue active.
                            </p>
                          </div>
                          <Switch
                            checked={Boolean(managingCoach?.isFitnessManager || linkedUser?.isFitnessManager || linkedUser?.role === 'fitness_manager')}
                            onCheckedChange={async (checked) => {
                              if (!managingCoach) return;
                              try {
                                await updateCoach(managingCoach.id, { isFitnessManager: checked });
                                setManagingCoach(prev => prev ? { ...prev, isFitnessManager: checked } : null);
                              } catch (err: any) {
                                alert(`Failed to update Fitness Manager status: ${err?.message || String(err)}`);
                              }
                            }}
                          />
                        </div>
                      </CardContent>
                    </Card>
                  )}
                </div>
              </TabsContent>

              {/* Schedule Tab */}
              <TabsContent value="schedule" className="space-y-4">
                {!managingCoach?.userId ? (
                  <div className="flex flex-col items-center justify-center p-8 bg-muted/20 border border-dashed rounded-lg gap-2 text-center">
                    <Calendar className="h-10 w-10 text-muted-foreground/50" />
                    <p className="text-sm font-medium">No schedule available</p>
                    <p className="text-xs text-muted-foreground max-w-sm">
                      Schedules can only be managed for coaches with active portal accounts. Enable the coach to create one.
                    </p>
                  </div>
                ) : loadingSchedule ? (
                  <div className="flex items-center justify-center py-12">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex justify-between items-center pb-2 border-b">
                      <p className="text-sm text-muted-foreground">Set coach weekly hours and availability.</p>
                      <Button 
                        size="sm" 
                        onClick={() => handleSaveSchedule(managingCoach.userId!)} 
                        disabled={isSavingSchedule}
                        className="gap-1.5 h-8 font-semibold"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {isSavingSchedule ? 'Saving...' : 'Save Schedule'}
                      </Button>
                    </div>

                    <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
                      {DAYS.map(({ key, label }) => {
                        const day = coachSchedule[key] || { enabled: false, startTime: '09:00', endTime: '21:00' };
                        return (
                          <div key={key} className={`flex items-center justify-between p-3 border rounded-lg bg-card/50 transition-opacity ${day.enabled ? '' : 'opacity-60'}`}>
                            <div className="flex items-center gap-3">
                              <Switch 
                                checked={day.enabled}
                                onCheckedChange={(v) => updateDay(key, 'enabled', v)}
                              />
                              <span className="text-sm font-semibold">{label}</span>
                            </div>

                            {day.enabled ? (
                              <div className="flex items-center gap-3">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[10px] text-muted-foreground">From</span>
                                  <Input 
                                    type="time" 
                                    value={day.startTime || '09:00'} 
                                    onChange={(e) => updateDay(key, 'startTime', e.target.value)} 
                                    className="h-8 w-24 text-xs" 
                                  />
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[10px] text-muted-foreground">To</span>
                                  <Input 
                                    type="time" 
                                    value={day.endTime || '21:00'} 
                                    onChange={(e) => updateDay(key, 'endTime', e.target.value)} 
                                    className="h-8 w-24 text-xs" 
                                  />
                                </div>
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground italic mr-2">Unavailable / Off</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </TabsContent>

              {/* Clients Tab */}
              <TabsContent value="clients" className="space-y-4">
                {managingCoach && (
                  <CoachRosterSchedulerPanel
                    coach={{
                      id: effectiveUserId || managingCoach.id,
                      userId: effectiveUserId,
                      coachDocId: managingCoach.id,
                      coachId: effectiveCoachId || rawEffectiveCoachId,
                      name: managingCoach.name,
                      email: effectiveEmail,
                      phone: managingCoach.phone,
                    }}
                    clients={clients}
                    currentUserName={currentUser?.name || 'Admin'}
                  />
                )}
              </TabsContent>

              {/* Revenue Tab */}
              <TabsContent value="revenue" className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <Card className="bg-muted/20">
                    <CardHeader className="p-3 pb-1">
                      <CardDescription className="text-xs uppercase tracking-wider">This Month's Revenue</CardDescription>
                    </CardHeader>
                    <CardContent className="p-3 pt-0">
                      <p className="text-2xl font-bold text-green-500">{revenueDetails.thisMonth.toLocaleString()} LE</p>
                    </CardContent>
                  </Card>
                  <Card className="bg-muted/20">
                    <CardHeader className="p-3 pb-1">
                      <CardDescription className="text-xs uppercase tracking-wider">Total Revenue Generated</CardDescription>
                    </CardHeader>
                    <CardContent className="p-3 pt-0">
                      <p className="text-2xl font-bold text-primary">{revenueDetails.total.toLocaleString()} LE</p>
                    </CardContent>
                  </Card>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                    <DollarSign className="h-3.5 w-3.5 text-primary" /> Payments Breakdown ({revenueDetails.payments.length})
                  </p>

                  {revenueDetails.payments.length === 0 ? (
                    <p className="text-xs text-muted-foreground italic text-center py-6 border rounded-lg border-dashed">
                      No revenue transactions logged under this coach name.
                    </p>
                  ) : (
                    <div className="border rounded-lg max-h-[200px] overflow-y-auto pr-1">
                      <Table>
                        <TableHeader className="bg-muted/40 sticky top-0 z-10">
                          <TableRow>
                            <TableHead className="py-2 text-xs">Date</TableHead>
                            <TableHead className="py-2 text-xs">Client</TableHead>
                            <TableHead className="py-2 text-xs">Package</TableHead>
                            <TableHead className="py-2 text-xs text-right">Paid</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {revenueDetails.payments.map(p => (
                            <TableRow key={p.id}>
                              <TableCell className="py-2 text-xs font-mono">
                                {p.date ? format(parseISO(p.date), 'dd MMM yyyy') : p.created_at ? format(parseISO(p.created_at), 'dd MMM yyyy') : '-'}
                              </TableCell>
                              <TableCell className="py-2 text-xs">{p.client_name}</TableCell>
                              <TableCell className="py-2 text-xs truncate max-w-[120px]">{p.packageType}</TableCell>
                              <TableCell className="py-2 text-xs text-right font-mono font-bold text-green-500">{(p.amount_paid || p.amount || 0).toLocaleString()} LE</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>
              </TabsContent>
              
              {/* Payouts & Rates Tab */}
              <TabsContent value="payouts" className="space-y-4">
                {managingCoach && (
                  <PayoutCalculator 
                    coachId={managingCoach.id} 
                    coachName={managingCoach.name} 
                  />
                )}
              </TabsContent>
            </Tabs>
          </div>

          <DialogFooter className="p-4 border-t bg-muted/30">
            <Button onClick={() => setIsManageOpen(false)} className="w-full sm:w-auto font-semibold">
              Done / Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog 
        isOpen={isConfirmDeleteOpen}
        onOpenChange={setIsConfirmDeleteOpen}
        title="Delete Coach"
        description="Are you sure you want to delete this coach? This action cannot be undone."
        onConfirm={confirmDelete}
        variant="destructive"
        confirmText="Delete"
      />

      <CoachRosterSchedulerModal
        open={Boolean(rosterCoachModal)}
        onOpenChange={(open) => {
          if (!open) setRosterCoachModal(null);
        }}
        coach={rosterCoachModal}
        clients={clients}
        initialTab={rosterInitialTab}
        currentUserName={currentUser?.name || 'Admin'}
      />

      {isInzan && (
        <BulkCoachAssignmentModal
          open={isBulkAssignOpen}
          onOpenChange={setIsBulkAssignOpen}
          coaches={coaches}
          users={users}
          addCoach={addCoach}
          createPortalAccountForCoach={createPortalAccountForCoach}
        />
      )}
    </div>
  );
}

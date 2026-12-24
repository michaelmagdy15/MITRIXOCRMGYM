import React, { useState, useEffect, useMemo } from 'react';
import { Card, CardHeader, CardTitle, CardContent, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { useClasses } from '../hooks/useClasses';
import { useMasterClasses } from '../hooks/useMasterClasses';
import { MasterClassLibraryManager } from './classes/MasterClassLibraryManager';
import { canDeleteClassSession } from '../utils/classDeletionGuardrail';
import { ClassAnalytics } from './ClassAnalytics';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { collection, getDocs, doc, updateDoc, setDoc, arrayUnion, arrayRemove, query, where, increment } from 'firebase/firestore';
import { isTenantInzan, getScopedManagementHubCapabilities } from '../utils/inzanOrg';
import { InzanPageHeader } from './inzan/InzanPageShell';
import { isSgfAcademyOwnerUser, isPaymentInRevenueScope } from '../utils/permissions';
import { isSgfClassSchedule, isSgfOnlyInstructor } from '../utils/sgfScope';
import { addAuditLog } from '../services/auditService';
import { db, auth, getTenantId } from '../firebase';
import { pickBestStrikeActivePackage } from '../utils/strikeActivePackage';
import { User, Client } from '../types';
import { ClassSchedule } from '../types/class';
import { 
  Calendar, 
  Search, 
  Filter, 
  Plus, 
  Trash2, 
  Users, 
  Flame, 
  Clock, 
  ChevronLeft, 
  ChevronRight, 
  MapPin, 
  CheckCircle2, 
  Edit, 
  AlertCircle,
  AlertTriangle,
  XCircle,
  Check,
  X,
  Phone,
  UserPlus,
  UserCheck,
  UserX,
  Sparkles,
  FileSpreadsheet,
  BookOpen,
  MessageCircle
} from 'lucide-react';
import AttendanceReconciliationModal from './attendance/AttendanceReconciliationModal';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { useAppContext } from '../context';
import { format, addWeeks, isToday, isTomorrow, isThisWeek, parseISO } from 'date-fns';
import { safeFormatDate, safeFormatTime, safeFormatDistanceToNow, toValidDate } from '../utils/dateUtils';
import { getSessionAllowedTiers, toCanonicalTier, CanonicalTier, CANONICAL_TIER_LABELS } from '../utils/memberCategories';
import { resolveAttendee } from '../utils/attendeeUtils';
import { promoteNextWaitlistedMember } from '../utils/memberBenefitsWallet';
import { buildWhatsAppWaitlistPromotionUrl, openWhatsAppUrl } from '../utils/whatsappTemplates';
import { toast } from 'sonner';

export const TIER_OPTIONS: { id: CanonicalTier; label: string }[] = [
  { id: 'KIDS_WELCOME', label: 'Kids Welcome' },
  { id: 'KIDS', label: 'Kids' },
  { id: 'KIDS_PRO', label: 'Kids Pro' },
  { id: 'KIDS_FIGHTER', label: 'Kids Fighter' },
  { id: 'JUNIORS_WELCOME', label: 'Junior Welcome' },
  { id: 'JUNIORS', label: 'Juniors' },
  { id: 'JUNIORS_PRO', label: 'Juniors Pro' },
  { id: 'JUNIORS_FIGHTER', label: 'Junior Fighter' },
  { id: 'ADULT', label: 'Adults' }
];

export const BASE_CATEGORIES = [
  'Adults',
  'Kids',
  'Juniors', 'SGF', 'MMA',
  'Boxing',
  'HIIT',
  'Strength & Conditioning',
  'Cardio Blast',
  'Yoga & Flexibility',
  'Pilates',
  'Mobility & Core',
  'Cross Training',
  'Spinning'
];

export const ClassManager: React.FC = () => {
  const { classes, loading, addClass, updateClass, cancelClass, deleteClass } = useClasses();
  const { masterClasses } = useMasterClasses();
  const { currentUser } = useAuth();
  const { branches, branding, bookingWindow } = useSettings();
  const defaultCutoffMinutes = bookingWindow?.defaultCutoffMinutes ?? 60;
  const { clients, payments, setActiveTab, setActiveClientId, addCoach } = useAppContext();
  const isInzanClassTenant = isTenantInzan(branding?.companyName);
  const mgmtCaps = useMemo(() => getScopedManagementHubCapabilities(currentUser as any), [currentUser]);
  const [quickAddRoleModal, setQuickAddRoleModal] = useState<'trainer' | 'instructor' | null>(null);
  const [quickStaffName, setQuickStaffName] = useState('');
  const [quickStaffPhone, setQuickStaffPhone] = useState('');
  const [quickStaffSaving, setQuickStaffSaving] = useState(false);

  const handleQuickAddClassStaff = async () => {
    if (!quickStaffName.trim() || !quickAddRoleModal) return;
    setQuickStaffSaving(true);
    try {
      await addCoach({
        name: quickStaffName.trim(),
        phone: quickStaffPhone.trim() || undefined,
        active: true,
        specialties: quickAddRoleModal === 'instructor' ? ['Group Classes'] : ['Personal Training'],
      } as any);
      toast.success(
        `${quickAddRoleModal === 'instructor' ? 'Instructor' : 'Trainer'} added & Team Login ready (Default Password: 12345678).`
      );
      setQuickAddRoleModal(null);
      setQuickStaffName('');
      setQuickStaffPhone('');
    } catch (err: any) {
      toast.error(err?.message || 'Could not add trainer/instructor.');
    } finally {
      setQuickStaffSaving(false);
    }
  };
  const isSgfOwner = isSgfAcademyOwnerUser(currentUser);
  const [sgfTarget, setSgfTarget] = useState<string>(() => localStorage.getItem('sgf_monthly_target') || '150000');
  const [newSgfCoachName, setNewSgfCoachName] = useState('');
  const [newSgfCoachEmail, setNewSgfCoachEmail] = useState('');
  const [addingSgfCoach, setAddingSgfCoach] = useState(false);

  const sgfPayments = useMemo(
    () => (payments || []).filter((p) => isPaymentInRevenueScope(p, 'sgf_only')),
    [payments]
  );
  const sgfTotalRevenue = useMemo(
    () => sgfPayments.reduce((sum, p) => sum + (Number((p as any).amount) || 0), 0),
    [sgfPayments]
  );

  const handleAddSgfTrainer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSgfCoachName.trim() || !newSgfCoachEmail.trim()) return;
    setAddingSgfCoach(true);
    try {
      const ref = doc(collection(db, 'users'));
      const payload: User = {
        id: ref.id,
        name: newSgfCoachName.trim(),
        email: newSgfCoachEmail.trim().toLowerCase(),
        role: 'instructor',
        department: 'SGF Academy' as any,
        jobTitle: 'SGF Instructor',
        academyScope: 'sgf',
        isSgfInstructor: true,
        status: 'working',
      };
      await setDoc(ref, { ...payload, specialty: 'SGF / MMA Academy', active: true });
      await setDoc(doc(db, 'coaches', ref.id), { ...payload, specialty: 'SGF / MMA Academy', status: 'Active', active: true });
      setCoaches((prev) => [...prev, payload]);
      setNewSgfCoachName('');
      setNewSgfCoachEmail('');
      toast.success(`Added SGF / MMA Coach: ${payload.name}`);
    } catch (err) {
      console.error('Error adding SGF trainer:', err);
      toast.error('Failed to add SGF trainer.');
    } finally {
      setAddingSgfCoach(false);
    }
  };
  const [coaches, setCoaches] = useState<User[]>([]);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingClass, setEditingClass] = useState<ClassSchedule | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  
  // Filtering & Sorting
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedBranch, setSelectedBranch] = useState<string>('all');
  const [selectedDateFilter, setSelectedDateFilter] = useState<'all' | 'today' | 'tomorrow' | 'week' | 'upcoming' | 'past'>('week');
  const [selectedSpecificDate, setSelectedSpecificDate] = useState<string>('');

  // Form fields
  const [masterClassId, setMasterClassId] = useState<string>('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [classType, setClassType] = useState<'Free' | 'Paid'>('Free');
  const [category, setCategory] = useState('Adults');
  const [selectedTiers, setSelectedTiers] = useState<CanonicalTier[]>(['ADULT']);
  const [instructorId, setInstructorId] = useState('');
  const [instructorName, setInstructorName] = useState('');
  const [date, setDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('11:00');
  const [capacity, setCapacity] = useState(15);
  const [price, setPrice] = useState(0);
  const [branch, setBranch] = useState(branches?.[0] || 'Maxim Compound');
  const [room, setRoom] = useState('');
  const [cutoffMinutes, setCutoffMinutes] = useState<number>(defaultCutoffMinutes);
  const [repeatWeekly, setRepeatWeekly] = useState(false);
  const [repeatWeeks, setRepeatWeeks] = useState(4);
  
  // Cancel/Delete Dialog State
  const [isCancelDialogOpen, setIsCancelDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [targetClass, setTargetClass] = useState<ClassSchedule | null>(null);
  const [cancelReason, setCancelReason] = useState('Coach unavailable due to emergency');
  const [isProcessingCancel, setIsProcessingCancel] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Attendees Roster Modal State
  const [rosterClass, setRosterClass] = useState<ClassSchedule | null>(null);
  const [isRosterOpen, setIsRosterOpen] = useState(false);
  const [rosterSearch, setRosterSearch] = useState('');
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [isAddMemberOpen, setIsAddMemberOpen] = useState(false);
  const [selectedMemberToAdd, setSelectedMemberToAdd] = useState<string>('');
  const [memberSearchTerm, setMemberSearchTerm] = useState('');
  const [cancelledBookings, setCancelledBookings] = useState<any[]>([]);
  const [isBulkSyncing, setIsBulkSyncing] = useState(false);
  const [isReconciliationOpen, setIsReconciliationOpen] = useState(false);
  const [reconcileClassDate, setReconcileClassDate] = useState<string | undefined>(undefined);
  const [reconcileSessionId, setReconcileSessionId] = useState<string | undefined>(undefined);
  const [lastPromotedWhatsApp, setLastPromotedWhatsApp] = useState<{ memberName: string; url: string } | null>(null);

  const activeMasterClasses = useMemo(
    () =>
      (masterClasses || []).filter(
        (mc) => mc.status === 'Active' && (!isSgfOwner || isSgfClassSchedule(mc as any))
      ),
    [masterClasses, isSgfOwner]
  );

  useEffect(() => {
    const fetchCoaches = async () => {
      try {
        const snap = await getDocs(collection(db, 'users'));
        const users = snap.docs.map(d => ({ id: d.id, ...d.data() } as User));
        const activeCoaches = users.filter((u) => {
          const isInactive = u.status === 'nonworking' || (u as any).active === false || Boolean(u.archivedAt);
          if (isInactive) return false;
          const isSgfInst = isSgfOnlyInstructor(u);
          // Isolate SGF instructors strictly to SGF Academy owner/classes
          if (isSgfOwner) {
            return isSgfInst || u.id === currentUser?.id;
          }
          if (isSgfInst) return false;
          return (
            u.role === 'coach' ||
            (u.role as string) === 'trainer' ||
            u.role === 'fitness_manager' ||
            u.role === 'studio_manager' ||
            Boolean(u.isFitnessManager) ||
            u.role === 'admin' ||
            /instructor|trainer|coach/i.test(String(u.jobTitle || ''))
          );
        });
        setCoaches(activeCoaches);
        if (activeCoaches.length > 0 && !instructorId) {
          setInstructorId(activeCoaches[0]?.id || '');
          setInstructorName(activeCoaches[0]?.name || '');
        }
      } catch (err) {
        console.error("Error fetching coaches for class manager:", err);
      }
    };
    fetchCoaches();
  }, [isSgfOwner, currentUser?.id]);

  // Synchronize latest rosterClass and targetClass when classes change in real-time
  useEffect(() => {
    if (rosterClass) {
      const freshClass = classes.find(c => c.id === rosterClass.id);
      if (freshClass) {
        setRosterClass(freshClass);
      }
    }
    if (targetClass) {
      const freshTarget = classes.find(c => c.id === targetClass.id);
      if (freshTarget) {
        setTargetClass(freshTarget);
      }
    }
  }, [classes]);

  useEffect(() => {
    if (!isRosterOpen || !rosterClass?.id) {
      setCancelledBookings([]);
      return;
    }

    let cancelled = false;
    const loadCancelledBookings = async () => {
      try {
        const q = query(
          collection(db, 'classBookings'),
          where('classId', '==', rosterClass.id),
          where('status', '==', 'cancelled')
        );
        const snap = await getDocs(q);
        if (!cancelled) {
          const rows = snap.docs
            .map(d => ({ id: d.id, ...d.data() }))
            .sort((a: any, b: any) => {
              const aTime = toValidDate(a.cancelledAt)?.getTime() || 0;
              const bTime = toValidDate(b.cancelledAt)?.getTime() || 0;
              return bTime - aTime;
            });
          setCancelledBookings(rows);
        }
      } catch (err) {
        console.error('[ClassManager] Error loading cancelled bookings:', err);
        toast.error('Could not load cancelled bookings for this roster.');
      }
    };

    loadCancelledBookings();
    return () => {
      cancelled = true;
    };
  }, [isRosterOpen, rosterClass?.id]);

  // Dynamic Categories from Base + Loaded Classes + Master Classes
  const dynamicCategories = useMemo(() => {
    const catSet = new Set<string>(BASE_CATEGORIES);
    classes.forEach(c => {
      if (c.category) catSet.add(c.category);
    });
    masterClasses.forEach(mc => {
      if (mc.category) catSet.add(mc.category);
    });
    return Array.from(catSet);
  }, [classes, masterClasses]);

  const manualMemberOptions = useMemo(() => {
    const enrolled = new Set([...(rosterClass?.attendees || []), ...(rosterClass?.waitlist || [])].map(String));
    const q = memberSearchTerm.trim().toLowerCase();
    const source = clients.filter(c => !enrolled.has(c.id) && (!c.memberId || !enrolled.has(String(c.memberId))));
    if (!q) return source.slice(0, 50);

    return source.filter(c => {
      const haystack = [
        c.name,
        c.phone,
        c.memberId,
        (c as any).normalized_phone
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(q);
    }).slice(0, 50);
  }, [clients, rosterClass?.attendees, rosterClass?.waitlist, memberSearchTerm]);

  const handleSelectMasterClass = (selectedId: string) => {
    if (!selectedId || selectedId === '__none__') {
      setMasterClassId('');
      return;
    }
    const mc = activeMasterClasses.find(item => item.id === selectedId);
    if (!mc) return;

    setMasterClassId(mc.id);
    setName(mc.name);
    setCategory(mc.category || 'Adults');
    setCapacity(mc.capacity || 15);
    setClassType(mc.classType || 'Free');
    setPrice(mc.classType === 'Free' ? 0 : Number(mc.price || 0));
    setDescription(mc.description || '');
    setImageUrl(mc.imageUrl || '');
    if (mc.branch) {
      setBranch(mc.branch);
    }
    if (mc.allowedTiers && mc.allowedTiers.length > 0) {
      setSelectedTiers(mc.allowedTiers.map(toCanonicalTier));
    }
  };

  const openCreateDialog = () => {
    setEditingClass(null);
    setMasterClassId('');
    setName('');
    setDescription('');
    setImageUrl('');
    setClassType('Free');
    setCategory('Adults');
    setSelectedTiers(['ADULT']);
    if (coaches.length > 0) {
      setInstructorId(coaches[0]?.id || '');
      setInstructorName(coaches[0]?.name || '');
    }
    setDate(format(new Date(), 'yyyy-MM-dd'));
    setStartTime('10:00');
    setEndTime('11:00');
    setCapacity(15);
    setPrice(0);
    setBranch(branches?.[0] || 'Maxim Compound');
    setRoom('');
    setCutoffMinutes(defaultCutoffMinutes);
    setRepeatWeekly(false);
    setRepeatWeeks(4);
    setFormError(null);
    setIsDialogOpen(true);
  };

  const openEditDialog = (cls: ClassSchedule) => {
    setEditingClass(cls);
    setMasterClassId(cls.masterClassId || '');
    setName(cls.name);
    setDescription(cls.description || '');
    setImageUrl(cls.imageUrl || '');
    setClassType(cls.classType || (cls.price > 0 ? 'Paid' : 'Free'));
    setCategory(cls.category || 'Adults');
    const initialTiers = (cls.allowed_tiers && cls.allowed_tiers.length > 0)
      ? cls.allowed_tiers.map(toCanonicalTier)
      : getSessionAllowedTiers(cls);
    setSelectedTiers(initialTiers);
    setInstructorId(cls.instructorId);
    setInstructorName(cls.instructorName);
    
    const validStart = toValidDate(cls.startTime);
    const validEnd = toValidDate(cls.endTime);
    setDate(validStart ? format(validStart, 'yyyy-MM-dd') : format(new Date(), 'yyyy-MM-dd'));
    setStartTime(validStart ? format(validStart, 'HH:mm') : '10:00');
    setEndTime(validEnd ? format(validEnd, 'HH:mm') : '11:00');
    
    setCapacity(cls.capacity);
    setPrice(cls.price);
    setBranch(cls.branch || branches?.[0] || 'Maxim Compound');
    setRoom(cls.room || '');
    setCutoffMinutes(cls.cutoffMinutes ?? defaultCutoffMinutes);
    setRepeatWeekly(false);
    setRepeatWeeks(4);
    setFormError(null);
    setIsDialogOpen(true);
  };

  const openRosterDialog = (cls: ClassSchedule) => {
    setRosterClass(cls);
    setRosterSearch('');
    setIsAddMemberOpen(false);
    setSelectedMemberToAdd('');
    setIsRosterOpen(true);
  };

  const handleTierToggle = (tierId: CanonicalTier) => {
    setSelectedTiers(prev => 
      prev.includes(tierId) 
        ? prev.filter(t => t !== tierId)
        : [...prev, tierId]
    );
  };

  const handleSaveClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError("Class name is required.");
      return;
    }

    if (selectedTiers.length === 0) {
      setFormError("Please select at least one eligible membership tier.");
      return;
    }

    if (endTime <= startTime) {
      setFormError("End time must be later than start time.");
      return;
    }

    setIsSaving(true);
    setFormError(null);

    try {
      const startIso = `${date}T${startTime}:00`;
      const endIso = `${date}T${endTime}:00`;
      const tiersToSave = Array.from(new Set(selectedTiers));
      const effectivePrice = classType === 'Free' ? 0 : (Number(price) || 0);

      if (editingClass) {
        await updateClass(editingClass.id, {
          ...(masterClassId ? { masterClassId } : {}),
          name: name.trim(),
          description: description.trim(),
          ...(imageUrl ? { imageUrl } : {}),
          classType,
          category,
          allowed_tiers: tiersToSave,
          allowedTiers: tiersToSave,
          instructorId,
          instructorName,
          capacity: Number(capacity) || 15,
          price: effectivePrice,
          cutoffMinutes: Number.isFinite(Number(cutoffMinutes)) ? Number(cutoffMinutes) : defaultCutoffMinutes,
          date,
          time: startTime,
          startTime: startIso,
          endTime: endIso,
          branch,
          ...(room.trim() ? { room: room.trim() } : { room: '' }),
          updatedAt: new Date().toISOString()
        });
      } else {
        const weeksToCreate = repeatWeekly ? Math.max(1, repeatWeeks) : 1;
        const baseDate = new Date(date);

        for (let i = 0; i < weeksToCreate; i++) {
          const classDate = addWeeks(baseDate, i);
          const dateString = format(classDate, 'yyyy-MM-dd');
          const sIso = `${dateString}T${startTime}:00`;
          const eIso = `${dateString}T${endTime}:00`;

          await addClass({
            ...(masterClassId ? { masterClassId } : {}),
            name: name.trim(),
            description: description.trim(),
            ...(imageUrl ? { imageUrl } : {}),
            classType,
            category,
            allowed_tiers: tiersToSave,
            allowedTiers: tiersToSave,
            instructorId,
            instructorName,
            capacity: Number(capacity) || 15,
            price: effectivePrice,
            cutoffMinutes: Number.isFinite(Number(cutoffMinutes)) ? Number(cutoffMinutes) : defaultCutoffMinutes,
            date: dateString,
            time: startTime,
            startTime: sIso,
            endTime: eIso,
            status: 'active',
            branch,
            ...(room.trim() ? { room: room.trim() } : {}),
            attendees: [],
            waitlist: [],
            checkedIn: [],
            noShows: []
          });
        }
      }

      setIsDialogOpen(false);
    } catch (err: any) {
      console.error("Failed to save class:", err);
      setFormError(err?.message || "Failed to save class. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleOpenCancelDialog = (cls: ClassSchedule) => {
    setTargetClass(cls);
    setCancelReason('Coach unavailable due to emergency');
    setIsCancelDialogOpen(true);
  };

  const handleOpenDeleteDialog = (cls: ClassSchedule) => {
    setTargetClass(cls);
    setIsDeleteDialogOpen(true);
  };

  const handleConfirmCancelClass = async () => {
    if (!targetClass) return;
    setIsProcessingCancel(true);
    try {
      const res = await cancelClass(targetClass.id, cancelReason);
      toast.success(`Class "${targetClass.name}" has been cancelled.`, {
        description: `Enrolled members (${(targetClass.attendees || []).length}) have been refunded their session token and notified.`
      });
      setIsCancelDialogOpen(false);
      setTargetClass(null);
    } catch (err: any) {
      console.error("Error cancelling class:", err);
      toast.error(err.message || "Failed to cancel class.");
    } finally {
      setIsProcessingCancel(false);
    }
  };

  const deleteCheck = useMemo(() => canDeleteClassSession(targetClass), [targetClass]);

  const handleConfirmDeleteClass = async () => {
    if (!targetClass) return;
    const check = canDeleteClassSession(targetClass);
    if (!check.allowed) {
      toast.error(check.reason || 'Cannot delete class session while bookings exist.');
      return;
    }
    try {
      await deleteClass(targetClass.id);
      toast.success(`Class "${targetClass.name}" was permanently removed.`);
      setIsDeleteDialogOpen(false);
      setTargetClass(null);
    } catch (err: any) {
      console.error("Error deleting class:", err);
      toast.error("Failed to delete class.");
    }
  };

  // =========================================================================
  // ROSTER ACTIONS (Check-In, No-Show, Cancel/Refund, Add Member)
  // =========================================================================
  const handleToggleCheckIn = async (attendeeId: string) => {
    if (!rosterClass) return;
    setActionLoadingId(attendeeId);
    try {
      const client = clients.find(c => c.id === attendeeId || c.memberId === attendeeId);
      const matchedIds = [attendeeId, client?.id, client?.memberId, client?.portalUserId].filter(Boolean) as string[];
      const isCurrentlyCheckedIn = (rosterClass.checkedIn || []).some(id => matchedIds.includes(String(id)));
      const classRef = doc(db, 'classSchedules', rosterClass.id);

      if (isCurrentlyCheckedIn) {
        const filteredCheckedIn = (rosterClass.checkedIn || []).filter(id => !matchedIds.includes(String(id)));
        await updateDoc(classRef, {
          checkedIn: filteredCheckedIn
        });

        // Update classBookings under all matching keys
        for (const id of matchedIds) {
          const bookingDocRef = doc(db, 'classBookings', `${rosterClass.id}_${id}`);
          await updateDoc(bookingDocRef, {
            status: 'booked',
            checkedInAt: null,
            updatedAt: new Date().toISOString()
          }).catch(() => {});
        }
        toast.info(`Check-in undone for ${client?.name || attendeeId}`);
      } else {
        // 1. Immediately update Firestore class document (remove from noShows, add to checkedIn)
        const filteredNoShows = (rosterClass.noShows || []).filter(id => !matchedIds.includes(String(id)));
        const nextCheckedIn = Array.from(new Set([...(rosterClass.checkedIn || []), attendeeId]));
        await updateDoc(classRef, {
          checkedIn: nextCheckedIn,
          noShows: filteredNoShows
        });

        // Compute backdated checkin timestamp if class is in the past
        const todayStr = format(new Date(), 'yyyy-MM-dd');
        const classDateStr = rosterClass.date || (rosterClass.startTime ? rosterClass.startTime.substring(0, 10) : todayStr);
        let effectiveCheckInTime = new Date().toISOString();
        if (classDateStr < todayStr) {
          const rawTime = ((rosterClass.time || '10:00').split('-')[0] || '10:00').trim();
          const cleanTime = rawTime.length === 5 ? rawTime : '10:00';
          effectiveCheckInTime = `${classDateStr}T${cleanTime}:00.000Z`;
        }

        // Update classBookings documents
        for (const id of matchedIds) {
          const bookingDocRef = doc(db, 'classBookings', `${rosterClass.id}_${id}`);
          await updateDoc(bookingDocRef, {
            status: 'attended',
            checkedInAt: effectiveCheckInTime,
            updatedAt: new Date().toISOString()
          }).catch(() => {});
        }

        // 2. If client had no-show strikes logged, forgive the strike
        if (client && typeof client.noShowStrikes === 'number' && client.noShowStrikes > 0) {
          const clientRef = doc(db, 'clients', client.id);
          const newStrikes = Math.max(0, client.noShowStrikes - 1);
          await updateDoc(clientRef, {
            noShowStrikes: newStrikes,
            strikes: newStrikes,
            ...(newStrikes < 3 ? { bookingBlockedUntil: null } : {}),
            updatedAt: new Date().toISOString()
          }).catch(() => {});
        }

        // 3. Invoke atomic server check-in endpoint for audit history logging
        try {
          const token = await auth.currentUser?.getIdToken();
          await fetch('/api/v1/attendance/check-in', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { 'Authorization': `Bearer ${token}` } : {})
            },
            body: JSON.stringify({
              memberId: client?.id || attendeeId,
              clientId: client?.id || attendeeId,
              sessionId: rosterClass.id,
              sessionTitle: rosterClass.name,
              branchId: rosterClass.branch_id || (rosterClass as any).branchId || '',
              branchName: rosterClass.branch,
              sessionDate: classDateStr,
              sessionTime: rosterClass.time,
              status: 'ATTENDED',
              checkedInBy: currentUser?.name || currentUser?.email || 'Staff',
              deductCredit: false // Already enrolled/admitted on class roster
            })
          });
        } catch {
          // ignore network failure since local Firestore update succeeded
        }

        toast.success(`Checked in ${client?.name || attendeeId} successfully!`);
      }
    } catch (err) {
      console.error("Error toggling check-in:", err);
      toast.error("Failed to update check-in status.");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleToggleNoShow = async (attendeeId: string) => {
    if (!rosterClass) return;
    setActionLoadingId(attendeeId);
    try {
      const client = clients.find(c => c.id === attendeeId || c.memberId === attendeeId);
      const matchedIds = [attendeeId, client?.id, client?.memberId, client?.portalUserId].filter(Boolean) as string[];
      const isCurrentlyNoShow = (rosterClass.noShows || []).some(id => matchedIds.includes(String(id)));
      const classRef = doc(db, 'classSchedules', rosterClass.id);

      if (isCurrentlyNoShow) {
        const filteredNoShows = (rosterClass.noShows || []).filter(id => !matchedIds.includes(String(id)));
        await updateDoc(classRef, {
          noShows: filteredNoShows
        });
        for (const id of matchedIds) {
          const bookingDocRef = doc(db, 'classBookings', `${rosterClass.id}_${id}`);
          await updateDoc(bookingDocRef, {
            status: 'booked',
            updatedAt: new Date().toISOString()
          }).catch(() => {});
        }
        toast.info(`No-show removed for ${client?.name || attendeeId}`);
      } else {
        const filteredCheckedIn = (rosterClass.checkedIn || []).filter(id => !matchedIds.includes(String(id)));
        const isPaidClass = Number(rosterClass.price || 0) > 0 || rosterClass.classType === 'Paid'; if (isPaidClass && client?.id && typeof client.sessionsRemaining === 'number' && client.sessionsRemaining > 0) { updateDoc(doc(db, 'clients', client.id), { sessionsRemaining: Math.max(0, client.sessionsRemaining - 1), updatedAt: new Date().toISOString() }).catch(() => {}); } addAuditLog('UPDATE', 'CLASS', rosterClass.id, `Marked ${client?.name || attendeeId} as No-Show in ${rosterClass.name}${isPaidClass ? ' (Paid credit deducted)' : ''}`, currentUser?.name).catch(() => {}); const nextNoShows = Array.from(new Set([...(rosterClass.noShows || []), attendeeId]));
        await updateDoc(classRef, {
          noShows: nextNoShows,
          checkedIn: filteredCheckedIn
        });
        for (const id of matchedIds) {
          const bookingDocRef = doc(db, 'classBookings', `${rosterClass.id}_${id}`);
          await updateDoc(bookingDocRef, {
            status: 'no-show',
            noShowAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          }).catch(() => {});
        }
        toast.warning(isPaidClass ? `Marked ${client?.name || attendeeId} as No-Show (Paid credit deducted)` : `Marked ${client?.name || attendeeId} as No-Show`);
      }
    } catch (err) {
      console.error("Error toggling no-show:", err);
      toast.error("Failed to update no-show status.");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleToggleInstructorNoShow = async (cls: ClassSchedule) => {
    const nextVal = !cls.instructorNoShow;
    try {
      const nowIso = new Date().toISOString();
      await updateDoc(doc(db, 'classSchedules', cls.id), {
        instructorNoShow: nextVal,
        instructorNoShowMarkedAt: nextVal ? nowIso : null,
        instructorNoShowMarkedBy: nextVal ? (currentUser?.name || currentUser?.id || 'Studio Manager') : null,
        updatedAt: nowIso
      });
      await addAuditLog(
        'UPDATE',
        'CLASS',
        cls.id,
        `${nextVal ? 'Marked Instructor No-Show' : 'Cleared Instructor No-Show'} for class "${cls.name}" (Instructor: ${cls.instructorName || 'Unknown'})`,
        currentUser?.name
      ).catch(() => {});
      toast[nextVal ? 'warning' : 'success'](
        nextVal
          ? `Instructor No-Show recorded for ${cls.name} (${cls.instructorName || 'Coach'})`
          : `Cleared Instructor No-Show flag for ${cls.name}`
      );
    } catch (err) {
      console.error('Error toggling instructor no-show:', err);
      toast.error('Failed to update Instructor No-Show status.');
    }
  };

  const isRosterClassPast = useMemo(() => {
    if (!rosterClass) return false;
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    const classDateStr = rosterClass.date || (rosterClass.startTime ? rosterClass.startTime.substring(0, 10) : todayStr);
    return classDateStr < todayStr;
  }, [rosterClass]);

  const unconfirmedAttendees = useMemo(() => {
    if (!rosterClass?.attendees) return [];
    return rosterClass.attendees.filter(attendeeId => {
      const client = clients.find(c => c.id === attendeeId || c.memberId === attendeeId);
      const matchedIds = [attendeeId, client?.id, client?.memberId, (client as any)?.portalUserId].filter(Boolean) as string[];
      const isCheckedIn = (rosterClass.checkedIn || []).some(id => matchedIds.includes(String(id)));
      const isNoShow = (rosterClass.noShows || []).some(id => matchedIds.includes(String(id)));
      return !isCheckedIn && !isNoShow;
    });
  }, [rosterClass, clients]);

  const handleBulkMarkAllAttendedPaperSync = async () => {
    if (!rosterClass || unconfirmedAttendees.length === 0) return;
    setIsBulkSyncing(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch(`/api/v1/sessions/${rosterClass.id}/attendance/batch-reconcile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          sessionId: rosterClass.id,
          items: unconfirmedAttendees.map(id => ({
            memberId: id,
            paperPresent: true,
            reason: 'Paper sync: Bulk confirmed all booked attendees'
          }))
        })
      });

      if (!res.ok) {
        throw new Error("Failed to process paper sync batch reconciliation.");
      }

      // Local update for immediate UI reflection
      const nextCheckedIn = Array.from(new Set([...(rosterClass.checkedIn || []), ...unconfirmedAttendees]));
      const nextNoShows = (rosterClass.noShows || []).filter(id => !unconfirmedAttendees.includes(String(id)));
      await updateDoc(doc(db, 'classSchedules', rosterClass.id), {
        checkedIn: nextCheckedIn,
        noShows: nextNoShows,
        updatedAt: new Date().toISOString()
      });

      toast.success(`Paper Sync Complete! Marked ${unconfirmedAttendees.length} members as attended & verified.`);
    } catch (err: any) {
      console.error("Bulk sync error:", err);
      toast.error(err.message || "Failed to complete paper sync.");
    } finally {
      setIsBulkSyncing(false);
    }
  };

  const notifyWaitlistPromotion = (promotedMemberId: string) => {
    if (!rosterClass) return;
    const { displayName, displayPhone } = resolveAttendee(promotedMemberId, clients);
    const waUrl = buildWhatsAppWaitlistPromotionUrl({
      clientName: displayName,
      clientPhone: displayPhone,
      clubName: branding?.companyName || 'Mitrixo Gym',
      className: rosterClass.name || 'Class Session',
      classDate: safeFormatDate(rosterClass.date, 'EEE, dd MMM yyyy'),
      classTime: `${safeFormatTime(rosterClass.startTime)}${rosterClass.endTime ? ` - ${safeFormatTime(rosterClass.endTime)}` : ''}`,
      branch: rosterClass.branch,
    });

    if (waUrl) {
      setLastPromotedWhatsApp({ memberName: displayName, url: waUrl });
      toast.success(`${displayName} auto-promoted from waitlist to Attending!`, {
        description: 'Click to notify them on WhatsApp immediately.',
        action: {
          label: 'WhatsApp Alert',
          onClick: () => openWhatsAppUrl(waUrl),
        },
        duration: 10000,
      });
    } else {
      toast.success(`${displayName} promoted from waiting list to attending roster.`);
    }
  };

  const handleRemoveAttendeeFromClass = async (attendeeId: string) => {
    if (!rosterClass) return;
    const client = clients.find(c => c.id === attendeeId || c.memberId === attendeeId);
    const clientName = client?.name || attendeeId;

    const promotionPlan = promoteNextWaitlistedMember(
      rosterClass.attendees || [],
      rosterClass.waitlist || [],
      Number(rosterClass.capacity) || 20,
      attendeeId
    );

    const nextWaitlistPreview = promotionPlan.promotedMemberId
      ? resolveAttendee(promotionPlan.promotedMemberId, clients).displayName
      : null;

    if (
      !window.confirm(
        `Are you sure you want to remove ${clientName} from this class? Their session credit will be refunded.${
          nextWaitlistPreview ? `\n\nNext on waitlist (${nextWaitlistPreview}) will be automatically promoted to Attending.` : ''
        }`
      )
    ) {
      return;
    }

    setActionLoadingId(attendeeId);
    try {
      // Call backend /api/classes/book with action 'leave'
      const token = await auth.currentUser?.getIdToken();
      const tenantId = getTenantId();
      let resOk = false;
      try {
        const res = await fetch('/api/classes/book', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-tenant-id': tenantId,
            ...(token ? { 'Authorization': `Bearer ${token}` } : {})
          },
          body: JSON.stringify({
            classId: rosterClass.id,
            action: 'leave',
            clientId: attendeeId,
            tenantId,
          })
        });
        if (res.ok) resOk = true;
      } catch (e) {
        console.warn("Backend call failed, using direct Firestore fallback", e);
      }

      const classRef = doc(db, 'classSchedules', rosterClass.id);
      if (!resOk) {
        await updateDoc(classRef, {
          attendees: promotionPlan.updatedAttendees,
          waitlist: promotionPlan.updatedWaitlist,
          checkedIn: arrayRemove(attendeeId),
          noShows: arrayRemove(attendeeId)
        });

        // Update booking doc for removed member
        const bookingDocRef = doc(db, 'classBookings', `${rosterClass.id}_${attendeeId}`);
        await updateDoc(bookingDocRef, {
          status: 'cancelled',
          cancelledAt: new Date().toISOString()
        }).catch(() => {});

        // Refund +1 session credit to the member's active package in Firestore
        const targetClient = clients.find(c => c.id === attendeeId);
        if (targetClient && Array.isArray(targetClient.packages) && targetClient.packages.length > 0) {
          const bestPkg = pickBestStrikeActivePackage(targetClient.packages);
          if (bestPkg && typeof bestPkg.sessionsRemaining === 'number') {
            const nextSessions = bestPkg.sessionsRemaining + 1;
            const nextPkgs = targetClient.packages.map(p =>
              p.id === bestPkg.id ? { ...p, sessionsRemaining: nextSessions } : p
            );
            await updateDoc(doc(db, 'clients', attendeeId), {
              packages: nextPkgs,
              sessionsRemaining: nextSessions,
            }).catch(() => {});
          }
        }
      } else if (promotionPlan.promotedMemberId) {
        // Ensure waitlist #1 is promoted even if within cutoff window when admin removes an attendee
        await updateDoc(classRef, {
          waitlist: arrayRemove(promotionPlan.promotedMemberId),
          attendees: arrayUnion(promotionPlan.promotedMemberId)
        }).catch(() => {});
      }

      if (promotionPlan.promotedMemberId) {
        const promotedBookingRef = doc(db, 'classBookings', `${rosterClass.id}_${promotionPlan.promotedMemberId}`);
        await updateDoc(promotedBookingRef, {
          status: 'booked',
          promotedAt: new Date().toISOString()
        }).catch(() => {});
        notifyWaitlistPromotion(promotionPlan.promotedMemberId);
      } else {
        toast.success(`Removed ${clientName} from class roster.`);
      }
    } catch (err) {
      console.error("Error removing attendee:", err);
      alert("Failed to remove attendee.");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handlePromoteWaitlist = async (waitlistId: string) => {
    if (!rosterClass) return;
    setActionLoadingId(waitlistId);
    try {
      const classRef = doc(db, 'classSchedules', rosterClass.id);
      await updateDoc(classRef, {
        waitlist: arrayRemove(waitlistId),
        attendees: arrayUnion(waitlistId)
      });

      const bookingDocRef = doc(db, 'classBookings', `${rosterClass.id}_${waitlistId}`);
      await updateDoc(bookingDocRef, {
        status: 'booked',
        promotedAt: new Date().toISOString()
      }).catch(() => {});
      notifyWaitlistPromotion(waitlistId);
    } catch (err) {
      console.error("Error promoting waitlist member:", err);
      toast.error("Failed to promote member.");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleRemoveWaitlistMember = async (waitlistId: string) => {
    if (!rosterClass) return;
    const { displayName, client } = resolveAttendee(waitlistId, clients);
    if (!window.confirm(`Remove ${displayName} from the waiting list for this class?`)) {
      return;
    }

    setActionLoadingId(waitlistId);
    try {
      const classRef = doc(db, 'classSchedules', rosterClass.id);
      await updateDoc(classRef, {
        waitlist: arrayRemove(waitlistId)
      });

      const nowIso = new Date().toISOString();
      const bookingDocRef = doc(db, 'classBookings', `${rosterClass.id}_${waitlistId}`);
      await updateDoc(bookingDocRef, {
        status: 'cancelled',
        cancelledAt: nowIso
      }).catch((bookingErr) => {
        console.warn('[ClassManager] Waitlist booking record not updated (may not exist for legacy entries):', bookingErr);
      });

      setCancelledBookings(prev => [
        {
          id: `${rosterClass.id}_${waitlistId}`,
          classId: rosterClass.id,
          clientId: waitlistId,
          memberId: client?.memberId || waitlistId,
          memberName: displayName,
          memberPhone: client?.phone || '',
          status: 'cancelled',
          cancelledAt: nowIso
        },
        ...prev.filter(b => b.id !== `${rosterClass.id}_${waitlistId}`)
      ]);
      toast.success(`Removed ${displayName} from the waiting list.`);
    } catch (err) {
      console.error("Error removing waitlisted member:", err);
      toast.error("Failed to remove waitlisted member.");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleManualAddMember = async (clientIdOverride?: string) => {
    const memberIdToAdd = clientIdOverride || selectedMemberToAdd;
    if (!rosterClass || !memberIdToAdd) return;
    setActionLoadingId(clientIdOverride ? `reenroll-${memberIdToAdd}` : 'manual-add');

    try {
      const token = await auth.currentUser?.getIdToken();
      let resOk = false;
      let errorMsg = '';
      const selectedClient = clients.find(c => c.id === memberIdToAdd || c.memberId === memberIdToAdd);

      const isPaidClass = rosterClass.classType === 'Paid' || (rosterClass.classType !== 'Free' && Number(rosterClass.price) > 0);
      const trialsLeft = Number(selectedClient?.freeClassTrialsRemaining) || 0;
      if (
        isPaidClass && selectedClient && trialsLeft > 0 &&
        window.confirm(`${selectedClient.name} has ${trialsLeft} free class trial(s) from their package.\n\nUse 1 free trial for this paid class?`)
      ) {
        await updateDoc(doc(db, 'classSchedules', rosterClass.id), { attendees: arrayUnion(selectedClient.id) });
        await setDoc(doc(db, 'classBookings', `${rosterClass.id}_${selectedClient.id}`), {
          classId: rosterClass.id,
          className: rosterClass.name,
          clientId: selectedClient.id,
          memberId: selectedClient.memberId || selectedClient.id,
          memberName: selectedClient.name,
          status: 'booked',
          isFreeTrial: true,
          bookedAt: new Date().toISOString(),
          bookedBy: currentUser?.id || 'staff',
        }, { merge: true });
        await updateDoc(doc(db, 'clients', selectedClient.id), { freeClassTrialsRemaining: increment(-1) });
        await addAuditLog('UPDATE', 'CLIENT', selectedClient.id, `Used 1 free class trial for paid class "${rosterClass.name}"`, currentUser?.name);
        toast.success(`${selectedClient.name} booked using a free class trial (${trialsLeft - 1} left).`);
        setSelectedMemberToAdd('');
        return;
      }

      try {
        const res = await fetch('/api/classes/book', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {})
          },
          body: JSON.stringify({
            classId: rosterClass.id,
            action: 'join',
            clientId: memberIdToAdd,
            isAdminRequest: true,
            role: currentUser?.role || 'STAFF'
          })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          resOk = true;
        } else {
          errorMsg = data.error || 'Failed to book member';
        }
      } catch (e) {
        console.warn("Backend call failed, using direct Firestore fallback", e);
      }

      if (!resOk && errorMsg) {
        const shouldOverride = window.confirm(
          `Staff Override Alert:\n${errorMsg}\n\nDo you want to admit this member anyway under Staff / Drop-in Override?\n(This ensures the member can train immediately without waiting).`
        );
        if (shouldOverride) {
          const classRef = doc(db, 'classSchedules', rosterClass.id);
          await updateDoc(classRef, {
            attendees: arrayUnion(memberIdToAdd)
          });
          const bookingDocRef = doc(db, 'classBookings', `${rosterClass.id}_${memberIdToAdd}`);
          await setDoc(bookingDocRef, {
            classId: rosterClass.id,
            className: rosterClass.name,
            classDate: rosterClass.date || (rosterClass.startTime ? rosterClass.startTime.substring(0, 10) : ''),
            classTime: rosterClass.time || (rosterClass.startTime ? rosterClass.startTime.substring(11, 16) : ''),
            classStartTime: rosterClass.startTime || '',
            clientId: memberIdToAdd,
            memberName: selectedClient?.name || 'Member',
            memberPhone: selectedClient?.phone || '',
            status: 'booked',
            staffOverride: true,
            admittedBy: 'Staff Override',
            bookedAt: new Date().toISOString()
          }, { merge: true });
        } else {
          return;
        }
      } else if (!resOk) {
        // Fallback: direct union
        const classRef = doc(db, 'classSchedules', rosterClass.id);
        await updateDoc(classRef, {
          attendees: arrayUnion(memberIdToAdd)
        });
      }

      setIsAddMemberOpen(false);
      setSelectedMemberToAdd('');
      setMemberSearchTerm('');
      setCancelledBookings(prev => prev.filter(b => (b.clientId || b.memberId) !== memberIdToAdd));
      toast.success(`${selectedClient?.name || 'Member'} enrolled successfully.`);
    } catch (err: any) {
      console.error("Error adding member to class:", err);
      toast.error(err?.message || "Failed to add member.");
    } finally {
      setActionLoadingId(null);
    }
  };

  // =========================================================================
  // SORTING & FILTERING
  // =========================================================================
  const sortedClasses = useMemo(() => {
    return [...classes].sort((a, b) => {
      const timeA = new Date(a.startTime || (a.date ? `${a.date}T00:00:00` : 0)).getTime();
      const timeB = new Date(b.startTime || (b.date ? `${b.date}T00:00:00` : 0)).getTime();
      if (selectedDateFilter === 'past') {
        return timeB - timeA; // Recent past classes first (e.g. yesterday, last Thursday at the top)
      }
      return timeA - timeB;
    });
  }, [classes, selectedDateFilter]);

  const filteredClasses = useMemo(() => {
    return sortedClasses.filter(cls => {
      if (isSgfOwner && !isSgfClassSchedule(cls)) return false;
      // 0. Specific Exact Date filter
      if (selectedSpecificDate) {
        const dStr = cls.date || (cls.startTime ? cls.startTime.substring(0, 10) : '');
        if (dStr !== selectedSpecificDate) return false;
      }

      // 1. Search filter
      const matchesSearch = 
        cls.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (cls.instructorName && cls.instructorName.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (cls.branch && cls.branch.toLowerCase().includes(searchTerm.toLowerCase()));
      if (!matchesSearch) return false;

      // 2. Category filter
      if (selectedCategory !== 'all' && cls.category !== selectedCategory) {
        return false;
      }

      // 3. Branch filter
      if (selectedBranch !== 'all' && cls.branch && cls.branch !== selectedBranch) {
        return false;
      }

      // 4. Date filter (applied only if no specific date is selected)
      if (!selectedSpecificDate && selectedDateFilter !== 'all') {
        const dateStr = cls.date || (cls.startTime ? cls.startTime.substring(0, 10) : '');
        if (dateStr) {
          try {
            const parsed = parseISO(dateStr);
            if (selectedDateFilter === 'today' && !isToday(parsed)) return false;
            if (selectedDateFilter === 'tomorrow' && !isTomorrow(parsed)) return false;
            if (selectedDateFilter === 'week' && !isThisWeek(parsed, { weekStartsOn: 0 })) return false;
            if (selectedDateFilter === 'upcoming') {
              const todayStr = format(new Date(), 'yyyy-MM-dd');
              if (dateStr < todayStr) return false;
            }
            if (selectedDateFilter === 'past') {
              const todayStr = format(new Date(), 'yyyy-MM-dd');
              if (dateStr >= todayStr) return false;
            }
          } catch {
            // Keep if date parsing fails
          }
        }
      }

      return true;
    });
  }, [sortedClasses, searchTerm, selectedCategory, selectedBranch, selectedDateFilter, selectedSpecificDate]);

  // Today's classes count
  const todayClassesCount = useMemo(() => {
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    return classes.filter(c => {
      const d = c.date || (c.startTime ? c.startTime.substring(0, 10) : '');
      return d === todayStr;
    }).length;
  }, [classes]);

  return (
    <div className="space-y-6">
      {isSgfOwner && (
        <Card className="border-2 border-amber-500/30 bg-gradient-to-br from-amber-500/10 via-card to-card shadow-sm">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge className="bg-amber-500 text-black font-black uppercase text-[10px]">
                SGF Academy (MMA) • Owner Portal
              </Badge>
              <Badge variant="outline" className="border-emerald-500/40 text-emerald-500 font-bold text-xs">
                {sgfPayments.length} SGF / MMA Subscriptions Paid
              </Badge>
            </div>
            <CardTitle className="text-lg font-black mt-1">
              SGF / MMA Academy Revenue, Targets &amp; Trainers
            </CardTitle>
            <CardDescription className="text-xs">
              View all members who paid for SGF / MMA, track your academy revenue target, add SGF coaches, and manage SGF class schedules &amp; booked rosters.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-3.5 rounded-xl border bg-card">
                <p className="text-[10px] font-bold uppercase text-muted-foreground">SGF / MMA Revenue</p>
                <p className="text-2xl font-black text-emerald-500 mt-1">
                  {branding?.currencySymbol || 'EGP'} {sgfTotalRevenue.toLocaleString()}
                </p>
              </div>
              <div className="p-3.5 rounded-xl border bg-card">
                <p className="text-[10px] font-bold uppercase text-muted-foreground">Paid SGF Members</p>
                <p className="text-2xl font-black text-foreground mt-1">{sgfPayments.length}</p>
              </div>
              <div className="p-3.5 rounded-xl border bg-card">
                <p className="text-[10px] font-bold uppercase text-muted-foreground">Academy Monthly Target</p>
                <div className="flex items-center gap-2 mt-1">
                  <Input
                    type="number"
                    value={sgfTarget}
                    onChange={(e) => {
                      setSgfTarget(e.target.value);
                      localStorage.setItem('sgf_monthly_target', e.target.value);
                    }}
                    className="h-8 text-xs font-bold"
                  />
                </div>
              </div>
            </div>

            <form onSubmit={handleAddSgfTrainer} className="flex flex-wrap items-end gap-2 pt-2 border-t">
              <div className="flex-1 min-w-[180px]">
                <Label className="text-[10px] font-bold uppercase">Add SGF / MMA Coach Name</Label>
                <Input
                  value={newSgfCoachName}
                  onChange={(e) => setNewSgfCoachName(e.target.value)}
                  placeholder="Coach Name"
                  className="h-8 text-xs"
                />
              </div>
              <div className="flex-1 min-w-[180px]">
                <Label className="text-[10px] font-bold uppercase">Coach Email</Label>
                <Input
                  type="email"
                  value={newSgfCoachEmail}
                  onChange={(e) => setNewSgfCoachEmail(e.target.value)}
                  placeholder="coach@sgf.com"
                  className="h-8 text-xs"
                />
              </div>
              <Button type="submit" size="sm" disabled={addingSgfCoach} className="h-8 text-xs font-bold">
                <UserPlus className="h-3.5 w-3.5 mr-1" /> Add SGF Trainer
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
      {/* Top Header */}
      {isInzanClassTenant ? (
        <InzanPageHeader
          eyebrow="CLASS MANAGER"
          title="Class Schedule Manager"
          subtitle="Manage studio classes, weekly slots, coaches, and live attendee rosters."
          actions={
            <>
              <Button onClick={openCreateDialog} className="h-12 px-6 rounded-2xl text-sm font-extrabold gap-2">
                <Plus className="h-4 w-4" /> New Class
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setReconcileClassDate(undefined);
                  setReconcileSessionId(undefined);
                  setIsReconciliationOpen(true);
                }}
                className="h-12 px-4 rounded-2xl text-sm font-bold gap-2"
                title="Open Historical Paper Sheet Attendance Reconciliation Engine"
              >
                <FileSpreadsheet className="h-4 w-4" /> Reconciliation
              </Button>
              {mgmtCaps.canAddTrainers && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setQuickAddRoleModal('trainer')}
                  className="h-12 px-4 rounded-2xl text-sm font-bold gap-1.5"
                >
                  <UserPlus className="h-4 w-4" /> Trainer
                </Button>
              )}
              {mgmtCaps.canAddInstructors && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setQuickAddRoleModal('instructor')}
                  className="h-12 px-4 rounded-2xl text-sm font-bold gap-1.5"
                >
                  <UserPlus className="h-4 w-4" /> Instructor
                </Button>
              )}
            </>
          }
        />
      ) : (
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h2 className="text-2xl font-black tracking-tight text-foreground uppercase flex items-center gap-2">
            <Calendar className="h-6 w-6 text-primary" /> Class Schedule Manager
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Manage studio classes, weekly recurring slots, coach assignments, eligible membership tiers, and live attendee rosters.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setReconcileClassDate(undefined);
              setReconcileSessionId(undefined);
              setIsReconciliationOpen(true);
            }}
            className="gap-1.5 text-xs font-bold h-9 border-primary/30 text-primary hover:bg-primary/5"
            title="Open Historical Paper Sheet Attendance Reconciliation Engine"
          >
            <FileSpreadsheet className="h-4 w-4" /> Paper Reconciliation
          </Button>
          {isInzanClassTenant && mgmtCaps.canAddTrainers && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setQuickAddRoleModal('trainer')}
              className="gap-1.5 text-xs font-bold h-9"
            >
              <UserPlus className="h-3.5 w-3.5" /> + Add Trainer
            </Button>
          )}
          {isInzanClassTenant && mgmtCaps.canAddInstructors && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setQuickAddRoleModal('instructor')}
              className="gap-1.5 text-xs font-bold h-9"
            >
              <UserPlus className="h-3.5 w-3.5" /> + Add Instructor
            </Button>
          )}
          <Button onClick={openCreateDialog} className="gap-1.5 shadow-sm text-xs font-bold h-9">
            <Plus className="h-4 w-4" /> Schedule New Class
          </Button>
        </div>
      </div>
      )}

      <Tabs defaultValue="classes" className="space-y-4">
        <TabsList className="flex flex-wrap gap-1 w-full sm:w-fit h-auto">
          <TabsTrigger value="classes" className="gap-1.5 text-xs font-bold whitespace-nowrap">
            <Calendar className="h-4 w-4 shrink-0" /> Class Schedule ({classes.length})
          </TabsTrigger>
          <TabsTrigger value="master-library" className="gap-1.5 text-xs font-bold whitespace-nowrap">
            <BookOpen className="h-4 w-4 shrink-0" /> Master Class Library ({masterClasses.length})
          </TabsTrigger>
          <TabsTrigger value="analytics" className="gap-1.5 text-xs font-bold whitespace-nowrap">
            <Flame className="h-4 w-4 shrink-0" /> Analytics &amp; Payroll
          </TabsTrigger>
        </TabsList>

        <TabsContent value="classes" className="space-y-4">
          {/* Quick Metrics Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Today's Classes</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-foreground">{todayClassesCount}</span>
                  <Badge variant="outline" className="text-[10px] text-primary border-primary/30">Today</Badge>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Total Classes Seeded</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-foreground">{classes.length}</span>
                  <Badge variant="secondary" className="text-[10px]">Active</Badge>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Active Attendees</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-emerald-500">
                    {classes.reduce((acc, c) => acc + (c.attendees?.length || 0), 0)}
                  </span>
                  <Users className="h-4 w-4 text-emerald-500" />
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card/50 border shadow-xs">
              <CardContent className="p-3.5">
                <p className="text-[11px] font-bold text-muted-foreground uppercase">Waitlisted Members</p>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-xl font-black text-amber-500">
                    {classes.reduce((acc, c) => acc + (c.waitlist?.length || 0), 0)}
                  </span>
                  <Badge variant="outline" className="text-[10px] text-amber-500 border-amber-500/30">Waitlist</Badge>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Filter Bar */}
          <Card className="border bg-card/40 shadow-xs">
            <CardContent className="p-3.5 flex flex-wrap gap-3 items-center justify-between">
              {/* Search */}
              <div className="relative w-full sm:w-72">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search class, instructor, branch..."
                  className="pl-9 h-9 text-xs bg-background"
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                />
              </div>

              {/* Multi-Filters */}
              <div className="flex flex-wrap items-center gap-2">
                {/* Date Filter */}
                <Select value={selectedDateFilter} onValueChange={(val: any) => { setSelectedDateFilter(val); if (val !== 'all') setSelectedSpecificDate(''); }}>
                  <SelectTrigger className="h-9 text-xs w-[130px] bg-background">
                    <SelectValue placeholder="All Dates" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Dates</SelectItem>
                    <SelectItem value="today">Today ({todayClassesCount})</SelectItem>
                    <SelectItem value="tomorrow">Tomorrow</SelectItem>
                    <SelectItem value="week">This Week</SelectItem>
                    <SelectItem value="upcoming">Upcoming</SelectItem>
                    <SelectItem value="past">Past Classes</SelectItem>
                  </SelectContent>
                </Select>

                {/* Specific Calendar Date Picker */}
                <div className="flex items-center gap-1">
                  <Input
                    type="date"
                    value={selectedSpecificDate}
                    onChange={e => {
                      setSelectedSpecificDate(e.target.value);
                      if (e.target.value) setSelectedDateFilter('all');
                    }}
                    className="h-9 text-xs w-[135px] bg-background"
                    title="Jump to specific class date"
                  />
                  {selectedSpecificDate && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setSelectedSpecificDate('')}
                      className="h-9 w-7 p-0 text-muted-foreground hover:text-foreground"
                      title="Clear specific date"
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>

                {/* Category Filter */}
                <Select value={selectedCategory} onValueChange={(val) => { if (val) setSelectedCategory(val); }}>
                  <SelectTrigger className="h-9 text-xs w-[140px] bg-background">
                    <SelectValue placeholder="All Categories" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Categories</SelectItem>
                    {dynamicCategories.map(cat => (
                      <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {/* Branch Filter */}
                {branches && branches.length > 0 && (
                  <Select value={selectedBranch} onValueChange={(val) => { if (val) setSelectedBranch(val); }}>
                    <SelectTrigger className="h-9 text-xs w-[140px] bg-background">
                      <SelectValue placeholder="All Branches" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Branches</SelectItem>
                      {branches.map(b => (
                        <SelectItem key={b} value={b}>{b}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Table of Classes */}
          <Card className="border bg-card/40">
            <CardContent className="p-0">
              {/* Mobile Card List (< md) */}
              <div className="md:hidden divide-y divide-border/60">
                {loading ? (
                  <div className="p-10 text-center text-muted-foreground text-xs">
                    <div className="flex items-center justify-center gap-2">
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-primary" />
                      Loading studio classes...
                    </div>
                  </div>
                ) : filteredClasses.length === 0 ? (
                  <div className="p-10 text-center text-muted-foreground text-xs italic">
                    No classes match the selected filter criteria.
                  </div>
                ) : (
                  filteredClasses.map(cls => {
                    const attendeesCount = cls.attendees?.length || 0;
                    const waitlistCount = cls.waitlist?.length || 0;
                    const checkedInCount = cls.checkedIn?.length || 0;
                    const isFull = attendeesCount >= cls.capacity;
                    return (
                      <div
                        key={cls.id}
                        className={`p-3.5 space-y-2.5 ${cls.status === 'cancelled' ? 'bg-rose-500/[0.03] opacity-85' : ''}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className={`font-extrabold text-sm uppercase ${cls.status === 'cancelled' ? 'line-through text-muted-foreground' : 'text-foreground'}`}>
                                {cls.name}
                              </p>
                              {cls.status === 'cancelled' && (
                                <Badge variant="destructive" className="bg-rose-500/10 text-rose-500 border border-rose-500/30 text-[9px] px-1.5 py-0 h-4 font-bold">
                                  CANCELLED
                                </Badge>
                              )}
                            </div>
                            <p className="text-xs font-semibold text-muted-foreground mt-0.5">
                              {cls.instructorName || 'Coach'}
                              {cls.branch ? ` · ${cls.branch}` : ''}
                            </p>
                            {cls.instructorNoShow && (
                              <Badge className="mt-1 bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-[9px] px-1.5 py-0 h-4 font-bold">
                                INST. NO-SHOW
                              </Badge>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            {cls.price === 0 ? (
                              <Badge variant="secondary" className="bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 text-[10px]">
                                Free
                              </Badge>
                            ) : (
                              <span className="text-xs font-bold tabular-nums">{cls.price} EGP</span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="font-semibold text-foreground">
                            {safeFormatDate(cls.startTime, 'EEE, MMM d')} · {safeFormatTime(cls.startTime, 'HH:mm', '10:00')}–{safeFormatTime(cls.endTime, 'HH:mm', '11:00')}
                          </span>
                          <button
                            type="button"
                            onClick={() => openRosterDialog(cls)}
                            className="inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Badge
                              variant={isFull ? 'destructive' : 'secondary'}
                              className={`text-[11px] font-bold px-2 py-0.5 ${attendeesCount > 0 && !isFull ? 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/20' : ''}`}
                            >
                              <Users className="h-3 w-3 mr-1 inline" />
                              {attendeesCount}/{cls.capacity}
                            </Badge>
                            {checkedInCount > 0 && <span className="text-[10px] text-emerald-600 font-semibold">{checkedInCount} in</span>}
                            {waitlistCount > 0 && <span className="text-[10px] text-amber-600 font-semibold">+{waitlistCount} WL</span>}
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <Button
                            variant="outline"
                            size="sm"
                            className="min-h-[36px] h-9 px-2.5 text-xs font-bold gap-1 border-primary/30 text-primary hover:bg-primary/10"
                            onClick={() => openRosterDialog(cls)}
                          >
                            <Users className="h-3.5 w-3.5" />
                            <span>Roster</span>
                          </Button>
                          <Button
                            variant={cls.instructorNoShow ? 'default' : 'outline'}
                            size="sm"
                            className={`min-h-[36px] h-9 px-2 text-[11px] font-bold gap-1 ${cls.instructorNoShow ? 'bg-rose-600 hover:bg-rose-700 text-white' : 'border-rose-500/30 text-rose-600 hover:bg-rose-500/10'}`}
                            onClick={() => handleToggleInstructorNoShow(cls)}
                          >
                            <UserX className="h-3.5 w-3.5" />
                            <span>{cls.instructorNoShow ? 'Inst. NS' : 'No-Show'}</span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-9 w-9 p-0"
                            onClick={() => openEditDialog(cls)}
                            disabled={cls.status === 'cancelled'}
                            aria-label="Edit Class"
                          >
                            <Edit className="h-4 w-4" />
                          </Button>
                          {cls.status !== 'cancelled' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-9 px-2 text-xs font-semibold gap-1 text-amber-500 hover:bg-amber-500/10"
                              onClick={() => handleOpenCancelDialog(cls)}
                            >
                              <XCircle className="h-4 w-4" />
                              <span>Cancel</span>
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-9 w-9 p-0 text-red-500 hover:bg-red-500/10 ml-auto"
                            onClick={() => handleOpenDeleteDialog(cls)}
                            aria-label="Delete Class"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="hidden md:block relative w-full overflow-x-auto">
                <table className="w-full caption-bottom text-sm">
                  <thead className="[&_tr]:border-b bg-muted/30">
                    <tr className="border-b">
                      <th className="h-10 px-4 text-left align-middle font-bold text-xs uppercase text-muted-foreground">Class & Category</th>
                      <th className="h-10 px-4 text-left align-middle font-bold text-xs uppercase text-muted-foreground">Instructor</th>
                      <th className="h-10 px-4 text-left align-middle font-bold text-xs uppercase text-muted-foreground">Date & Time</th>
                      <th className="h-10 px-4 text-left align-middle font-bold text-xs uppercase text-muted-foreground">Branch</th>
                      <th className="h-10 px-4 text-center align-middle font-bold text-xs uppercase text-muted-foreground">Roster / Capacity</th>
                      <th className="h-10 px-4 text-center align-middle font-bold text-xs uppercase text-muted-foreground">Pricing</th>
                      <th className="h-10 px-4 text-right align-middle font-bold text-xs uppercase text-muted-foreground">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="[&_tr:last-child]:border-0 divide-y">
                    {loading ? (
                      <tr>
                        <td colSpan={7} className="p-12 text-center text-muted-foreground text-xs">
                          <div className="flex items-center justify-center gap-2">
                            <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-primary" />
                            Loading studio classes...
                          </div>
                        </td>
                      </tr>
                    ) : filteredClasses.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-12 text-center text-muted-foreground text-xs italic">
                          No classes match the selected filter criteria.
                        </td>
                      </tr>
                    ) : (
                      filteredClasses.map(cls => {
                        const attendeesCount = cls.attendees?.length || 0;
                        const waitlistCount = cls.waitlist?.length || 0;
                        const checkedInCount = cls.checkedIn?.length || 0;
                        const isFull = attendeesCount >= cls.capacity;

                        return (
                          <tr key={cls.id} className={`transition-colors hover:bg-muted/40 ${cls.status === 'cancelled' ? 'bg-rose-500/[0.03] opacity-85' : ''}`}>
                            {/* Class name & Tiers */}
                            <td className="p-4 align-middle">
                              <div className="flex items-center gap-2">
                                <p className={`font-extrabold text-xs uppercase ${cls.status === 'cancelled' ? 'line-through text-muted-foreground' : 'text-foreground'}`}>{cls.name}</p>
                                {cls.status === 'cancelled' && (
                                  <Badge variant="destructive" className="bg-rose-500/10 text-rose-500 border border-rose-500/30 text-[9px] px-1.5 py-0 h-4 font-bold">
                                    CANCELLED
                                  </Badge>
                                )}
                              </div>
                              {cls.status === 'cancelled' && cls.cancelReason && (
                                <p className="text-[10px] text-rose-500/80 italic mt-0.5">
                                  Reason: {cls.cancelReason}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-1 mt-1">
                                {cls.category && (
                                  <Badge variant="outline" className="text-[9px] px-1.5 py-0 h-4 font-bold border-primary/30 text-primary">
                                    {cls.category}
                                  </Badge>
                                )}
                                {(cls.allowed_tiers && cls.allowed_tiers.length > 0 ? cls.allowed_tiers : getSessionAllowedTiers(cls)).map(t => (
                                  <Badge key={t} variant="secondary" className="text-[9px] px-1.5 py-0 h-4 font-medium bg-muted text-muted-foreground">
                                    {CANONICAL_TIER_LABELS[toCanonicalTier(t)] || t}
                                  </Badge>
                                ))}
                              </div>
                            </td>

                            {/* Instructor */}
                            <td className="p-4 align-middle text-xs font-semibold text-foreground">
                              {cls.instructorName || 'Coach'}
                              {cls.instructorNoShow && (
                                <Badge className="ml-1.5 bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-[9px] px-1.5 py-0 h-4 font-bold">
                                  INST. NO-SHOW
                                </Badge>
                              )}
                            </td>

                            {/* Date & Time */}
                            <td className="p-4 align-middle text-xs text-muted-foreground">
                              <div className="flex flex-col">
                                <span className="font-bold text-foreground">
                                  {safeFormatDate(cls.startTime, 'EEE, MMM d, yyyy')}
                                </span>
                                <span className="text-[11px] flex items-center gap-1 mt-0.5">
                                  <Clock className="h-3 w-3" />
                                  {safeFormatTime(cls.startTime, 'HH:mm', '10:00')} - {safeFormatTime(cls.endTime, 'HH:mm', '11:00')}
                                </span>
                              </div>
                            </td>

                            {/* Branch */}
                            <td className="p-4 align-middle text-xs font-medium text-muted-foreground">
                              <div className="flex items-center gap-1">
                                <MapPin className="h-3 w-3 text-muted-foreground shrink-0" />
                                <span>{cls.branch || 'Main Studio'}</span>
                              </div>
                            </td>

                            {/* Roster / Capacity */}
                            <td className="p-4 align-middle text-center">
                              <button
                                type="button"
                                onClick={() => openRosterDialog(cls)}
                                className="group inline-flex flex-col items-center cursor-pointer p-1 rounded-lg hover:bg-muted/60 transition-all"
                                title="Click to view attendee roster"
                              >
                                <Badge 
                                  variant={isFull ? 'destructive' : 'secondary'} 
                                  className={`text-[11px] font-bold px-2 py-0.5 group-hover:ring-2 group-hover:ring-primary/40 transition-all ${
                                    attendeesCount > 0 && !isFull ? 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/20' : ''
                                  }`}
                                >
                                  <Users className="h-3 w-3 mr-1 inline" />
                                  {attendeesCount} / {cls.capacity}
                                </Badge>

                                {checkedInCount > 0 && (
                                  <span className="text-[10px] text-emerald-600 font-semibold mt-0.5">
                                    {checkedInCount} checked-in
                                  </span>
                                )}

                                {waitlistCount > 0 && (
                                  <span className="text-[10px] text-amber-600 font-semibold mt-0.5">
                                    +{waitlistCount} waitlisted
                                  </span>
                                )}
                              </button>
                            </td>

                            {/* Pricing */}
                            <td className="p-4 align-middle text-center text-xs font-semibold">
                              {cls.price === 0 ? (
                                <Badge variant="secondary" className="bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 text-[10px]">
                                  Free
                                </Badge>
                              ) : (
                                <span>{cls.price} EGP</span>
                              )}
                            </td>

                            {/* Actions */}
                            <td className="p-4 align-middle text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <Button 
                                  variant="outline" 
                                  size="sm" 
                                  className="h-8 px-2.5 text-xs font-bold gap-1 border-primary/30 text-primary hover:bg-primary/10"
                                  onClick={() => openRosterDialog(cls)}
                                  title="View Attendee Roster"
                                >
                                  <Users className="h-3.5 w-3.5" />
                                  <span>Roster</span>
                                  {attendeesCount > 0 && (
                                    <span className="ml-1 px-1.5 py-0 text-[10px] bg-primary text-primary-foreground rounded-full">
                                      {attendeesCount}
                                    </span>
                                  )}
                                </Button>
                                <Button
                                  variant={cls.instructorNoShow ? 'default' : 'outline'}
                                  size="sm"
                                  className={`h-8 px-2 text-[11px] font-bold gap-1 ${cls.instructorNoShow ? 'bg-rose-600 hover:bg-rose-700 text-white' : 'border-rose-500/30 text-rose-600 hover:bg-rose-500/10'}`}
                                  onClick={() => handleToggleInstructorNoShow(cls)}
                                  title="Track Instructor No-Show"
                                >
                                  <UserX className="h-3.5 w-3.5" />
                                  <span className="hidden lg:inline">{cls.instructorNoShow ? 'Inst. NS' : 'No-Show'}</span>
                                </Button>
                                <Button 
                                  variant="ghost" 
                                  size="sm" 
                                  className="h-8 w-8 p-0"
                                  onClick={() => openEditDialog(cls)}
                                  title="Edit Class Schedule"
                                  disabled={cls.status === 'cancelled'}
                                >
                                  <Edit className="h-4 w-4" />
                                </Button>
                                {cls.status !== 'cancelled' ? (
                                  <Button 
                                    variant="ghost" 
                                    size="sm" 
                                    className="h-8 px-2 text-xs font-semibold gap-1 text-amber-500 hover:text-amber-700 hover:bg-amber-500/10"
                                    onClick={() => handleOpenCancelDialog(cls)}
                                    title="Cancel Class, Refund Member Tokens & Notify Attendees"
                                  >
                                    <XCircle className="h-4 w-4 text-amber-500" />
                                    <span className="hidden sm:inline">Cancel</span>
                                  </Button>
                                ) : (
                                  <Badge variant="outline" className="border-rose-500/30 bg-rose-500/10 text-rose-500 text-[10px] font-bold py-1">
                                    Cancelled
                                  </Badge>
                                )}
                                <Button 
                                  variant="ghost" 
                                  size="sm" 
                                  className="h-8 w-8 p-0 text-red-500 hover:text-red-700 hover:bg-red-500/10"
                                  onClick={() => handleOpenDeleteDialog(cls)}
                                  title="Delete Class Permanently"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="analytics">
          <ClassAnalytics />
        </TabsContent>

        <TabsContent value="master-library">
          <MasterClassLibraryManager />
        </TabsContent>
      </Tabs>

      {/* ─── ATTENDEE ROSTER DIALOG ─── */}
      <Dialog open={isRosterOpen} onOpenChange={setIsRosterOpen}>
        <DialogContent className="w-[95vw] sm:max-w-2xl md:max-w-3xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-8">
          <DialogHeader className="border-b pb-3">
            <div className="flex items-start justify-between">
              <div>
                <DialogTitle className="text-lg font-black uppercase tracking-tight flex items-center gap-2">
                  <Users className="h-5 w-5 text-primary" /> Class Attendee Roster
                </DialogTitle>
                {rosterClass && (
                  <DialogDescription className="text-xs mt-1">
                    <strong>{rosterClass.name}</strong> • {safeFormatDate(rosterClass.startTime, 'EEE, MMM d, yyyy')} ({safeFormatTime(rosterClass.startTime, 'HH:mm', '10:00')} - {safeFormatTime(rosterClass.endTime, 'HH:mm', '11:00')}) • {rosterClass.branch || 'Main Studio'}
                  </DialogDescription>
                )}
              </div>
            </div>
          </DialogHeader>

          {rosterClass && (
            <div className="space-y-4 py-2">
              {/* Capacity Stats & Add Member Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-muted/40 rounded-xl border border-border/50 text-xs">
                <div className="flex items-center gap-4 font-semibold">
                  <div>
                    <span className="text-muted-foreground uppercase text-[10px] block">Enrolled</span>
                    <span className="text-sm font-black text-foreground">
                      {rosterClass.attendees?.length || 0} / {rosterClass.capacity}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground uppercase text-[10px] block">Checked In</span>
                    <span className="text-sm font-black text-emerald-500">
                      {rosterClass.checkedIn?.length || 0}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground uppercase text-[10px] block">Waiting List</span>
                    <span className="text-sm font-black text-amber-500">
                      {rosterClass.waitlist?.length || 0}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground uppercase text-[10px] block">Canceled</span>
                    <span className="text-sm font-black text-destructive">
                      {cancelledBookings.length}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setReconcileClassDate(rosterClass.date);
                      setReconcileSessionId(rosterClass.id);
                      setIsReconciliationOpen(true);
                    }}
                    className="h-8 text-xs font-bold gap-1 border-primary/30 text-primary hover:bg-primary/10"
                    title="Reconcile this session with physical paper roster"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" /> Paper Reconciliation
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setIsAddMemberOpen(!isAddMemberOpen)}
                    className="h-8 text-xs font-bold gap-1 border-primary/30 text-primary hover:bg-primary/10"
                  >
                    <UserPlus className="h-3.5 w-3.5" /> Add Member
                  </Button>
                </div>
              </div>

              {/* Inline Add Member Picker */}
              {isAddMemberOpen && (
                <div className="p-3 bg-primary/5 rounded-xl border border-primary/20 space-y-2 animate-in fade-in-50 duration-200">
                  <Label className="text-xs font-bold uppercase text-primary">Manually Add Member to Class</Label>
                  <div className="space-y-2">
                    <div className="relative">
                      <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                      <Input
                        value={memberSearchTerm}
                        onChange={(e) => setMemberSearchTerm(e.target.value)}
                        placeholder="Type name, phone, or member ID..."
                        className="h-9 pl-8 text-xs bg-background"
                      />
                    </div>
                    <div className="max-h-52 overflow-y-auto rounded-xl border bg-background divide-y">
                      {manualMemberOptions.length === 0 ? (
                        <div className="p-3 text-xs text-muted-foreground text-center">
                          {memberSearchTerm.trim() ? 'No matching members found.' : 'Type to search the member database.'}
                        </div>
                      ) : (
                        manualMemberOptions.map(c => {
                          const isSelected = selectedMemberToAdd === c.id;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => setSelectedMemberToAdd(c.id)}
                              className={`w-full p-2.5 text-left flex items-center justify-between gap-3 hover:bg-muted/50 transition-colors ${
                                isSelected ? 'bg-primary/10' : ''
                              }`}
                            >
                              <span className="min-w-0">
                                <span className="block text-xs font-bold text-foreground truncate">
                                  {c.name} {c.memberId ? `(#${c.memberId})` : ''}
                                </span>
                                <span className="block text-[11px] text-muted-foreground truncate">{c.phone || 'No phone'}</span>
                              </span>
                              {isSelected && <Check className="h-4 w-4 text-primary shrink-0" />}
                            </button>
                          );
                        })
                      )}
                    </div>
                    <p className="text-[10px] text-muted-foreground">
                      Showing up to 50 results. Narrow the search for large member lists.
                    </p>
                    <div className="flex justify-end">
                    {/* Legacy unfiltered Select removed.
                    <Select value={selectedMemberToAdd} onValueChange={(val) => { if (val) setSelectedMemberToAdd(val); }}>
                      <SelectTrigger className="h-9 text-xs bg-background flex-1">
                        <SelectValue placeholder="Select member from database..." />
                      </SelectTrigger>
                      <SelectContent>
                        {clients.map(c => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.name} {c.memberId ? `(#${c.memberId})` : ''} — {c.phone}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    */}
                    <Button
                      size="sm"
                      disabled={!selectedMemberToAdd || actionLoadingId === 'manual-add'}
                      onClick={() => handleManualAddMember()}
                      className="h-9 text-xs font-bold"
                    >
                      {actionLoadingId === 'manual-add' ? 'Adding...' : 'Enroll'}
                    </Button>
                  </div>
                  </div>
                </div>
              )}

              {lastPromotedWhatsApp && (
                <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-emerald-700 dark:text-emerald-300 font-semibold">
                    🎉 <strong>{lastPromotedWhatsApp.memberName}</strong> was promoted from the waitlist to Attending!
                  </div>
                  <div className="flex items-center gap-1.5">
                    <a
                      href={lastPromotedWhatsApp.url}
                      target="whatsapp_crm"
                      onClick={(e) => {
                        e.preventDefault();
                        openWhatsAppUrl(lastPromotedWhatsApp.url);
                        setLastPromotedWhatsApp(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-bold transition-colors"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      Send WhatsApp Alert
                    </a>
                    <button
                      type="button"
                      onClick={() => setLastPromotedWhatsApp(null)}
                      className="p-1 text-muted-foreground hover:text-foreground"
                      title="Dismiss"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Search Inside Roster */}
              {(rosterClass.attendees?.length || 0) > 4 && (
                <div className="relative w-full">
                  <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    placeholder="Search enrolled members..."
                    className="pl-8 h-8 text-xs bg-background"
                    value={rosterSearch}
                    onChange={e => setRosterSearch(e.target.value)}
                  />
                </div>
              )}

              {/* Attendees List */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <p className="text-xs font-bold uppercase text-muted-foreground tracking-wider">
                      Enrolled Attendees ({rosterClass.attendees?.length || 0})
                    </p>
                    {isRosterClassPast && unconfirmedAttendees.length > 0 && (
                      <Badge className="bg-amber-500/10 text-amber-600 border border-amber-500/30 text-[10px] font-bold">
                        {unconfirmedAttendees.length} Pending Verification
                      </Badge>
                    )}
                  </div>
                  {isRosterClassPast && unconfirmedAttendees.length > 0 && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isBulkSyncing}
                      onClick={handleBulkMarkAllAttendedPaperSync}
                      className="h-7 text-xs font-bold border-emerald-500/30 text-emerald-600 hover:bg-emerald-600 hover:text-white"
                      title="Sync all unconfirmed bookings with physical paper attendance sheet"
                    >
                      <Sparkles className="h-3.5 w-3.5 mr-1" />
                      {isBulkSyncing ? "Syncing..." : "Mark All Booked as Attended (Paper Sync)"}
                    </Button>
                  )}
                </div>

                {!rosterClass.attendees || rosterClass.attendees.length === 0 ? (
                  <div className="p-8 text-center border border-dashed rounded-xl text-xs text-muted-foreground italic">
                    No members enrolled in this class yet.
                  </div>
                ) : (
                  <div className="divide-y border rounded-xl overflow-hidden bg-card">
                    {rosterClass.attendees
                      .filter(attendeeId => {
                        if (!rosterSearch.trim()) return true;
                        const { displayName, displayPhone, displayId } = resolveAttendee(attendeeId, clients);
                        const q = rosterSearch.toLowerCase();
                        return displayName.toLowerCase().includes(q) ||
                               displayPhone.includes(q) ||
                               displayId.toLowerCase().includes(q);
                      })
                      .map(attendeeId => {
                        const { client, displayName, displayPhone, displayId, rawId, isOrphaned } = resolveAttendee(attendeeId, clients);
                        const matchedIds = [attendeeId, client?.id, client?.memberId, client?.portalUserId].filter(Boolean) as string[];
                        const isCheckedIn = (rosterClass.checkedIn || []).some(id => matchedIds.includes(String(id)));
                        const isNoShow = !isCheckedIn && (rosterClass.noShows || []).some(id => matchedIds.includes(String(id)));
                        const isBusy = actionLoadingId === attendeeId;

                        return (
                          <div key={attendeeId} className="p-3 flex items-center justify-between gap-2 hover:bg-muted/30 transition-colors">
                            {/* Member Details */}
                            <div className="flex items-center gap-3">
                              <div className="h-8 w-8 rounded-full bg-primary/10 text-primary font-black text-xs flex items-center justify-center shrink-0">
                                {displayName.substring(0, 1).toUpperCase()}
                              </div>
                              <div>
                                {client ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setIsRosterOpen(false);
                                      setActiveTab('clients');
                                      setActiveClientId(client.id);
                                    }}
                                    className="font-bold text-xs text-foreground flex items-center gap-1.5 hover:text-primary transition-colors text-left group"
                                    title="View member profile in CRM"
                                  >
                                    <span className="underline decoration-dotted group-hover:decoration-solid">{displayName}</span>
                                    {displayId && (
                                      <span className="text-[10px] font-mono text-muted-foreground font-medium">
                                        {displayId}
                                      </span>
                                    )}
                                  </button>
                                ) : (
                                  <div 
                                    className="flex items-center gap-1.5 cursor-not-allowed"
                                    title={`Profile no longer found (ID: ${rawId})`}
                                  >
                                    <span className="font-bold text-xs text-muted-foreground line-through opacity-70">
                                      {displayName}
                                    </span>
                                    <Badge variant="outline" className="border-amber-500/40 text-amber-500 bg-amber-500/10 text-[9px] px-1 py-0 h-4">
                                      Orphaned
                                    </Badge>
                                    <span className="text-[10px] font-mono text-muted-foreground/60">
                                      ({rawId.length > 8 ? rawId.substring(0, 8) + '...' : rawId})
                                    </span>
                                  </div>
                                )}
                                {displayPhone && (
                                  <a href={`tel:${displayPhone}`} className="text-[11px] text-muted-foreground hover:text-primary transition-colors flex items-center gap-1">
                                    <Phone className="h-3 w-3" /> {displayPhone}
                                  </a>
                                )}
                              </div>
                            </div>

                            {/* Status and Action Buttons */}
                            <div className="flex items-center gap-2">
                              {isCheckedIn ? (
                                <Badge className="bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 text-[10px] font-bold">
                                  <CheckCircle2 className="h-3 w-3 mr-1 inline" /> {isRosterClassPast ? 'Attended (Verified)' : 'Checked In'}
                                </Badge>
                              ) : isNoShow ? (
                                <Badge className="bg-rose-500/10 text-rose-600 border border-rose-500/20 text-[10px] font-bold">
                                  <UserX className="h-3 w-3 mr-1 inline" /> No-Show
                                </Badge>
                              ) : isRosterClassPast ? (
                                <Badge className="bg-amber-500/10 text-amber-600 border border-amber-500/30 text-[10px] font-bold animate-pulse">
                                  <Clock className="h-3 w-3 mr-1 inline" /> Pending Verification
                                </Badge>
                              ) : (
                                <Badge variant="secondary" className="text-[10px] font-bold">
                                  Booked
                                </Badge>
                              )}

                              <Button
                                size="sm"
                                variant={isCheckedIn ? 'secondary' : 'outline'}
                                disabled={isBusy || isBulkSyncing}
                                onClick={() => handleToggleCheckIn(attendeeId)}
                                className="h-7 px-2 text-[11px] font-bold border-emerald-500/30 text-emerald-600 hover:bg-emerald-600 hover:text-white"
                                title={isCheckedIn ? "Undo Check-In" : isRosterClassPast ? "Retroactive Check-in (Paper Sync)" : "Check in member"}
                              >
                                {isCheckedIn ? "Undo" : "Check-in"}
                              </Button>

                              <Button
                                size="sm"
                                variant={isNoShow ? 'secondary' : 'outline'}
                                disabled={isBusy || isBulkSyncing}
                                onClick={() => handleToggleNoShow(attendeeId)}
                                className="h-7 px-2 text-[11px] font-bold border-amber-500/30 text-amber-600 hover:bg-amber-600 hover:text-white"
                                title={isNoShow ? "Undo No-Show" : "Mark as No-Show"}
                              >
                                No-Show
                              </Button>

                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={isBusy}
                                onClick={() => handleRemoveAttendeeFromClass(attendeeId)}
                                className="h-7 w-7 p-0 text-rose-500 hover:bg-rose-500/10 hover:text-rose-600"
                                title="Remove from class & refund session"
                              >
                                <X className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>

              {/* Waitlist Section (if any) */}
              {rosterClass.waitlist && rosterClass.waitlist.length > 0 && (
                <div className="space-y-2 pt-2 border-t">
                  <p className="text-xs font-bold uppercase text-amber-600 tracking-wider">
                    Waitlist ({rosterClass.waitlist.length})
                  </p>
                  <div className="divide-y border rounded-xl overflow-hidden bg-card">
                    {rosterClass.waitlist.map((waitlistId, idx) => {
                      const { client, displayName, displayPhone, rawId, isOrphaned } = resolveAttendee(waitlistId, clients);
                      const isBusy = actionLoadingId === waitlistId;

                      return (
                        <div key={waitlistId} className="p-3 flex items-center justify-between gap-2 hover:bg-muted/30">
                          <div className="flex items-center gap-3">
                            <span className="text-xs font-mono font-bold text-amber-600">#{idx + 1}</span>
                            <div>
                              {client ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIsRosterOpen(false);
                                    setActiveTab('clients');
                                    setActiveClientId(client.id);
                                  }}
                                  className="font-bold text-xs text-foreground hover:text-primary underline decoration-dotted text-left"
                                  title="View member profile in CRM"
                                >
                                  {displayName}
                                </button>
                              ) : (
                                <p className="font-bold text-xs text-muted-foreground" title={`Profile no longer found (ID: ${rawId})`}>
                                  {displayName} <span className="text-[10px] font-mono text-amber-600">(Orphaned)</span>
                                </p>
                              )}
                              {displayPhone && <p className="text-[11px] text-muted-foreground">{displayPhone}</p>}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <Button
                              size="sm"
                              disabled={isBusy}
                              onClick={() => handlePromoteWaitlist(waitlistId)}
                              className="h-7 text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white"
                            >
                              Promote to Class
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={isBusy}
                              onClick={() => handleRemoveWaitlistMember(waitlistId)}
                              className="h-7 text-xs font-bold text-destructive hover:bg-destructive/10"
                              title="Remove from waiting list"
                            >
                              Remove
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {cancelledBookings.length > 0 && (
                <div className="space-y-2 pt-2 border-t">
                  <p className="text-xs font-bold uppercase text-rose-600 tracking-wider">
                    Cancelled ({cancelledBookings.length})
                  </p>
                  <div className="divide-y border rounded-xl overflow-hidden bg-card">
                    {cancelledBookings.map((booking) => {
                      const clientId = booking.clientId || booking.memberId || '';
                      const { client, displayName, displayPhone } = resolveAttendee({
                        clientId,
                        memberId: booking.memberId,
                        memberName: booking.memberName,
                        clientName: booking.clientName,
                        phone: booking.memberPhone || booking.phone
                      }, clients);
                      const reEnrollId = client?.id || clientId;
                      const isBusy = actionLoadingId === `reenroll-${reEnrollId}`;

                      return (
                        <div key={booking.id} className="p-3 flex items-center justify-between gap-2 hover:bg-muted/30">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <p className="font-bold text-xs text-foreground truncate">{displayName}</p>
                              <Badge variant="outline" className="border-rose-500/40 text-rose-600 bg-rose-500/10 text-[9px] px-1.5 py-0 h-5">
                                Cancelled
                              </Badge>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-muted-foreground">
                              {displayPhone && (
                                <a href={`tel:${displayPhone}`} className="hover:text-primary transition-colors flex items-center gap-1">
                                  <Phone className="h-3 w-3" /> {displayPhone}
                                </a>
                              )}
                              <span>
                                {safeFormatDistanceToNow(booking.cancelledAt, { addSuffix: true }, 'Recently')}
                              </span>
                            </div>
                          </div>

                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!reEnrollId || isBusy}
                            onClick={() => handleManualAddMember(reEnrollId)}
                            className="h-7 text-xs font-bold border-rose-500/30 text-rose-600 hover:bg-rose-600 hover:text-white"
                          >
                            {isBusy ? 'Re-enrolling...' : 'Re-enroll'}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <DialogFooter className="pt-2 border-t">
            <Button size="sm" variant="outline" onClick={() => setIsRosterOpen(false)}>
              Close Roster
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create / Edit Class Dialog */}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="w-[95vw] sm:max-w-2xl md:max-w-3xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-8">
          <DialogHeader>
            <DialogTitle className="text-base font-black uppercase tracking-tight">
              {editingClass ? 'Edit Class Schedule' : 'Create New Class Schedule'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Configure class details, assigned coach, timing, eligible membership tiers, and capacity limit.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveClass} className="space-y-4 py-2">
            {formError && (
              <div className="p-3 text-xs bg-red-500/10 border border-red-500/20 text-red-600 rounded-lg flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <div className="p-3 rounded-xl border border-primary/30 bg-primary/5 space-y-1.5">
              <Label className="text-xs font-bold uppercase text-primary flex items-center gap-1.5">
                <BookOpen className="h-3.5 w-3.5" /> Pick from Master Class Library
              </Label>
              <Select value={masterClassId || '__none__'} onValueChange={(val) => handleSelectMasterClass(val || '')}>
                <SelectTrigger className="h-9 text-xs bg-background">
                  <SelectValue placeholder="Select a pre-configured class" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">— Custom class (no master profile) —</SelectItem>
                  {activeMasterClasses.map(mc => (
                    <SelectItem key={mc.id} value={mc.id}>
                      {mc.name} • {mc.classType === 'Paid' ? `${mc.price} LE` : 'Free'} • Cap {mc.capacity}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {activeMasterClasses.length === 0 && (
                <p className="text-[11px] text-muted-foreground">
                  No active master classes yet. Create them in the "Master Class Library" tab.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold uppercase text-muted-foreground">Class Name</Label>
              <Input
                placeholder="e.g. Adult Boxing & Conditioning, Kids Boxing, HIIT"
                value={name}
                onChange={e => setName(e.target.value)}
                required
                className="h-9 text-xs"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-bold uppercase text-muted-foreground">Description</Label>
                <Input
                  placeholder="Short description shown to members"
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-bold uppercase text-muted-foreground">Class Type</Label>
                <Select
                  value={classType}
                  onValueChange={(val) => {
                    if (val !== 'Free' && val !== 'Paid') return;
                    setClassType(val);
                    if (val === 'Free') setPrice(0);
                  }}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Free">Free</SelectItem>
                    <SelectItem value="Paid">Paid</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold uppercase text-muted-foreground">Category / Program</Label>
                <Select value={category} onValueChange={(val) => { if (val) setCategory(val); }}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Select Category" />
                  </SelectTrigger>
                  <SelectContent>
                    {dynamicCategories.map(cat => (
                      <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold uppercase text-muted-foreground">Coach / Instructor</Label>
                <Select
                  value={instructorId}
                  onValueChange={(val) => {
                    if (!val) return;
                    const c = coaches.find(item => item.id === val);
                    setInstructorId(val);
                    setInstructorName(c?.name || '');
                  }}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Select coach">
                      {instructorId ? (coaches.find(item => item.id === instructorId)?.name || 'Select coach') : 'Select coach'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {coaches.map(c => (
                      <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Allowed Tiers */}
            <div className="space-y-2 p-3 bg-muted/20 border border-border/50 rounded-xl">
              <Label className="text-xs font-bold uppercase text-muted-foreground">Eligible Membership Tiers</Label>
              <p className="text-[11px] text-muted-foreground">
                Only members holding packages matching these tiers will be able to book this class.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                {TIER_OPTIONS.map(opt => (
                  <div key={opt.id} className="flex items-center space-x-2">
                    <Checkbox
                      id={`tier-${opt.id}`}
                      checked={selectedTiers.includes(opt.id)}
                      onCheckedChange={() => handleTierToggle(opt.id)}
                    />
                    <Label htmlFor={`tier-${opt.id}`} className="text-xs cursor-pointer">
                      {opt.label}
                    </Label>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold uppercase text-muted-foreground">Date</Label>
                <Input
                  type="date"
                  value={date}
                  onChange={e => setDate(e.target.value)}
                  required
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold uppercase text-muted-foreground">Start Time</Label>
                <Input
                  type="time"
                  value={startTime}
                  onChange={e => setStartTime(e.target.value)}
                  required
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold uppercase text-muted-foreground">End Time</Label>
                <Input
                  type="time"
                  value={endTime}
                  onChange={e => setEndTime(e.target.value)}
                  required
                  className="h-9 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold uppercase text-muted-foreground">Capacity (Spots)</Label>
                <Input
                  type="number"
                  min={1}
                  max={100}
                  value={capacity}
                  onChange={e => setCapacity(Number(e.target.value))}
                  required
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold uppercase text-muted-foreground">Price (0 = Free)</Label>
                <Input
                  type="number"
                  min={0}
                  value={price}
                  onChange={e => setPrice(Number(e.target.value))}
                  required
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold uppercase text-muted-foreground">Branch / Studio</Label>
                {branches && branches.length > 0 ? (
                  <Select value={branch} onValueChange={(val) => { if (val) setBranch(val); }}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue placeholder="Select branch" />
                    </SelectTrigger>
                    <SelectContent>
                      {branches.map(b => (
                        <SelectItem key={b} value={b}>{b}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    placeholder="e.g. Maxim Compound"
                    value={branch}
                    onChange={e => setBranch(e.target.value)}
                    className="h-9 text-xs"
                  />
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold uppercase text-muted-foreground">Studio / Room (Optional)</Label>
              <Input
                placeholder="e.g. Pilates Studio A, Main Ring, Room 2"
                value={room}
                onChange={e => setRoom(e.target.value)}
                className="h-9 text-xs"
              />
            </div>

            <div className="space-y-1.5 p-3 bg-muted/20 border border-border/50 rounded-xl">
              <Label className="text-xs font-bold uppercase text-muted-foreground">Booking Cutoff Window (Minutes)</Label>
              <div className="flex items-center gap-3">
                <Input
                  type="number"
                  min={0}
                  max={1440}
                  value={cutoffMinutes}
                  onChange={e => setCutoffMinutes(Number(e.target.value))}
                  required
                  className="h-9 text-xs w-32"
                />
                <span className="text-xs text-muted-foreground">
                  (e.g., 60 mins). Clients cannot book inside this window before start time. Staff can always enroll walk-ins.
                </span>
              </div>
            </div>

            {!editingClass && (
              <div className="p-3 bg-muted/20 border border-border/50 rounded-xl space-y-2">
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="repeatWeekly"
                    checked={repeatWeekly}
                    onCheckedChange={(checked) => setRepeatWeekly(!!checked)}
                  />
                  <Label htmlFor="repeatWeekly" className="text-xs font-medium cursor-pointer">
                    Repeat weekly for consecutive weeks
                  </Label>
                </div>
                {repeatWeekly && (
                  <div className="flex items-center gap-2 pl-6 pt-1">
                    <Label className="text-xs text-muted-foreground">Duration:</Label>
                    <Input
                      type="number"
                      min={2}
                      max={12}
                      className="h-8 w-20 text-xs"
                      value={repeatWeeks}
                      onChange={e => setRepeatWeeks(Number(e.target.value))}
                    />
                    <span className="text-xs text-muted-foreground">weeks</span>
                  </div>
                )}
              </div>
            )}

            <DialogFooter className="pt-2 border-t">
              <Button type="button" variant="outline" size="sm" onClick={() => setIsDialogOpen(false)} disabled={isSaving}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isSaving} className="font-bold">
                {isSaving ? "Saving..." : editingClass ? "Save Changes" : "Create Schedule"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Chic Class Cancellation Dialog */}
      <Dialog open={isCancelDialogOpen} onOpenChange={setIsCancelDialogOpen}>
        <DialogContent className="sm:max-w-md bg-card border rounded-2xl shadow-2xl p-6">
          <DialogHeader className="space-y-2">
            <div className="h-12 w-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-500 flex items-center justify-center mb-1">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <DialogTitle className="text-lg font-black uppercase tracking-tight text-foreground">
              Cancel Class Session
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground leading-relaxed">
              Are you sure you want to cancel <strong>{targetClass?.name}</strong> on {safeFormatDate(targetClass?.startTime, 'EEE, MMM d, yyyy')}?
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-3">
            <div className="rounded-xl border border-border/60 bg-muted/30 p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="text-muted-foreground">Enrolled Members:</span>
                <span className="font-bold text-foreground">{(targetClass?.attendees || []).length} members</span>
              </div>
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="text-muted-foreground">Session Token Refund:</span>
                <span className="font-bold text-emerald-500">100% Automatic Refund</span>
              </div>
              <p className="text-[11px] text-muted-foreground pt-1 border-t border-border/40">
                ✨ Each enrolled member will have their session token immediately restored to their balance, and an audible push notification with gym apologies will be dispatched to their devices.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Cancellation Reason (sent to members)
              </Label>
              <Input
                placeholder="e.g. Coach emergency, Studio maintenance, Weather conditions"
                value={cancelReason}
                onChange={e => setCancelReason(e.target.value)}
                className="h-10 text-xs rounded-xl bg-background"
              />
              <div className="flex flex-wrap gap-1.5 pt-1">
                {[
                  'Coach unavailable due to emergency',
                  'Facility / studio maintenance',
                  'Severe weather conditions',
                  'Schedule reorganization'
                ].map(quickReason => (
                  <button
                    key={quickReason}
                    type="button"
                    onClick={() => setCancelReason(quickReason)}
                    className="text-[10px] px-2 py-0.5 rounded-md bg-muted/60 hover:bg-muted text-muted-foreground hover:text-foreground border border-border/40 transition-colors"
                  >
                    {quickReason}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button 
              variant="outline" 
              size="sm" 
              className="rounded-xl"
              onClick={() => setIsCancelDialogOpen(false)}
              disabled={isProcessingCancel}
            >
              Keep Class
            </Button>
            <Button 
              variant="destructive" 
              size="sm" 
              className="rounded-xl font-bold bg-rose-600 hover:bg-rose-700 text-white"
              onClick={handleConfirmCancelClass}
              disabled={isProcessingCancel}
            >
              {isProcessingCancel ? (
                <span className="flex items-center gap-1.5">
                  <span className="animate-spin rounded-full h-3 w-3 border-2 border-white border-t-transparent" />
                  Cancelling & Refunding...
                </span>
              ) : (
                `Confirm Cancellation (${(targetClass?.attendees || []).length} Refunds)`
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Permanent Delete Confirmation Dialog */}
      <Dialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <DialogContent className="sm:max-w-md bg-card border rounded-2xl p-6">
          <DialogHeader>
            <DialogTitle className="text-base font-black uppercase text-foreground flex items-center gap-2">
              <Trash2 className="h-5 w-5 text-red-500" /> Permanently Delete Class
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Are you sure you want to permanently remove <strong>{targetClass?.name}</strong> from the database? This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          {!deleteCheck.allowed && (
            <div className="mt-3 p-3 rounded-xl border border-destructive/40 bg-destructive/10 text-xs text-destructive space-y-2">
              <div className="flex items-start gap-2 font-bold">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  This session still has {deleteCheck.activeBookingsCount} attending and {deleteCheck.waitlistCount} waitlisted member booking(s).
                  All bookings must be cleared from the roster before it can be deleted.
                </span>
              </div>
              {targetClass && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs font-bold border-destructive/40 text-destructive hover:bg-destructive/10"
                  onClick={() => {
                    setIsDeleteDialogOpen(false);
                    openRosterDialog(targetClass);
                  }}
                >
                  <Users className="h-3.5 w-3.5 mr-1" /> Open Roster to Clear Bookings
                </Button>
              )}
            </div>
          )}
          <DialogFooter className="mt-4 gap-2">
            <Button variant="outline" size="sm" className="rounded-xl" onClick={() => setIsDeleteDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              className="rounded-xl font-bold"
              disabled={!deleteCheck.allowed}
              onClick={handleConfirmDeleteClass}
            >
              Delete Permanently
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Historical Paper Attendance Reconciliation Engine Modal */}
      {/* Quick Add Trainer / Instructor Dialog */}
      <Dialog open={quickAddRoleModal !== null} onOpenChange={(o) => !o && setQuickAddRoleModal(null)}>
        <DialogContent className="sm:max-w-md border-border bg-card">
          <DialogHeader>
            <DialogTitle>{quickAddRoleModal === 'instructor' ? '+ Add Studio Instructor' : '+ Add Personal Trainer'}</DialogTitle>
            <DialogDescription className="text-xs">
              Adds directly to INZAN Schedules and initializes Team Login (Default Password: 12345678).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Full Name *</Label>
              <Input
                value={quickStaffName}
                onChange={(e) => setQuickStaffName(e.target.value)}
                placeholder="e.g. Coach Tarek"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Mobile Phone</Label>
              <Input
                type="tel"
                value={quickStaffPhone}
                onChange={(e) => setQuickStaffPhone(e.target.value)}
                placeholder="010xxxxxxxx"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setQuickAddRoleModal(null)}>Cancel</Button>
            <Button onClick={handleQuickAddClassStaff} disabled={quickStaffSaving || !quickStaffName.trim()}>
              {quickStaffSaving ? 'Saving...' : quickAddRoleModal === 'instructor' ? 'Save Instructor' : 'Save Trainer'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AttendanceReconciliationModal
        isOpen={isReconciliationOpen}
        onClose={() => setIsReconciliationOpen(false)}
        initialDate={reconcileClassDate}
        initialSessionId={reconcileSessionId}
      />
    </div>
  );
};

export default ClassManager;

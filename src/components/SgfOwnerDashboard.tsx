import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  TrendingUp,
  Users,
  Download,
  Search,
  RefreshCw,
  ShieldCheck,
  CreditCard,
  Printer,
  Calendar,
  Plus,
  Trash2,
  UserPlus,
  UserCheck,
  UserX,
  Archive,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  Edit3,
  Clock,
  MapPin,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { addDays, format } from 'date-fns';
import { toast } from 'sonner';
import { db } from '../firebase';
import { useAppContext } from '../context';
import type { Coach, User } from '../types';
import type { ClassSchedule } from '../types/class';
import { SgfOwnerMonthlyPortalCard } from './SgfOwnerMonthlyPortalCard';
import {
  computeSgfOwnerMetrics,
  getClientSgfEnrollments,
  isSgfClassSchedule,
  isSgfOnlyInstructor,
  normalizeSgfProgramKey,
  SgfDateRange,
} from '../utils/sgfScope';
import { getEffectivePaymentCollected } from '../utils/pricing';
import { isPlaceholderInstructorName } from '../utils/duplicateEntryValidation';
import { safeFormatDate } from '../utils/dateUtils';
import { downloadFile } from '../utils/download';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

type SgfTab = 'overview' | 'instructors' | 'classes' | 'payments';

const SGF_PROGRAM_PRESETS = [
  'MMA Fundamentals',
  'Kids Class',
  'Ladies Class',
  'Boxing',
  'MMA',
  'Muay Thai',
  'MMA Advanced',
  'Private SGF',
];

export const SgfOwnerDashboard: React.FC = () => {
  const {
    currentUser,
    payments,
    allClients,
    clients,
    packages,
    branches,
    historicalPaymentsLoaded,
    loadingHistoricalPayments,
    fetchHistoricalPayments,
  } = useAppContext();

  const [activeSubTab, setActiveSubTab] = useState<SgfTab>('overview');
  const [dateRange, setDateRange] = useState<SgfDateRange>('month');
  const [searchQuery, setSearchQuery] = useState('');
  const [memberFilter, setMemberFilter] = useState<'all' | 'active' | 'expired' | 'q_id'>('all');

  // SGF-only instructors (completely isolated from regular INZAN coaches)
  const [sgfInstructors, setSgfInstructors] = useState<Array<User & Partial<Coach>>>([]);
  const [loadingInstructors, setLoadingInstructors] = useState(true);
  const [expandedInstructorId, setExpandedInstructorId] = useState<string | null>(null);
  const [newInstName, setNewInstName] = useState('');
  const [newInstEmail, setNewInstEmail] = useState('');
  const [newInstPhone, setNewInstPhone] = useState('');
  const [newInstSpecialty, setNewInstSpecialty] = useState('MMA Advanced');
  const [savingInst, setSavingInst] = useState(false);

  // SGF-only class schedules
  const [sgfClasses, setSgfClasses] = useState<ClassSchedule[]>([]);
  const [loadingClasses, setLoadingClasses] = useState(true);
  const [classDialogOpen, setClassDialogOpen] = useState(false);
  const [editingClass, setEditingClass] = useState<ClassSchedule | null>(null);
  const [clsName, setClsName] = useState('MMA Advanced');
  const [clsDescription, setClsDescription] = useState('');
  const [clsInstructorId, setClsInstructorId] = useState('');
  const [clsDate, setClsDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [clsStartTime, setClsStartTime] = useState('18:00');
  const [clsEndTime, setClsEndTime] = useState('19:30');
  const [clsCapacity, setClsCapacity] = useState(20);
  const [clsBranch, setClsBranch] = useState(branches?.[0] || 'Garden 8');
  const [clsRoom, setClsRoom] = useState('SGF Cage / Mat');
  const [clsRepeatWeekly, setClsRepeatWeekly] = useState(false);
  const [clsRepeatWeeks, setClsRepeatWeeks] = useState(4);
  const [savingClass, setSavingClass] = useState(false);

  useEffect(() => {
    if (!historicalPaymentsLoaded && !loadingHistoricalPayments && fetchHistoricalPayments) {
      void fetchHistoricalPayments();
    }
  }, [historicalPaymentsLoaded, loadingHistoricalPayments, fetchHistoricalPayments]);

  // Load SGF-only instructors from users + coaches
  const loadSgfInstructors = async () => {
    setLoadingInstructors(true);
    try {
      const [uSnap, cSnap] = await Promise.all([
        getDocs(collection(db, 'users')),
        getDocs(collection(db, 'coaches')),
      ]);
      const merged = new Map<string, User & Partial<Coach>>();
      for (const d of uSnap.docs) {
        const data = { id: d.id, ...(d.data() as any) } as User & Partial<Coach>;
        if (isSgfOnlyInstructor(data)) merged.set(d.id, data);
      }
      for (const d of cSnap.docs) {
        const data = { id: d.id, ...(d.data() as any) } as User & Partial<Coach>;
        if (isSgfOnlyInstructor(data) && !merged.has(d.id)) merged.set(d.id, data);
      }
      // Include Coach Ezzat Heidar as lead SGF instructor
      if (currentUser?.id && !merged.has(currentUser.id) && /ezzat\s+(heidar|haidar)/i.test(currentUser.name || '')) {
        merged.set(currentUser.id, {
          ...currentUser,
          academyScope: 'sgf',
          isSgfInstructor: true,
          specialty: 'SGF Head Coach',
          status: currentUser.status || 'working',
        });
      }
      const list = Array.from(merged.values()).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      setSgfInstructors(list);
      if (!clsInstructorId && list.length > 0) setClsInstructorId(list[0]!.id);
    } catch (err) {
      console.error('[SgfOwnerDashboard] Failed loading SGF instructors:', err);
    } finally {
      setLoadingInstructors(false);
    }
  };

  useEffect(() => {
    void loadSgfInstructors();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to SGF classes
  useEffect(() => {
    setLoadingClasses(true);
    const unsub = onSnapshot(
      collection(db, 'classSchedules'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) } as ClassSchedule))
          .filter((c) => isSgfClassSchedule(c))
          .sort((a, b) => `${a.date || ''} ${a.startTime || ''}`.localeCompare(`${b.date || ''} ${b.startTime || ''}`));
        setSgfClasses(list);
        setLoadingClasses(false);
      },
      (err) => {
        console.error('[SgfOwnerDashboard] Failed loading SGF classes:', err);
        setLoadingClasses(false);
      }
    );
    return () => unsub();
  }, []);

  const clientPool = allClients && allClients.length > 0 ? allClients : clients;

  const metrics = useMemo(
    () => computeSgfOwnerMetrics(payments, clientPool, packages, dateRange, new Date(), sgfInstructors),
    [payments, clientPool, packages, dateRange, sgfInstructors]
  );

  const clientById = useMemo(
    () => new Map(clientPool.map((c) => [c.id, c])),
    [clientPool]
  );

  const filteredPayments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return metrics.scopedPayments;
    return metrics.scopedPayments.filter((p) => {
      const c = clientById.get(p.clientId);
      const hay = `${c?.name || p.client_name || ''} ${c?.memberId || ''} ${p.packageType || ''} ${p.method || ''} ${(p as any).coachName || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [metrics.scopedPayments, searchQuery, clientById]);

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return metrics.scopedClients.filter((c) => {
      if (memberFilter === 'active' && c.status !== 'Active' && c.status !== 'Nearly Expired') return false;
      if (memberFilter === 'expired' && c.status !== 'Expired') return false;
      if (
        memberFilter === 'q_id' &&
        String(c.memberCodePrefix || '').toUpperCase() !== 'Q' &&
        !/^Q\d+/i.test(String(c.memberId || ''))
      ) {
        return false;
      }
      if (!q) return true;
      const hay = `${c.name || ''} ${c.memberId || ''} ${c.phone || ''} ${c.packageType || ''} ${c.assignedCoachName || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [metrics.scopedClients, memberFilter, searchQuery]);

  const exportCsvForRange = (targetRange: SgfDateRange) => {
    const rangeMetrics = computeSgfOwnerMetrics(payments, clientPool, packages, targetRange, new Date(), sgfInstructors);
    const rows = [
      ['Date', 'Member', 'Member ID', 'Program / Class', 'Instructor', 'Method', 'Amount Collected (LE)'],
      ...rangeMetrics.scopedPayments.map((p) => {
        const c = clientById.get(p.clientId);
        return [
          safeFormatDate(p.date || p.created_at, 'yyyy-MM-dd'),
          c?.name || p.client_name || '',
          c?.memberId || '',
          p.packageType || '',
          (p as any).coachName || c?.assignedCoachName || '',
          p.method || '',
          String(getEffectivePaymentCollected(p)),
        ];
      }),
    ];
    const csv = rows
      .map((r) => r.map((v) => `"${String(v || '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const label = targetRange === 'week' ? 'Weekly' : targetRange === 'month' ? 'Monthly' : targetRange === 'year' ? 'Annual' : targetRange;
    downloadFile(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `SGF_Academy_${label}_Report.csv`);
    toast.success(`Exported ${label} SGF Academy report`);
  };

  // --- Instructor CRUD (strictly SGF-only) ---
  const handleAddInstructor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newInstName.trim() || !newInstEmail.trim()) {
      toast.error('Enter instructor name and email');
      return;
    }
    setSavingInst(true);
    try {
      const ref = doc(collection(db, 'users'));
      const payload: Record<string, any> = {
        id: ref.id,
        name: newInstName.trim(),
        email: newInstEmail.trim().toLowerCase(),
        phone: newInstPhone.trim(),
        role: 'instructor',
        department: 'SGF Academy',
        jobTitle: 'SGF Instructor',
        specialty: newInstSpecialty.trim() || 'SGF / MMA Academy',
        specialties: newInstSpecialty
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        academyScope: 'sgf',
        isSgfInstructor: true,
        status: 'working',
        active: true,
        createdAt: new Date().toISOString(),
        createdBy: currentUser?.name || currentUser?.email || 'Ezzat Heidar',
      };
      await setDoc(ref, payload);
      await setDoc(doc(db, 'coaches', ref.id), { ...payload, status: 'Active' });
      setSgfInstructors((prev) => [...prev, payload as User & Partial<Coach>]);
      setNewInstName('');
      setNewInstEmail('');
      setNewInstPhone('');
      toast.success(`Added SGF Instructor: ${payload.name}`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to add SGF instructor');
    } finally {
      setSavingInst(false);
    }
  };

  const handleToggleInstructorWorking = async (inst: User & Partial<Coach>) => {
    const isWorkingNow = String(inst.status || 'working').toLowerCase() !== 'nonworking' && inst.active !== false;
    const nextStatus = isWorkingNow ? 'nonworking' : 'working';
    const nextActive = !isWorkingNow;
    try {
      await updateDoc(doc(db, 'users', inst.id), { status: nextStatus, active: nextActive });
      await updateDoc(doc(db, 'coaches', inst.id), { status: nextActive ? 'Active' : 'Inactive', active: nextActive }).catch(() => {});
      setSgfInstructors((prev) =>
        prev.map((i) => (i.id === inst.id ? { ...i, status: nextStatus, active: nextActive } : i))
      );
      toast.success(`${inst.name} marked ${nextActive ? 'WORKING' : 'NON-WORKING'}`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed updating status');
    }
  };

  const handleToggleArchiveInstructor = async (inst: User & Partial<Coach>) => {
    const isArchived = Boolean(inst.archivedAt);
    try {
      const patch = isArchived
        ? { archivedAt: null, status: 'working', active: true }
        : { archivedAt: new Date().toISOString(), status: 'nonworking', active: false };
      await updateDoc(doc(db, 'users', inst.id), patch as any);
      await updateDoc(doc(db, 'coaches', inst.id), { active: isArchived, status: isArchived ? 'Active' : 'Inactive' }).catch(() => {});
      setSgfInstructors((prev) =>
        prev.map((i) => (i.id === inst.id ? { ...i, ...patch } as any : i))
      );
      toast.success(isArchived ? `Restored ${inst.name}` : `Archived ${inst.name}`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed archiving instructor');
    }
  };

  const handleDeleteInstructor = async (inst: User & Partial<Coach>) => {
    const hasClasses = sgfClasses.some((c) => c.instructorId === inst.id);
    if (hasClasses) {
      toast.error('Cannot delete an instructor assigned to classes. Archive them instead.');
      return;
    }
    if (!window.confirm(`Permanently remove SGF instructor "${inst.name}"?`)) return;
    try {
      await deleteDoc(doc(db, 'users', inst.id));
      await deleteDoc(doc(db, 'coaches', inst.id)).catch(() => {});
      setSgfInstructors((prev) => prev.filter((i) => i.id !== inst.id));
      toast.success(`Removed ${inst.name}`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed removing instructor');
    }
  };

  // --- SGF Class CRUD ---
  const openCreateClass = () => {
    setEditingClass(null);
    setClsName('MMA Advanced');
    setClsDescription('');
    setClsInstructorId(sgfInstructors[0]?.id || currentUser?.id || '');
    setClsDate(format(new Date(), 'yyyy-MM-dd'));
    setClsStartTime('18:00');
    setClsEndTime('19:30');
    setClsCapacity(20);
    setClsBranch(branches?.[0] || 'Garden 8');
    setClsRoom('SGF Cage / Mat');
    setClsRepeatWeekly(false);
    setClsRepeatWeeks(4);
    setClassDialogOpen(true);
  };

  const openEditClass = (cls: ClassSchedule) => {
    setEditingClass(cls);
    setClsName(cls.name || 'MMA Advanced');
    setClsDescription(cls.description || '');
    setClsInstructorId(cls.instructorId || '');
    setClsDate(cls.date || format(new Date(), 'yyyy-MM-dd'));
    setClsStartTime(cls.startTime?.includes('T') ? cls.startTime.slice(11, 16) : cls.startTime || '18:00');
    setClsEndTime(cls.endTime?.includes('T') ? cls.endTime.slice(11, 16) : cls.endTime || '19:30');
    setClsCapacity(Number(cls.capacity) || 20);
    setClsBranch(cls.branch || branches?.[0] || 'Garden 8');
    setClsRoom(cls.room || 'SGF Cage / Mat');
    setClsRepeatWeekly(false);
    setClassDialogOpen(true);
  };

  const handleSaveClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clsName.trim()) {
      toast.error('Class name is required');
      return;
    }
    const inst = sgfInstructors.find((i) => i.id === clsInstructorId);
    const instructorName = inst?.name || currentUser?.name || 'SGF Instructor';
    const programKey = normalizeSgfProgramKey(clsName);
    setSavingClass(true);
    try {
      const nowIso = new Date().toISOString();
      if (editingClass) {
        const startIso = `${clsDate}T${clsStartTime}:00`;
        const endIso = `${clsDate}T${clsEndTime}:00`;
        await updateDoc(doc(db, 'classSchedules', editingClass.id), {
          name: clsName.trim(),
          description: clsDescription.trim(),
          category: 'SGF Academy',
          academyScope: 'sgf',
          sgfProgramKey: programKey,
          instructorId: clsInstructorId || currentUser?.id || '',
          instructorName,
          coachName: instructorName,
          date: clsDate,
          startTime: startIso,
          endTime: endIso,
          time: `${clsStartTime} - ${clsEndTime}`,
          capacity: Number(clsCapacity) || 20,
          branch: clsBranch,
          room: clsRoom.trim(),
          updatedAt: nowIso,
        });
        toast.success(`Updated SGF class "${clsName}"`);
      } else {
        const count = clsRepeatWeekly ? Math.max(1, Math.min(16, Number(clsRepeatWeeks) || 4)) : 1;
        const baseDate = new Date(`${clsDate}T00:00:00`);
        for (let w = 0; w < count; w += 1) {
          const dStr = format(addDays(baseDate, w * 7), 'yyyy-MM-dd');
          await addDoc(collection(db, 'classSchedules'), {
            name: clsName.trim(),
            description: clsDescription.trim(),
            category: 'SGF Academy',
            academyScope: 'sgf',
            sgfProgramKey: programKey,
            instructorId: clsInstructorId || currentUser?.id || '',
            instructorName,
            coachName: instructorName,
            date: dStr,
            startTime: `${dStr}T${clsStartTime}:00`,
            endTime: `${dStr}T${clsEndTime}:00`,
            time: `${clsStartTime} - ${clsEndTime}`,
            capacity: Number(clsCapacity) || 20,
            price: 0,
            classType: 'Paid',
            status: 'active',
            branch: clsBranch,
            room: clsRoom.trim(),
            attendees: [],
            waitlist: [],
            checkedIn: [],
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }
        toast.success(
          count > 1 ? `Scheduled ${count} weekly "${clsName}" classes` : `Scheduled SGF class "${clsName}"`
        );
      }
      setClassDialogOpen(false);
    } catch (err: any) {
      toast.error(err?.message || 'Failed saving SGF class');
    } finally {
      setSavingClass(false);
    }
  };

  const handleDeleteClass = async (cls: ClassSchedule) => {
    if (!window.confirm(`Delete SGF class "${cls.name}" on ${cls.date || ''}?`)) return;
    try {
      await deleteDoc(doc(db, 'classSchedules', cls.id));
      toast.success('SGF class deleted');
    } catch (err: any) {
      toast.error(err?.message || 'Failed deleting class');
    }
  };

  const rangeLabel: Record<SgfDateRange, string> = {
    today: 'Today',
    week: 'Weekly',
    month: 'Monthly',
    quarter: 'Quarter',
    year: 'Annual',
    all: 'All Time',
  };

  return (
    <div className="space-y-6 p-4 md:p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-2xl bg-amber-500/15 border border-amber-500/35 text-amber-400 flex items-center justify-center shrink-0">
            <Award className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-2xl font-black tracking-tight uppercase">
                SGF Academy Portal
              </h1>
              <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 text-[10px]">
                <ShieldCheck className="h-3 w-3 mr-1" /> SGF Scope Only
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Manage SGF instructors, class schedules, single-class client enrollments, payments, and weekly / monthly / annual reports.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {!historicalPaymentsLoaded && fetchHistoricalPayments && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loadingHistoricalPayments}
              onClick={() => void fetchHistoricalPayments()}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 mr-1.5 ${loadingHistoricalPayments ? 'animate-spin' : ''}`}
              />
              Sync Full History
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" onClick={() => exportCsvForRange('week')}>
            <Download className="h-3.5 w-3.5 mr-1" /> Weekly CSV
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => exportCsvForRange('month')}>
            <Download className="h-3.5 w-3.5 mr-1" /> Monthly CSV
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => exportCsvForRange('year')}>
            <Download className="h-3.5 w-3.5 mr-1" /> Annual CSV
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5 mr-1" /> Print Report
          </Button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b pb-3 print:hidden">
        {(
          [
            { id: 'overview', label: 'Overview & Reports', icon: TrendingUp },
            { id: 'instructors', label: `SGF Instructors (${sgfInstructors.length})`, icon: Users },
            { id: 'classes', label: `SGF Classes (${sgfClasses.length})`, icon: Calendar },
            { id: 'payments', label: `Payments & Athletes (${metrics.scopedClients.length})`, icon: CreditCard },
          ] as Array<{ id: SgfTab; label: string; icon: React.ElementType }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                active
                  ? 'bg-amber-500 text-black'
                  : 'bg-muted/50 text-muted-foreground hover:text-foreground hover:bg-muted'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}

        <div className="ms-auto inline-flex rounded-xl border bg-muted/50 p-1">
          {(['today', 'week', 'month', 'quarter', 'year', 'all'] as SgfDateRange[]).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setDateRange(opt)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                dateRange === opt
                  ? 'bg-foreground text-background'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {rangeLabel[opt]}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: OVERVIEW & REPORTS */}
      {activeSubTab === 'overview' && (
        <div className="space-y-6">
          <SgfOwnerMonthlyPortalCard />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="border-amber-500/30 bg-amber-500/5">
              <CardContent className="p-4 space-y-1">
                <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  <span>SGF Income ({rangeLabel[dateRange]})</span>
                  <TrendingUp className="h-4 w-4 text-amber-400" />
                </div>
                <div className="text-2xl font-black text-amber-400 tabular-nums">
                  {Math.round(metrics.totalRevenue).toLocaleString()} LE
                </div>
                <div className="text-xs text-muted-foreground">
                  Today: {Math.round(metrics.todayRevenue).toLocaleString()} LE
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4 space-y-1">
                <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  <span>SGF Transactions</span>
                  <CreditCard className="h-4 w-4 text-emerald-400" />
                </div>
                <div className="text-2xl font-black tabular-nums">{metrics.transactionCount}</div>
                <div className="text-xs text-muted-foreground">Settled Academy payments</div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4 space-y-1">
                <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Member vs Outsider (Q-ID)
                </div>
                <div className="text-base font-black text-emerald-400 tabular-nums">
                  Gym Members: {Math.round(metrics.memberRateRevenue).toLocaleString()} LE
                </div>
                <div className="text-sm font-bold text-sky-400 tabular-nums">
                  Outsiders (Q-ID): {Math.round(metrics.outsiderQRevenue).toLocaleString()} LE
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4 space-y-1">
                <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  <span>SGF Athletes</span>
                  <Users className="h-4 w-4 text-purple-400" />
                </div>
                <div className="text-2xl font-black tabular-nums">
                  {metrics.activeSgfMembers}{' '}
                  <span className="text-xs font-semibold text-emerald-400">Active</span>
                </div>
                <div className="text-xs text-muted-foreground">
                  {metrics.expiredSgfMembers} Expired · {metrics.scopedClients.length} Total
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">12-Month SGF Academy Revenue Trend</CardTitle>
                <CardDescription className="text-xs">Excludes regular INZAN Gym, PT, Physio &amp; Nutrition</CardDescription>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={metrics.monthlyTrend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} width={55} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#121212', border: '1px solid rgba(255,255,255,0.1)' }}
                    />
                    <Area type="monotone" dataKey="amount" stroke="#f59e0b" fill="#f59e0b" fillOpacity={0.18} />
                  </AreaChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Revenue by SGF Program / Class</CardTitle>
                <CardDescription className="text-xs">{rangeLabel[dateRange]} breakdown</CardDescription>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={metrics.byPackage.slice(0, 8)}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis dataKey="packageName" tick={{ fontSize: 10 }} interval={0} angle={-15} textAnchor="end" height={55} />
                    <YAxis tick={{ fontSize: 11 }} width={55} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#121212', border: '1px solid rgba(255,255,255,0.1)' }}
                    />
                    <Bar dataKey="amount" fill="#10b981" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>

          {/* Per-Instructor Revenue & Athletes Breakdown */}
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Revenue &amp; Athletes by SGF Instructor ({rangeLabel[dateRange]})</CardTitle>
              <CardDescription className="text-xs">
                Click any instructor row to inspect their athletes, paid class, and expiry dates.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Instructor</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Revenue (LE)</TableHead>
                    <TableHead className="text-right">Payments</TableHead>
                    <TableHead className="text-right">Active Athletes</TableHead>
                    <TableHead className="text-right">Roster</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {metrics.byInstructor.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-xs text-muted-foreground py-8">
                        No SGF instructor revenue recorded in this period.
                      </TableCell>
                    </TableRow>
                  ) : (
                    metrics.byInstructor.map((row) => {
                      const isExpanded = expandedInstructorId === row.instructorId;
                      return (
                        <React.Fragment key={row.instructorId}>
                          <TableRow
                            className="cursor-pointer hover:bg-muted/40"
                            onClick={() => setExpandedInstructorId(isExpanded ? null : row.instructorId)}
                          >
                            <TableCell className="font-bold text-sm">
                              {row.instructorName}
                              {row.email && <div className="text-[11px] font-normal text-muted-foreground">{row.email}</div>}
                            </TableCell>
                            <TableCell>
                              <Badge
                                className={
                                  row.isWorking
                                    ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30 font-black uppercase text-[10px]'
                                    : 'bg-rose-500/15 text-rose-500 border-rose-500/30 font-black uppercase text-[10px]'
                                }
                              >
                                {row.isWorking ? 'WORKING' : 'NON-WORKING'}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right font-mono font-bold text-amber-400">
                              {Math.round(row.revenue).toLocaleString()} LE
                            </TableCell>
                            <TableCell className="text-right font-mono">{row.paymentCount}</TableCell>
                            <TableCell className="text-right font-mono">{row.activeAthletes}</TableCell>
                            <TableCell className="text-right">
                              <Button variant="ghost" size="sm" className="h-7 text-xs">
                                {row.athletes.length}{' '}
                                {isExpanded ? <ChevronUp className="h-3.5 w-3.5 ml-1" /> : <ChevronDown className="h-3.5 w-3.5 ml-1" />}
                              </Button>
                            </TableCell>
                          </TableRow>
                          {isExpanded && (
                            <TableRow>
                              <TableCell colSpan={6} className="bg-muted/20 p-3">
                                {row.athletes.length === 0 ? (
                                  <p className="text-xs text-muted-foreground text-center py-2">No athletes assigned yet.</p>
                                ) : (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                    {row.athletes.map((ath) => (
                                      <div key={ath.clientId} className="rounded-lg border bg-card p-2.5 text-xs space-y-0.5">
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="font-bold truncate">{ath.name}</span>
                                          <Badge variant="outline" className="text-[10px] shrink-0">{ath.status}</Badge>
                                        </div>
                                        <div className="text-muted-foreground truncate">{ath.program}</div>
                                        <div className="text-[11px] font-mono text-muted-foreground">
                                          Paid: {ath.paidDate ? safeFormatDate(ath.paidDate, 'dd MMM yyyy') : '—'} · Exp:{' '}
                                          {ath.expiryDate ? safeFormatDate(ath.expiryDate, 'dd MMM yyyy') : '—'}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </TableCell>
                            </TableRow>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 2: SGF INSTRUCTORS ONLY */}
      {activeSubTab === 'instructors' && (
        <div className="space-y-6">
          <Card className="border-amber-500/30">
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-amber-400" /> Add SGF-Only Instructor
              </CardTitle>
              <CardDescription className="text-xs">
                Instructors added here are strictly assigned to SGF Academy and will NOT appear in regular INZAN Gym coach lists.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleAddInstructor} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
                <div className="space-y-1">
                  <Label className="text-xs">Full Name</Label>
                  <Input value={newInstName} onChange={(e) => setNewInstName(e.target.value)} placeholder="Coach Name" required />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Email</Label>
                  <Input type="email" value={newInstEmail} onChange={(e) => setNewInstEmail(e.target.value)} placeholder="coach@sgf.com" required />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Phone</Label>
                  <Input value={newInstPhone} onChange={(e) => setNewInstPhone(e.target.value)} placeholder="010..." />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">SGF Specialty / Class</Label>
                  <Input value={newInstSpecialty} onChange={(e) => setNewInstSpecialty(e.target.value)} placeholder="MMA Advanced, Muay Thai" />
                </div>
                <Button type="submit" disabled={savingInst} className="bg-amber-500 hover:bg-amber-600 text-black font-bold">
                  <Plus className="h-4 w-4 mr-1" /> {savingInst ? 'Adding...' : 'Add SGF Coach'}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">SGF Academy Instructors Roster</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Instructor</TableHead>
                    <TableHead>Specialty</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Revenue ({rangeLabel[dateRange]})</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loadingInstructors ? (
                    <TableRow><TableCell colSpan={5} className="text-center py-8 text-xs text-muted-foreground">Loading SGF instructors...</TableCell></TableRow>
                  ) : sgfInstructors.length === 0 ? (
                    <TableRow><TableCell colSpan={5} className="text-center py-8 text-xs text-muted-foreground">No SGF instructors yet. Add your first instructor above.</TableCell></TableRow>
                  ) : (
                    sgfInstructors.map((inst) => {
                      const isWorking = String(inst.status || 'working').toLowerCase() !== 'nonworking' && inst.active !== false && !inst.archivedAt;
                      const bRow = metrics.byInstructor.find((b) => b.instructorId === inst.id);
                      return (
                        <TableRow key={inst.id}>
                          <TableCell>
                            <div className="font-bold text-sm">{inst.name}</div>
                            <div className="text-[11px] text-muted-foreground">{inst.email}{inst.phone ? ` · ${inst.phone}` : ''}</div>
                          </TableCell>
                          <TableCell className="text-xs">{inst.specialty || 'SGF / MMA Academy'}</TableCell>
                          <TableCell>
                            <Badge
                              className={
                                inst.archivedAt
                                  ? 'bg-zinc-600/20 text-zinc-400 border-zinc-500/40 font-black uppercase text-[10px]'
                                  : isWorking
                                  ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30 font-black uppercase text-[10px]'
                                  : 'bg-rose-500/15 text-rose-500 border-rose-500/30 font-black uppercase text-[10px]'
                              }
                            >
                              {inst.archivedAt ? 'ARCHIVED' : isWorking ? 'WORKING' : 'NON-WORKING'}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right font-mono font-bold text-amber-400">
                            {Math.round(bRow?.revenue || 0).toLocaleString()} LE
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {!inst.archivedAt && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleToggleInstructorWorking(inst)}
                                  className="h-7 text-[11px]"
                                >
                                  {isWorking ? <><UserX className="h-3 w-3 mr-1" /> Set Non-Working</> : <><UserCheck className="h-3 w-3 mr-1" /> Set Working</>}
                                </Button>
                              )}
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => handleToggleArchiveInstructor(inst)}
                                className="h-7 text-[11px]"
                              >
                                {inst.archivedAt ? <><RotateCcw className="h-3 w-3 mr-1" /> Restore</> : <><Archive className="h-3 w-3 mr-1" /> Archive</>}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => handleDeleteInstructor(inst)}
                                className="h-7 text-[11px] text-rose-500 hover:bg-rose-500/10"
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 3: SGF CLASSES & SCHEDULE */}
      {activeSubTab === 'classes' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold">SGF Class Schedule &amp; Programs</h2>
              <p className="text-xs text-muted-foreground">
                Clients who pay for a specific class (e.g. MMA Advanced) can only book that exact program.
              </p>
            </div>
            <Button onClick={openCreateClass} className="bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs">
              <Plus className="h-4 w-4 mr-1" /> New SGF Class
            </Button>
          </div>

          {loadingClasses ? (
            <p className="text-xs text-muted-foreground py-8 text-center">Loading SGF classes...</p>
          ) : sgfClasses.length === 0 ? (
            <Card><CardContent className="py-10 text-center text-xs text-muted-foreground">No SGF classes scheduled yet. Click &ldquo;New SGF Class&rdquo; to add one.</CardContent></Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {sgfClasses.map((cls) => (
                <Card key={cls.id} className="border-border/80">
                  <CardContent className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 text-[10px] mb-1">
                          SGF Academy
                        </Badge>
                        <h3 className="font-bold text-sm">{cls.name}</h3>
                      </div>
                      <Badge variant="outline" className="text-[10px] font-mono">
                        {(cls.attendees || []).length}/{cls.capacity}
                      </Badge>
                    </div>
                    {cls.description && (
                      <p className="text-xs text-muted-foreground line-clamp-2">{cls.description}</p>
                    )}
                    <div className="text-[11px] text-muted-foreground space-y-1 pt-1 border-t">
                      <div className="flex items-center gap-1.5">
                        <Clock className="h-3 w-3" /> {cls.date} · {cls.time || `${cls.startTime?.slice(11, 16)} - ${cls.endTime?.slice(11, 16)}`}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Users className="h-3 w-3" /> Instructor: <strong className="text-foreground">{cls.instructorName || 'TBA'}</strong>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <MapPin className="h-3 w-3" /> {cls.branch || 'Garden 8'}{cls.room ? ` · ${cls.room}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-1.5 pt-2 border-t">
                      <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => openEditClass(cls)}>
                        <Edit3 className="h-3 w-3 mr-1" /> Edit
                      </Button>
                      <Button variant="ghost" size="sm" className="h-7 text-xs text-rose-500 hover:bg-rose-500/10" onClick={() => handleDeleteClass(cls)}>
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: SGF PAYMENTS & ATHLETES */}
      {activeSubTab === 'payments' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="h-4 w-4 text-muted-foreground absolute start-3 top-1/2 -translate-y-1/2" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search SGF athlete, program, instructor..."
                className="ps-9 h-9 text-xs"
              />
            </div>
            {(['all', 'active', 'expired', 'q_id'] as const).map((f) => (
              <Button
                key={f}
                size="sm"
                variant={memberFilter === f ? 'default' : 'outline'}
                className="h-8 text-xs"
                onClick={() => setMemberFilter(f)}
              >
                {f === 'q_id' ? 'Outsiders (Q-ID)' : f.toUpperCase()}
              </Button>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">SGF Payments ({filteredPayments.length})</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Athlete</TableHead>
                    <TableHead>Class / Program</TableHead>
                    <TableHead>Instructor</TableHead>
                    <TableHead>Method</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredPayments.slice(0, 150).map((p) => {
                    const c = clientById.get(p.clientId);
                    return (
                      <TableRow key={p.id}>
                        <TableCell className="text-xs font-mono whitespace-nowrap">{safeFormatDate(p.date || p.created_at, 'dd MMM yyyy')}</TableCell>
                        <TableCell className="text-xs font-semibold">
                          {c?.name || p.client_name || '—'}
                          {c?.memberId && <span className="text-muted-foreground font-mono ml-1">#{c.memberId}</span>}
                        </TableCell>
                        <TableCell className="text-xs">{p.packageType || '—'}</TableCell>
                        <TableCell className="text-xs">
                          {(() => {
                            const raw = (p as any).instructorName || (p as any).coachName || c?.assignedCoachName || '';
                            return isPlaceholderInstructorName(raw) ? (
                              <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                                Unattributed
                              </span>
                            ) : (
                              raw
                            );
                          })()}
                        </TableCell>
                        <TableCell className="text-xs">{p.method || 'Cash'}</TableCell>
                        <TableCell className="text-right font-mono font-bold text-amber-400">
                          {Math.round(getEffectivePaymentCollected(p)).toLocaleString()} LE
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">SGF Athletes Roster ({filteredMembers.length})</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Athlete</TableHead>
                    <TableHead>Paid Class</TableHead>
                    <TableHead>Instructor</TableHead>
                    <TableHead>Paid Date</TableHead>
                    <TableHead>Expiry</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredMembers.slice(0, 150).map((c) => {
                    const enroll = getClientSgfEnrollments(c, payments, packages)[0];
                    return (
                      <TableRow key={c.id}>
                        <TableCell className="text-xs font-semibold">
                          {c.name}
                          {c.memberId && <span className="text-muted-foreground font-mono ml-1">#{c.memberId}</span>}
                        </TableCell>
                        <TableCell className="text-xs">{enroll?.programName || c.packageType || '—'}</TableCell>
                        <TableCell className="text-xs">{c.assignedCoachName || enroll?.instructorName || '—'}</TableCell>
                        <TableCell className="text-xs font-mono">{enroll?.paidDate ? safeFormatDate(enroll.paidDate, 'dd MMM yyyy') : '—'}</TableCell>
                        <TableCell className="text-xs font-mono">{enroll?.expiryDate ? safeFormatDate(enroll.expiryDate, 'dd MMM yyyy') : '—'}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px]">{c.status}</Badge>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Create / Edit SGF Class Modal */}
      <Dialog open={classDialogOpen} onOpenChange={setClassDialogOpen}>
        <DialogContent className="max-w-lg rounded-2xl">
          <DialogHeader>
            <DialogTitle>{editingClass ? 'Edit SGF Class' : 'Schedule New SGF Class'}</DialogTitle>
            <DialogDescription className="text-xs">
              Assign strictly to an SGF instructor. Enrolled clients can only book the class program they paid for.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveClass} className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">Class / Program Name</Label>
              <Input value={clsName} onChange={(e) => setClsName(e.target.value)} list="sgf-program-presets" required />
              <datalist id="sgf-program-presets">
                {SGF_PROGRAM_PRESETS.map((p) => <option key={p} value={p} />)}
              </datalist>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Description</Label>
              <Textarea value={clsDescription} onChange={(e) => setClsDescription(e.target.value)} placeholder="Skill level, gear required, session focus..." className="min-h-[64px] text-xs" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">SGF Instructor</Label>
                <select
                  value={clsInstructorId}
                  onChange={(e) => setClsInstructorId(e.target.value)}
                  className="w-full h-9 rounded-md border bg-background px-2 text-xs"
                >
                  {sgfInstructors
                    .filter((i) => !i.archivedAt && i.active !== false)
                    .map((i) => (
                      <option key={i.id} value={i.id}>{i.name}</option>
                    ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Capacity</Label>
                <Input type="number" min={1} max={100} value={clsCapacity} onChange={(e) => setClsCapacity(Number(e.target.value))} />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <Label className="text-xs">Date</Label>
                <Input type="date" value={clsDate} onChange={(e) => setClsDate(e.target.value)} required />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Start</Label>
                <Input type="time" value={clsStartTime} onChange={(e) => setClsStartTime(e.target.value)} required />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">End</Label>
                <Input type="time" value={clsEndTime} onChange={(e) => setClsEndTime(e.target.value)} required />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Branch</Label>
                <Input value={clsBranch} onChange={(e) => setClsBranch(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Room / Mat</Label>
                <Input value={clsRoom} onChange={(e) => setClsRoom(e.target.value)} />
              </div>
            </div>
            {!editingClass && (
              <div className="flex items-center gap-3 pt-1">
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input type="checkbox" checked={clsRepeatWeekly} onChange={(e) => setClsRepeatWeekly(e.target.checked)} />
                  Repeat weekly
                </label>
                {clsRepeatWeekly && (
                  <Input type="number" min={2} max={16} value={clsRepeatWeeks} onChange={(e) => setClsRepeatWeeks(Number(e.target.value))} className="w-20 h-8 text-xs" />
                )}
              </div>
            )}
            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setClassDialogOpen(false)}>Cancel</Button>
              <Button type="submit" size="sm" disabled={savingClass} className="bg-amber-500 hover:bg-amber-600 text-black font-bold">
                {savingClass ? 'Saving...' : editingClass ? 'Save Changes' : 'Create Class'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SgfOwnerDashboard;

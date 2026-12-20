import React, { useState, useEffect, useMemo } from 'react';
import { db, createFirebaseUser, getTenantId } from '../firebase';
import {
  collection,
  onSnapshot,
  doc,
  updateDoc,
  addDoc,
  setDoc,
  deleteDoc,
  getDocs,
  query,
  where,
  runTransaction,
} from 'firebase/firestore';
import { Assessment, Client, User, Session, Payment } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { hasPermission, isPaymentInRevenueScope, isStudioManagerUser, isFitnessManagerUser } from '../utils/permissions';
import {
  COACH_POSITION_MIN_ATHLETES,
  evaluateCoachMinAthleteKpi,
  validateFutureFreezeStartDate,
} from '../utils/inzanCoachRules';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  ClipboardList,
  UserCheck,
  Search,
  CheckCircle2,
  Clock,
  Phone,
  Mail,
  Globe,
  Award,
  Users,
  Dumbbell,
  Plus,
  Minus,
  RotateCcw,
  Trash2,
  Snowflake,
  DollarSign,
  Target,
  ShieldCheck,
  XCircle,
  UserPlus,
  FileCheck,
  Flame,
  TrendingUp,
  Coffee,
  Activity,
  Calendar,
  Star,
  AlertTriangle,
  MessageSquare,
  KeyRound,
  Copy,
  Pencil,
} from 'lucide-react';
import { toast } from 'sonner';
import { safeFormatDate, toValidDate } from '../utils/dateUtils';
import { openWhatsAppChat } from '../utils/whatsappTemplates';
import { ClassManager } from '../components/ClassManager';
import {
  CoachRosterSchedulerModal,
  CoachTargetRef,
  clientBelongsToCoach,
} from '../components/CoachRosterSchedulerModal';

type FMCommandTab =
  | 'roster'
  | 'triage'
  | 'group_classes'
  | 'trainers'
  | 'pt_controls'
  | 'session_approvals'
  | 'workouts'
  | 'feedback'
  | 'services_revenue';

const FITNESS_TEAM_ROLE_OPTIONS: Array<{
  value: string;
  label: string;
  role: 'coach' | 'studio_manager' | 'fitness_manager';
  trainerType: 'Full-Time' | 'Part-Time';
}> = [
  { value: 'Full-Time Trainer', label: 'Full-Time Trainer (PT Coach)', role: 'coach', trainerType: 'Full-Time' },
  { value: 'Part-Time Trainer', label: 'Part-Time Trainer (PT Coach)', role: 'coach', trainerType: 'Part-Time' },
  { value: 'Personal Trainer', label: 'Personal Trainer (PT)', role: 'coach', trainerType: 'Full-Time' },
  { value: 'Senior Trainer', label: 'Senior Trainer', role: 'coach', trainerType: 'Full-Time' },
  { value: 'Junior Trainer', label: 'Junior Trainer', role: 'coach', trainerType: 'Full-Time' },
  { value: 'Group Class Instructor', label: 'Group Class Instructor', role: 'coach', trainerType: 'Part-Time' },
  { value: 'PT Coach & Class Instructor', label: 'PT Coach & Class Instructor (Both)', role: 'coach', trainerType: 'Full-Time' },
  { value: 'Zone Head', label: 'Zone Head', role: 'coach', trainerType: 'Full-Time' },
  { value: 'Studio Manager', label: 'Studio Manager (Group Classes Lead)', role: 'studio_manager', trainerType: 'Full-Time' },
  { value: 'Fitness Manager', label: 'Fitness Manager', role: 'fitness_manager', trainerType: 'Full-Time' },
];

function resolveSystemRoleFromJobTitle(jobTitle: string): {
  role: 'coach' | 'studio_manager' | 'fitness_manager';
  isFitnessManager: boolean;
  defaultTrainerType: 'Full-Time' | 'Part-Time';
} {
  const clean = String(jobTitle || '').trim();
  const matched = FITNESS_TEAM_ROLE_OPTIONS.find(
    (o) => o.value.toLowerCase() === clean.toLowerCase()
  );
  if (matched) {
    return {
      role: matched.role,
      isFitnessManager: matched.role === 'fitness_manager',
      defaultTrainerType: matched.trainerType,
    };
  }
  const lower = clean.toLowerCase();
  if (/fitness\s*manager/i.test(lower)) {
    return { role: 'fitness_manager', isFitnessManager: true, defaultTrainerType: 'Full-Time' };
  }
  if (/studio\s*manager/i.test(lower)) {
    return { role: 'studio_manager', isFitnessManager: false, defaultTrainerType: 'Full-Time' };
  }
  return {
    role: 'coach',
    isFitnessManager: false,
    defaultTrainerType: /part|instructor/i.test(lower) ? 'Part-Time' : 'Full-Time',
  };
}

export default function CoachFitnessManagerView() {
  const { currentUser } = useAuth();
  const { branding } = useSettings();
  const clubLabel = branding?.companyName || 'INZAN ATHLETICS';
  const currency = branding?.currencySymbol || 'EGP';
  const isStudioMgrOnly =
    isStudioManagerUser(currentUser) &&
    !isFitnessManagerUser(currentUser) &&
    !['admin', 'super_admin', 'crm_admin', 'manager'].includes(String(currentUser?.role || '').toLowerCase());

  const canManageCoaches = hasPermission(currentUser, 'coaches.manage_profiles');
  const canInitCoachLogin = hasPermission(currentUser, 'coaches.init_portal_login') || canManageCoaches;
  const canAssignMembers = hasPermission(currentUser, 'coaches.assign_members') || canManageCoaches;

  const [commandTab, setCommandTab] = useState<FMCommandTab>(isStudioMgrOnly ? 'group_classes' : 'roster');
  const [rosterSearch, setRosterSearch] = useState('');
  const [rosterCoachModal, setRosterCoachModal] = useState<CoachTargetRef | null>(null);
  const [rosterInitialTab, setRosterInitialTab] = useState<'assign' | 'schedule'>('assign');
  const [addCoachModalOpen, setAddCoachModalOpen] = useState(false);
  const [newTrainerPassword, setNewTrainerPassword] = useState('12345678');
  const [initializingCoachId, setInitializingCoachId] = useState<string | null>(null);
  const [portalCredsModal, setPortalCredsModal] = useState<{
    name: string;
    coachId: string;
    email: string;
    password: string;
    coachRef: CoachTargetRef;
  } | null>(null);
  const [editingCoach, setEditingCoach] = useState<any | null>(null);
  const [editCoachName, setEditCoachName] = useState('');
  const [editCoachPhone, setEditCoachPhone] = useState('');
  const [editCoachEmail, setEditCoachEmail] = useState('');
  const [editCoachRoleTitle, setEditCoachRoleTitle] = useState('Personal Trainer');
  const [editCoachTrainerType, setEditCoachTrainerType] = useState<'Full-Time' | 'Part-Time'>('Full-Time');
  const [editCoachActive, setEditCoachActive] = useState(true);
  const [savingCoachProfile, setSavingCoachProfile] = useState(false);
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [coaches, setCoaches] = useState<User[]>([]);
  const [clientsMap, setClientsMap] = useState<Record<string, Client>>({});
  const [sessions, setSessions] = useState<Session[]>([]);
  const [workoutTemplates, setWorkoutTemplates] = useState<any[]>([]);
  const [assignedWorkouts, setAssignedWorkouts] = useState<any[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [juiceOrders, setJuiceOrders] = useState<any[]>([]);

  const [search, setSearch] = useState('');
  const [filterTab, setFilterTab] = useState<'unassigned' | 'assigned' | 'all'>('unassigned');
  const [selectedCoachByAssessment, setSelectedCoachByAssessment] = useState<Record<string, string>>({});
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // --- Trainers & Targets State ---
  const [newTrainerName, setNewTrainerName] = useState('');
  const [newTrainerEmail, setNewTrainerEmail] = useState('');
  const [newTrainerPhone, setNewTrainerPhone] = useState('');
  const [newTrainerSpecialty, setNewTrainerSpecialty] = useState('Personal Trainer');
  const [newTrainerTarget, setNewTrainerTarget] = useState('');
  const [newTrainerSalary, setNewTrainerSalary] = useState('');
  const [newTrainerCommission, setNewTrainerCommission] = useState('15');
  const [creatingTrainer, setCreatingTrainer] = useState(false);
  const [coachEdits, setCoachEdits] = useState<
    Record<string, { target: string; baseSalary: string; commissionPct: string; minAthletesTarget?: string; kpiConsecutiveLowMonths?: string; commissionApproved?: boolean }>
  >({});
  const [savingCoachId, setSavingCoachId] = useState<string | null>(null);
  const [feedbackRecords, setFeedbackRecords] = useState<any[]>([]);
  const [feedbackTypeFilter, setFeedbackTypeFilter] = useState<'all' | 'pt' | 'class'>(isStudioMgrOnly ? 'class' : 'all');
  const [feedbackCoachFilter, setFeedbackCoachFilter] = useState<string>('all');
  const [kpiPolicy, setKpiPolicy] = useState<{ lowSeasonExempt: boolean; lowSeasonLabel: string; penaltyStepPercent: number }>({
    lowSeasonExempt: false,
    lowSeasonLabel: 'Summer Low Season (Jul–Sep)',
    penaltyStepPercent: 5,
  });
  const [savingKpiPolicy, setSavingKpiPolicy] = useState(false);

  // --- PT Controls & Freeze State ---
  const [memberSearch, setMemberSearch] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [ptFreezeStartDate, setPtFreezeStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [ptFreezeDays, setPtFreezeDays] = useState('14');
  const [ptFreezeReason, setPtFreezeReason] = useState('');
  const [selectedCoachForMember, setSelectedCoachForMember] = useState('');

  useEffect(() => {
    const unsubAssessments = onSnapshot(
      collection(db, 'assessments'),
      (snap) => {
        const list = snap.docs.map((d) => ({ ...d.data(), id: d.id } as Assessment));
        list.sort((a, b) => (toValidDate(b.createdAt)?.getTime() || 0) - (toValidDate(a.createdAt)?.getTime() || 0));
        setAssessments(list);
        setLoading(false);
      },
      (err) => {
        console.error('Error listening to assessments:', err);
        setLoading(false);
      }
    );

    const unsubClients = onSnapshot(
      collection(db, 'clients'),
      (snap) => {
        const cMap: Record<string, Client> = {};
        snap.docs.forEach((d) => {
          cMap[d.id] = { ...d.data(), id: d.id } as Client;
        });
        setClientsMap(cMap);
      },
      (err) => console.error('Error listening to clients:', err)
    );

    const unsubSessions = onSnapshot(
      collection(db, 'sessions'),
      (snap) => {
        const list = snap.docs.map((d) => ({ ...d.data(), id: d.id } as Session));
        list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
        setSessions(list);
      },
      (err) => console.error('Error listening to sessions:', err)
    );

    const unsubTemplates = onSnapshot(
      collection(db, 'workoutTemplates'),
      (snap) => {
        setWorkoutTemplates(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (err) => console.error('Error listening to workoutTemplates:', err)
    );

    const unsubAssignedWorkouts = onSnapshot(
      collection(db, 'assignedWorkouts'),
      (snap) => {
        setAssignedWorkouts(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (err) => console.error('Error listening to assignedWorkouts:', err)
    );

    const unsubPayments = onSnapshot(
      collection(db, 'payments'),
      (snap) => {
        setPayments(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Payment)));
      },
      (err) => console.error('Error listening to payments:', err)
    );

    const unsubJuice = onSnapshot(
      collection(db, 'juiceBarOrders'),
      (snap) => {
        setJuiceOrders(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (err) => console.error('Error listening to juiceBarOrders:', err)
    );

    const feedbackQuery = isStudioMgrOnly
      ? query(collection(db, 'sessionFeedback'), where('sessionType', '==', 'class'))
      : collection(db, 'sessionFeedback');
    const unsubFeedback = onSnapshot(
      feedbackQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as any))
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        setFeedbackRecords(list);
      },
      (err) => console.warn('sessionFeedback listener warning:', err)
    );

    const unsubKpiPolicy = onSnapshot(
      doc(db, 'settings', 'coach_kpi_policy'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as any;
          setKpiPolicy({
            lowSeasonExempt: Boolean(data.lowSeasonExempt),
            lowSeasonLabel: data.lowSeasonLabel || 'Summer Low Season (Jul–Sep)',
            penaltyStepPercent: Number(data.penaltyStepPercent ?? 5),
          });
        }
      },
      () => {}
    );

    const loadCoaches = async () => {
      try {
        const [coachesSnap, usersSnap] = await Promise.all([
          getDocs(collection(db, 'coaches')),
          getDocs(collection(db, 'users')),
        ]);

        const coachListMap = new Map<
          string,
          User & {
            baseSalary?: number;
            commissionPct?: number;
            commissionApproved?: boolean;
            coachDocId?: string;
            userId?: string;
            portalLoginInitialized?: boolean;
            specialty?: string;
            active?: boolean;
          }
        >();
        const docIdToKey = new Map<string, string>();
        coachesSnap.docs.forEach((d) => {
          const data = d.data() as any;
          if (!String(data.name || '').trim()) return;
          const canonicalKey = String(data.userId || d.id);
          docIdToKey.set(d.id, canonicalKey);
          const isActive =
            data.active !== false &&
            String(data.status || '').toLowerCase() !== 'inactive' &&
            String(data.status || '').toLowerCase() !== 'nonworking';
          coachListMap.set(canonicalKey, {
            id: canonicalKey,
            userId: data.userId || undefined,
            coachDocId: d.id,
            name: data.name || 'Coach',
            email: data.email || '',
            phone: data.phone || '',
            role: data.role || 'coach',
            jobTitle: data.jobTitle || data.specialty || 'Personal Trainer',
            specialty: data.specialty || data.jobTitle || '',
            trainerType: data.trainerType || 'Full-Time',
            active: isActive,
            coachId: data.coachId || d.id,
            branch: data.branch || clubLabel,
            salesTarget: Number(data.salesTarget || data.monthlyTarget || 0),
            baseSalary: Number(data.baseSalary || 0),
            commissionPct: Number(data.commissionPct ?? 15),
            commissionApproved: Boolean(data.commissionApproved),
            portalLoginInitialized: Boolean(
              data.portalLoginInitialized ||
              data.mustChangePassword ||
              (data.userId && /^COACH-\d+$/i.test(String(data.coachId || '')))
            ),
          });
        });
        usersSnap.docs.forEach((d) => {
          const data = d.data() as any;
          const cleanUserName = String(data.name || '').trim();
          if (!cleanUserName) return;
          const isFitnessRole =
            data.role === 'coach' ||
            data.role === 'trainer' ||
            data.role === 'fitness_manager' ||
            data.role === 'studio_manager' ||
            (String(data.department || '').toLowerCase() === 'fitness' &&
              /coach|trainer|instructor|zone|studio|fitness/i.test(String(data.jobTitle || data.specialty || '')));
          if (isFitnessRole) {
            const nameLower = cleanUserName.toLowerCase();
            let existingKey = coachListMap.has(d.id) ? d.id : '';
            if (!existingKey && nameLower) {
              for (const [k, val] of coachListMap.entries()) {
                if (val.name.trim().toLowerCase() === nameLower) {
                  existingKey = k;
                  break;
                }
              }
            }
            const targetKey = existingKey || d.id;
            const existing = coachListMap.get(targetKey);
            if (existingKey && existingKey !== d.id) {
              coachListMap.delete(existingKey);
            }
            const isActive =
              data.active !== false &&
              String(data.status || '').toLowerCase() !== 'inactive' &&
              String(data.status || '').toLowerCase() !== 'nonworking';
            coachListMap.set(d.id, {
              id: d.id,
              userId: d.id,
              coachDocId: existing?.coachDocId || (data.coachDocId ? String(data.coachDocId) : undefined),
              name: cleanUserName || existing?.name || 'Coach',
              email: data.email || existing?.email || '',
              phone: data.phone || existing?.phone || '',
              role: data.role || existing?.role || 'coach',
              jobTitle: data.jobTitle || data.specialty || existing?.jobTitle || 'Personal Trainer',
              specialty: data.specialty || data.jobTitle || existing?.specialty || '',
              trainerType: data.trainerType || existing?.trainerType || 'Full-Time',
              active: isActive,
              coachId: data.coachId || existing?.coachId || d.id,
              branch: data.branch || existing?.branch || clubLabel,
              salesTarget: Number(data.salesTarget ?? existing?.salesTarget ?? 0),
              baseSalary: Number(data.baseSalary ?? existing?.baseSalary ?? 0),
              commissionPct: Number(data.commissionPct ?? existing?.commissionPct ?? 15),
              commissionApproved: Boolean(data.commissionApproved ?? existing?.commissionApproved),
              portalLoginInitialized: Boolean(
                data.portalLoginInitialized ||
                existing?.portalLoginInitialized ||
                data.mustChangePassword ||
                /^COACH-\d+$/i.test(String(data.coachId || existing?.coachId || ''))
              ),
            });
          }
        });

        const sorted = Array.from(coachListMap.values()).sort((a, b) => a.name.localeCompare(b.name));
        setCoaches(sorted);
        const edits: Record<string, { target: string; baseSalary: string; commissionPct: string; minAthletesTarget?: string; kpiConsecutiveLowMonths?: string; commissionApproved?: boolean }> = {};
        sorted.forEach((c: any) => {
          edits[c.id] = {
            target: String(c.salesTarget || 0),
            baseSalary: String(c.baseSalary || 0),
            commissionPct: String(c.commissionPct ?? 15),
            minAthletesTarget: c.minAthletesTarget !== undefined ? String(c.minAthletesTarget) : '',
            kpiConsecutiveLowMonths: String(c.kpiConsecutiveLowMonths ?? 0),
            commissionApproved: Boolean(c.commissionApproved),
          };
        });
        setCoachEdits(edits);
      } catch (err) {
        console.error('Error loading coaches for Fitness Manager board:', err);
      }
    };

    loadCoaches();
    return () => {
      unsubAssessments();
      unsubClients();
      unsubSessions();
      unsubTemplates();
      unsubAssignedWorkouts();
      unsubPayments();
      unsubJuice();
      unsubFeedback();
      unsubKpiPolicy();
    };
  }, [clubLabel, isStudioMgrOnly]);

  const getClientEntitlementInfo = (assessment: any) => {
    const client = assessment.clientId ? clientsMap[assessment.clientId] : null;
    const pkgs: any[] = Array.isArray(client?.packages) ? client!.packages : [];
    const activePtPkg = pkgs.find(
      (p) =>
        p?.status === 'Active' &&
        (/pt|private|trainer/i.test(`${p?.category || ''} ${p?.packageName || ''}`) || p?.type === 'pt') &&
        (Number(p?.sessionsRemaining) || 0) > 0
    );
    const paidPtRemaining =
      activePtPkg?.sessionsRemaining ??
      (typeof client?.ptSessionsRemaining === 'number' && client.ptSessionsRemaining > 0
        ? client.ptSessionsRemaining
        : 0);

    const freePtTotal =
      (client as any)?.freePtSessionsTotal ??
      pkgs.reduce((acc, p) => acc + (Number(p?.freePtSessions) || 0), 0) ??
      assessment.freePtSessionsRemaining ??
      0;
    const freePtUsed = (client as any)?.freePtSessionsUsed ?? 0;
    const freePtRemaining = Math.max(
      0,
      typeof assessment.freePtSessionsRemaining === 'number'
        ? assessment.freePtSessionsRemaining
        : freePtTotal - freePtUsed
    );

    if (paidPtRemaining > 0) {
      return {
        type: 'paid' as const,
        label: `Paid PT Package (${paidPtRemaining} Sessions)`,
        badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
        canScheduleImmediately: true,
        freePtRemaining,
        paidPtRemaining,
      };
    }

    if (freePtRemaining > 0) {
      return {
        type: 'free' as const,
        label: `${freePtRemaining} Free PT Sessions Included`,
        badgeClass: 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30',
        canScheduleImmediately: true,
        freePtRemaining,
        paidPtRemaining: 0,
      };
    }

    return {
      type: 'none' as const,
      label: '0 Free PT • Needs Paid PT Package After Assessment',
      badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
      canScheduleImmediately: false,
      freePtRemaining: 0,
      paidPtRemaining: 0,
    };
  };

  const handleAssignCoach = async (assessment: any) => {
    const chosenCoachId =
      selectedCoachByAssessment[assessment.id] ||
      assessment.assignedCoachId ||
      assessment.preferredCoachId ||
      '';
    if (!chosenCoachId) {
      alert('Please select a Coach to assign this member to.');
      return;
    }

    const coach = coaches.find((c) => c.id === chosenCoachId);
    const coachName = coach?.name || assessment.preferredCoachName || 'Assigned Coach';

    setAssigningId(assessment.id);
    try {
      const nowIso = new Date().toISOString();

      if (!String(assessment.id).startsWith('client-triage-')) {
        await updateDoc(doc(db, 'assessments', assessment.id), {
          assignedCoachId: chosenCoachId,
          assignedCoachName: coachName,
          triageStatus: 'AssignedByFitnessManager',
          assignedByFitnessManagerId: currentUser?.id || 'fitness_manager',
          assignedByFitnessManagerName: currentUser?.name || 'Fitness Manager',
          assignedAt: nowIso,
          updatedAt: nowIso,
        });
      }

      if (assessment.clientId && assessment.clientId !== 'guest') {
        try {
          await updateDoc(doc(db, 'clients', assessment.clientId), {
            assignedCoachId: chosenCoachId,
            assignedTo: chosenCoachId,
            assignedCoachName: coachName,
            assignedCoachCustomId: (coach as any)?.coachId || (coach as any)?.customId || '',
            assignedCoachUpdatedAt: nowIso,
            trainerName: coachName,
            coach: coachName,
            staffAssignments: {
              coach: {
                uid: chosenCoachId,
                staffId: chosenCoachId,
                name: coachName,
                staffName: coachName,
              },
            },
            ptAssessmentStatus: 'AssignedToCoach',
            assignedByFitnessManagerAt: nowIso,
            updatedAt: nowIso,
          });
          // Notify BOTH Coach & Member instantaneously
          await Promise.all([
            addDoc(collection(db, 'notifications'), {
              type: 'coach_client_assigned',
              title: `New Athlete Assigned: ${assessment.clientName}`,
              body: `${currentUser?.name || 'Fitness Manager'} assigned ${assessment.clientName} to you.`,
              recipientUid: chosenCoachId,
              recipientId: chosenCoachId,
              coachId: chosenCoachId,
              coachCustomId: (coach as any)?.coachId || (coach as any)?.customId || '',
              coachName,
              clientDocId: assessment.clientId,
              clientName: assessment.clientName,
              read: false,
              createdAt: nowIso,
            }),
            addDoc(collection(db, 'notifications'), {
              type: 'coach_assigned',
              title: `Coach Assigned: ${coachName}`,
              body: `${coachName} is now your personal coach! View your coach card & book your sessions.`,
              recipientId: assessment.clientId,
              clientDocId: assessment.clientId,
              coachId: chosenCoachId,
              coachName,
              read: false,
              createdAt: nowIso,
            }),
          ]);
        } catch (clientErr) {
          console.warn('Could not update client document with assigned coach:', clientErr);
        }
      }

      await addDoc(collection(db, 'auditLogs'), {
        action: 'UPDATE',
        entityType: 'CLIENT',
        entityId: assessment.clientId || assessment.id,
        details: `Fitness Manager assigned member ${assessment.clientName} to Coach ${coachName} (Assessment #${assessment.id})`,
        timestamp: nowIso,
        userId: currentUser?.id || 'fitness_manager',
        userName: currentUser?.name || 'Fitness Manager',
      });
    } catch (err: any) {
      console.error('Error assigning coach:', err);
      alert(err.message || 'Failed to assign coach.');
    } finally {
      setAssigningId(null);
    }
  };

  const generateNextCoachId = async (): Promise<string> => {
    const counterRef = doc(db, 'counters', 'coaches');
    try {
      const nextNum = await runTransaction(db, async (tx) => {
        const snap = await tx.get(counterRef);
        const current = snap.exists() ? Number(snap.data()?.lastId || 0) : 0;
        const next = current + 1;
        tx.set(counterRef, { lastId: next }, { merge: true });
        return next;
      });
      return `COACH-${String(nextNum).padStart(3, '0')}`;
    } catch {
      return `COACH-${String(Date.now()).slice(-3)}`;
    }
  };

  const initializeCoachPortalAccount = async (
    targetCoach: any | null,
    opts?: {
      email?: string;
      password?: string;
      name?: string;
      phone?: string;
      specialty?: string;
      salesTarget?: number;
      baseSalary?: number;
      commissionPct?: number;
    }
  ) => {
    if (!canInitCoachLogin && !canManageCoaches) {
      toast.error('You do not have permission to add coaches or initialize portal logins.');
      return null;
    }
    const coachName = String(opts?.name ?? targetCoach?.name ?? '').trim();
    if (!coachName) {
      toast.error('Please enter the coach name.');
      return null;
    }

    const password = String(opts?.password || '').trim() || '12345678';
    if (password.length < 6) {
      toast.error('Temporary password must be at least 6 characters.');
      return null;
    }

    const existingCoachCode = String(targetCoach?.coachId || '').trim();
    const coachId = /^COACH-\d+$/i.test(existingCoachCode)
      ? existingCoachCode.toUpperCase()
      : await generateNextCoachId();
    const coachNum = coachId.split('-')[1] || '001';
    const firstNameSlug = coachName.split(' ')[0]?.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'coach';
    const tenantPrefix = getTenantId() || 'inzanathletics';

    const resolvedEmail = (
      String(opts?.email || targetCoach?.email || '').trim().toLowerCase() ||
      `${tenantPrefix}-coach-${firstNameSlug}-${coachNum}@mitrixogymcrm-coach.local`
    );

    const busyKey = targetCoach?.id || 'new';
    setInitializingCoachId(busyKey);
    try {
      let uid: string;
      try {
        uid = await createFirebaseUser(resolvedEmail, password);
      } catch (authErr: any) {
        const msg = String(authErr?.code || authErr?.message || '');
        if (/wrong-password|invalid-credential/i.test(msg)) {
          throw new Error(
            `The email "${resolvedEmail}" already has a Firebase Auth account with a different password. Use a unique email or ask the coach to sign in with their existing password.`
          );
        }
        throw authErr;
      }

      const nowIso = new Date().toISOString();
      const phone = String(opts?.phone ?? targetCoach?.phone ?? '').trim();
      const jobTitle = String(opts?.specialty ?? targetCoach?.jobTitle ?? 'Personal Trainer').trim();
      const { role: derivedRole, isFitnessManager: derivedFm, defaultTrainerType } = resolveSystemRoleFromJobTitle(jobTitle);
      const trainerType = targetCoach?.trainerType || defaultTrainerType;
      const salesTarget = Number(opts?.salesTarget ?? targetCoach?.salesTarget ?? 0);
      const baseSalary = Number(opts?.baseSalary ?? targetCoach?.baseSalary ?? 0);
      const commissionPct = Number(opts?.commissionPct ?? targetCoach?.commissionPct ?? 15);
      const coachDocId = String(targetCoach?.coachDocId || uid);
      const roleVal = targetCoach?.role === 'fitness_manager' || derivedRole === 'fitness_manager'
        ? 'fitness_manager'
        : derivedRole;

      const userPayload: Record<string, any> = {
        id: uid,
        name: coachName,
        email: resolvedEmail,
        phone,
        role: roleVal,
        isFitnessManager: roleVal === 'fitness_manager' || derivedFm,
        coachId,
        coachDocId,
        department: 'Fitness',
        jobTitle,
        specialty: jobTitle,
        trainerType,
        branch: targetCoach?.branch || clubLabel,
        salesTarget,
        monthlyTarget: salesTarget,
        baseSalary,
        commissionPct,
        commissionApproved: true,
        status: 'working',
        active: true,
        mustChangePassword: true,
        portalLoginInitialized: true,
        portalInitializedAt: nowIso,
        portalInitializedBy: currentUser?.name || 'Fitness Manager',
        updatedAt: nowIso,
        createdAt: targetCoach?.createdAt || nowIso,
      };

      const coachPayload: Record<string, any> = {
        id: coachDocId,
        userId: uid,
        coachId,
        name: coachName,
        email: resolvedEmail,
        phone,
        role: roleVal,
        isFitnessManager: roleVal === 'fitness_manager' || derivedFm,
        jobTitle,
        specialty: jobTitle,
        trainerType,
        branch: targetCoach?.branch || clubLabel,
        active: true,
        status: 'Active',
        portalLoginInitialized: true,
        salesTarget,
        monthlyTarget: salesTarget,
        baseSalary,
        commissionPct,
        updatedAt: nowIso,
        createdAt: targetCoach?.createdAt || nowIso,
      };

      await setDoc(doc(db, 'users', uid), userPayload, { merge: true });
      await setDoc(doc(db, 'coaches', coachDocId), coachPayload, { merge: true });

      const mergedCoach: any = {
        ...userPayload,
        id: uid,
        userId: uid,
        coachDocId,
      };

      setCoaches((prev) => {
        const filtered = prev.filter(
          (c: any) =>
            c.id !== uid &&
            c.id !== targetCoach?.id &&
            c.coachDocId !== coachDocId &&
            c.name.trim().toLowerCase() !== coachName.toLowerCase()
        );
        return [...filtered, mergedCoach].sort((a, b) => a.name.localeCompare(b.name));
      });
      setCoachEdits((prev) => ({
        ...prev,
        [uid]: {
          target: String(salesTarget),
          baseSalary: String(baseSalary),
          commissionPct: String(commissionPct),
          commissionApproved: true,
        },
      }));

      const targetRef: CoachTargetRef = {
        id: uid,
        userId: uid,
        coachDocId,
        coachId,
        name: coachName,
        email: resolvedEmail,
        phone,
      };

      setPortalCredsModal({
        name: coachName,
        coachId,
        email: resolvedEmail,
        password,
        coachRef: targetRef,
      });
      toast.success(`Coach ${coachName} (${coachId}) portal login initialized!`);
      return mergedCoach;
    } catch (err: any) {
      const errMsg = err?.message || 'Failed to initialize coach portal login.';
      console.error('Failed to initialize coach portal account:', err);
      toast.error(errMsg);
      return null;
    } finally {
      setInitializingCoachId(null);
    }
  };

  const openEditCoachModal = (coach: any) => {
    setEditingCoach(coach);
    setEditCoachName(String(coach.name || ''));
    setEditCoachPhone(String(coach.phone || ''));
    setEditCoachEmail(String(coach.email || ''));
    setEditCoachRoleTitle(String(coach.jobTitle || coach.specialty || 'Personal Trainer'));
    setEditCoachTrainerType(coach.trainerType === 'Part-Time' ? 'Part-Time' : 'Full-Time');
    setEditCoachActive(coach.active !== false);
  };

  const handleSaveCoachProfileEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCoach) return;
    if (!canManageCoaches) {
      toast.error('You do not have permission to edit coach roles or profiles.');
      return;
    }
    const cleanName = editCoachName.trim();
    if (!cleanName) {
      toast.error('Coach name cannot be empty.');
      return;
    }

    setSavingCoachProfile(true);
    try {
      const nowIso = new Date().toISOString();
      const { role, isFitnessManager } = resolveSystemRoleFromJobTitle(editCoachRoleTitle);
      const targetUserId = String(editingCoach.userId || editingCoach.id || '').trim();
      const coachDocId = String(editingCoach.coachDocId || editingCoach.id || '').trim();
      const cleanPhone = editCoachPhone.trim();
      const cleanEmail = editCoachEmail.trim().toLowerCase();

      if (targetUserId) {
        await setDoc(
          doc(db, 'users', targetUserId),
          {
            name: cleanName,
            phone: cleanPhone,
            ...(cleanEmail ? { email: cleanEmail } : {}),
            role,
            jobTitle: editCoachRoleTitle,
            specialty: editCoachRoleTitle,
            trainerType: editCoachTrainerType,
            isFitnessManager,
            department: 'Fitness',
            active: editCoachActive,
            status: editCoachActive ? 'working' : 'nonworking',
            updatedAt: nowIso,
            updatedBy: currentUser?.name || 'Fitness Manager',
          },
          { merge: true }
        );
      }

      if (coachDocId) {
        await setDoc(
          doc(db, 'coaches', coachDocId),
          {
            name: cleanName,
            phone: cleanPhone,
            ...(cleanEmail ? { email: cleanEmail } : {}),
            role,
            jobTitle: editCoachRoleTitle,
            specialty: editCoachRoleTitle,
            trainerType: editCoachTrainerType,
            isFitnessManager,
            department: 'Fitness',
            active: editCoachActive,
            status: editCoachActive ? 'Active' : 'Inactive',
            updatedAt: nowIso,
            updatedBy: currentUser?.name || 'Fitness Manager',
          },
          { merge: true }
        );
      }

      setCoaches((prev) =>
        prev
          .map((c: any) =>
            c.id === editingCoach.id || (coachDocId && c.coachDocId === coachDocId)
              ? {
                  ...c,
                  name: cleanName,
                  phone: cleanPhone,
                  email: cleanEmail || c.email,
                  role,
                  jobTitle: editCoachRoleTitle,
                  specialty: editCoachRoleTitle,
                  trainerType: editCoachTrainerType,
                  isFitnessManager,
                  active: editCoachActive,
                }
              : c
          )
          .sort((a, b) => a.name.localeCompare(b.name))
      );

      toast.success(`Updated ${cleanName} → ${editCoachRoleTitle} (${editCoachTrainerType})`);
      setEditingCoach(null);
    } catch (err: any) {
      console.error('Failed to update coach profile:', err);
      toast.error(err?.message || 'Failed to update coach profile.');
    } finally {
      setSavingCoachProfile(false);
    }
  };

  // --- Add New Trainer & Initialize Portal Login ---
  const handleCreateTrainer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTrainerName.trim()) {
      toast.error('Please enter the Coach Name.');
      return;
    }
    setCreatingTrainer(true);
    try {
      const created = await initializeCoachPortalAccount(null, {
        name: newTrainerName.trim(),
        email: newTrainerEmail.trim() || undefined,
        phone: newTrainerPhone.trim(),
        password: newTrainerPassword,
        specialty: newTrainerSpecialty || 'Personal Trainer',
        salesTarget: Number(newTrainerTarget) || 0,
        baseSalary: Number(newTrainerSalary) || 0,
        commissionPct: Number(newTrainerCommission) || 15,
      });
      if (created) {
        setNewTrainerName('');
        setNewTrainerEmail('');
        setNewTrainerPhone('');
        setNewTrainerPassword('12345678');
        setNewTrainerTarget('');
        setNewTrainerSalary('');
        setAddCoachModalOpen(false);
      }
    } finally {
      setCreatingTrainer(false);
    }
  };

  // --- Save Trainer Target, Salary & Commission Approval ---
  const handleSaveTrainerFinancials = async (coach: User, approveCommission = false) => {
    const edits = coachEdits[coach.id];
    if (!edits) return;
    setSavingCoachId(coach.id);
    try {
      const nowIso = new Date().toISOString();
      const updates = {
        salesTarget: Number(edits.target) || 0,
        monthlyTarget: Number(edits.target) || 0,
        baseSalary: Number(edits.baseSalary) || 0,
        commissionPct: Number(edits.commissionPct) || 0,
        ...(edits.minAthletesTarget && edits.minAthletesTarget.trim() !== '' ? { minAthletesTarget: Number(edits.minAthletesTarget) } : {}),
        ...(edits.kpiConsecutiveLowMonths !== undefined ? { kpiConsecutiveLowMonths: Math.max(0, Number(edits.kpiConsecutiveLowMonths) || 0) } : {}),
        commissionApproved: approveCommission ? true : Boolean(edits.commissionApproved),
        commissionApprovedBy: currentUser?.name || 'Fitness Manager',
        commissionApprovedAt: nowIso,
        updatedAt: nowIso,
      };
      await setDoc(doc(db, 'users', coach.id), updates, { merge: true });
      await setDoc(doc(db, 'coaches', coach.id), { ...updates, name: coach.name, email: coach.email }, { merge: true });

      setCoachEdits((prev) => ({
        ...prev,
        [coach.id]: {
          ...prev[coach.id]!,
          commissionApproved: updates.commissionApproved,
        },
      }));
      alert(`Saved target, salary & commission for ${coach.name}!`);
    } catch (err) {
      console.error('Error saving trainer financials:', err);
      alert('Failed to save trainer settings.');
    } finally {
      setSavingCoachId(null);
    }
  };

  // --- PT Session Adjustments (+, -, Reset Old, Freeze PT Package, Assign Trainer) ---
  const handleAdjustMemberPtSessions = async (client: Client, action: 'add' | 'deduct' | 'reset') => {
    const currentSessions = Number(client.ptSessionsRemaining ?? client.sessionsRemaining ?? 0);
    let nextSessions = currentSessions;
    if (action === 'add') nextSessions = currentSessions + 1;
    else if (action === 'deduct') nextSessions = Math.max(0, currentSessions - 1);
    else if (action === 'reset') {
      if (!window.confirm(`Reset old PT sessions for ${client.name} to 0?`)) return;
      nextSessions = 0;
    }

    try {
      const nowIso = new Date().toISOString();
      const pkgs = Array.isArray(client.packages) ? [...client.packages] : [];
      const ptIdx = pkgs.findIndex(
        (p: any) =>
          p?.status === 'Active' &&
          (/pt|private|trainer/i.test(`${p?.category || ''} ${p?.packageName || ''}`) || p?.type === 'pt')
      );
      if (ptIdx >= 0 && pkgs[ptIdx]) {
        pkgs[ptIdx] = { ...pkgs[ptIdx]!, sessionsRemaining: nextSessions };
      }

      await updateDoc(doc(db, 'clients', client.id), {
        ptSessionsRemaining: nextSessions,
        sessionsRemaining: nextSessions,
        ...(ptIdx >= 0 ? { packages: pkgs } : {}),
        ...(action === 'reset' ? { freePtSessionsUsed: 0, freePtSessionsRemaining: 0 } : {}),
        updatedAt: nowIso,
      });

      await addDoc(collection(db, 'auditLogs'), {
        action: 'UPDATE',
        entityType: 'CLIENT',
        entityId: client.id,
        details: `Fitness Manager (${currentUser?.name}) adjusted PT sessions (${action.toUpperCase()}) for ${client.name}: ${currentSessions} -> ${nextSessions}`,
        timestamp: nowIso,
        userId: currentUser?.id || 'fitness_manager',
        userName: currentUser?.name || 'Fitness Manager',
      });
    } catch (err) {
      console.error('Error adjusting PT sessions:', err);
      alert('Failed to adjust PT sessions.');
    }
  };

  const handleFreezePtPackage = async (client: Client) => {
    const check = validateFutureFreezeStartDate(ptFreezeStartDate);
    if (!check.valid) {
      toast.error(check.reason || 'Freeze start date cannot be in the past.');
      return;
    }
    const days = Math.max(1, parseInt(ptFreezeDays, 10) || 14);
    try {
      const nowIso = new Date().toISOString();
      const [fy = 2026, fm = 1, fd = 1] = ptFreezeStartDate.split('-').map(Number);
      const endFreeze = new Date(Date.UTC(fy, fm - 1, fd + days));

      await updateDoc(doc(db, 'clients', client.id), {
        ptPackageFrozen: true,
        ptFreezeStartDate: ptFreezeStartDate,
        ptFreezeEndDate: endFreeze.toISOString().slice(0, 10),
        ptFreezeDays: days,
        ptFreezeReason: ptFreezeReason.trim() || 'Frozen by Fitness Manager',
        ptFrozenBy: currentUser?.name || 'Fitness Manager',
        updatedAt: nowIso,
      });
      await addDoc(collection(db, 'auditLogs'), {
        action: 'UPDATE',
        entityType: 'CLIENT',
        entityId: client.id,
        details: `Fitness Manager froze PT package for ${client.name} for ${days} days starting ${ptFreezeStartDate} (${ptFreezeReason || 'No reason'})`,
        timestamp: nowIso,
        userId: currentUser?.id || 'fitness_manager',
        userName: currentUser?.name || 'Fitness Manager',
      });
      setPtFreezeReason('');
      toast.success(`PT Package frozen for ${client.name} for ${days} days starting ${ptFreezeStartDate}.`);
    } catch (err) {
      console.error('Error freezing PT package:', err);
      toast.error('Failed to freeze PT package.');
    }
  };

  const handleSaveKpiPolicy = async () => {
    setSavingKpiPolicy(true);
    try {
      await setDoc(doc(db, 'settings', 'coach_kpi_policy'), {
        lowSeasonExempt: Boolean(kpiPolicy.lowSeasonExempt),
        lowSeasonLabel: kpiPolicy.lowSeasonLabel.trim() || 'Summer Low Season',
        penaltyStepPercent: Math.max(0, Number(kpiPolicy.penaltyStepPercent) || 5),
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser?.name || 'Fitness Manager',
      }, { merge: true });
      toast.success('Coach KPI & Low-Season Policy saved!');
    } catch (err) {
      console.error('Error saving KPI policy:', err);
      toast.error('Failed to save KPI policy.');
    } finally {
      setSavingKpiPolicy(false);
    }
  };

  const getActiveAthleteCountForCoach = (coach: any) => {
    const cId = coach.id;
    const cCustomId = coach.coachId || coach.customId || '';
    const cNameLower = String(coach.name || '').trim().toLowerCase();
    return Object.values(clientsMap).filter((cl: any) => {
      const st = String(cl.status || '').toLowerCase();
      if (st === 'expired' || st === 'lead' || st === 'merged' || cl.isDeleted) return false;
      return (
        cl.assignedCoachId === cId ||
        cl.assignedTo === cId ||
        (cCustomId && (cl.assignedCoachId === cCustomId || cl.assignedCoachCustomId === cCustomId)) ||
        (cNameLower && String(cl.assignedCoachName || cl.trainerName || '').trim().toLowerCase() === cNameLower)
      );
    }).length;
  };

  const handleRunMonthlyKpiCheck = async () => {
    const monthKey = new Date().toISOString().slice(0, 7);
    const nowIso = new Date().toISOString();
    try {
      for (const coach of coaches) {
        const edit = coachEdits[coach.id];
        const activeCount = getActiveAthleteCountForCoach(coach);
        const posLower = String((coach as any).jobTitle || (coach as any).trainerType || 'Full-Time Trainer').toLowerCase();
        const tierKey = posLower.includes('part')
          ? 'Part-Time Trainer'
          : posLower.includes('senior')
          ? 'Senior Trainer'
          : posLower.includes('head') || posLower.includes('zone')
          ? 'Zone Head'
          : posLower.includes('junior')
          ? 'Junior Trainer'
          : 'Full-Time Trainer';
        const resolvedMin = edit?.minAthletesTarget && edit.minAthletesTarget.trim() !== ''
          ? Number(edit.minAthletesTarget)
          : Number((coach as any).minAthletesTarget ?? COACH_POSITION_MIN_ATHLETES[tierKey]);
        const baseComm = Number(edit?.commissionPct ?? (coach as any).commissionPct ?? 15);
        const prevLow = Number(edit?.kpiConsecutiveLowMonths ?? (coach as any).kpiConsecutiveLowMonths ?? 0);
        const nextLowMonths = kpiPolicy.lowSeasonExempt
          ? prevLow
          : activeCount > resolvedMin
          ? 0
          : prevLow + 1;

        const evalRes = evaluateCoachMinAthleteKpi({
          minAthletes: resolvedMin,
          activeAthletesCount: activeCount,
          consecutiveLowMonths: nextLowMonths,
          baseCommissionPct: baseComm,
          penaltyStepPct: kpiPolicy.penaltyStepPercent,
          isLowSeason: kpiPolicy.lowSeasonExempt,
        });

        await Promise.all([
          setDoc(doc(db, 'users', coach.id), {
            kpiConsecutiveLowMonths: nextLowMonths,
            kpiPenaltyPercent: evalRes.penaltyAppliedPct,
            kpiEffectiveCommissionRate: evalRes.effectiveCommissionPct,
            kpiLastEvaluatedMonth: monthKey,
            updatedAt: nowIso,
          }, { merge: true }).catch(() => {}),
          setDoc(doc(db, 'coaches', coach.id), {
            kpiConsecutiveLowMonths: nextLowMonths,
            kpiPenaltyPercent: evalRes.penaltyAppliedPct,
            kpiEffectiveCommissionRate: evalRes.effectiveCommissionPct,
            kpiLastEvaluatedMonth: monthKey,
            updatedAt: nowIso,
          }, { merge: true }).catch(() => {}),
        ]);
      }
      toast.success(`Monthly KPI check completed for ${coaches.length} trainers (${monthKey}).`);
    } catch (err) {
      console.error('Error running monthly KPI check:', err);
      toast.error('Failed to run KPI evaluation.');
    }
  };

  const handleUnfreezePtPackage = async (client: Client) => {
    try {
      await updateDoc(doc(db, 'clients', client.id), {
        ptPackageFrozen: false,
        ptFreezeEndDate: new Date().toISOString().slice(0, 10),
        updatedAt: new Date().toISOString(),
      });
      alert(`PT Package unfrozen for ${client.name}.`);
    } catch (err) {
      console.error('Error unfreezing PT package:', err);
    }
  };

  const handleDirectAssignMemberCoach = async (client: Client, coachId: string) => {
    const coach = coaches.find((c) => c.id === coachId);
    if (!coach) return;
    try {
      const nowIso = new Date().toISOString();
      await updateDoc(doc(db, 'clients', client.id), {
        assignedCoachId: coach.id,
        assignedTo: coach.id,
        assignedCoachName: coach.name,
        assignedCoachCustomId: (coach as any).coachId || (coach as any).customId || '',
        assignedCoachUpdatedAt: nowIso,
        trainerName: coach.name,
        coach: coach.name,
        staffAssignments: {
          coach: {
            uid: coach.id,
            staffId: coach.id,
            name: coach.name,
            staffName: coach.name,
          },
        },
        assignedByFitnessManagerAt: nowIso,
        updatedAt: nowIso,
      });
      await Promise.all([
        addDoc(collection(db, 'notifications'), {
          type: 'coach_client_assigned',
          title: `New Athlete Assigned: ${client.name}`,
          body: `${currentUser?.name || 'Fitness Manager'} assigned ${client.name} to you.`,
          recipientUid: coach.id,
          recipientId: coach.id,
          coachId: coach.id,
          coachCustomId: (coach as any).coachId || (coach as any).customId || '',
          coachName: coach.name,
          clientDocId: client.id,
          clientName: client.name,
          read: false,
          createdAt: nowIso,
        }),
        addDoc(collection(db, 'notifications'), {
          type: 'coach_assigned',
          title: `Coach Assigned: ${coach.name}`,
          body: `${coach.name} is now your personal coach! View your coach card & book your sessions.`,
          recipientId: client.id,
          clientDocId: client.id,
          coachId: coach.id,
          coachName: coach.name,
          read: false,
          createdAt: nowIso,
        }),
      ]);
      alert(`Assigned ${client.name} to trainer ${coach.name}!`);
    } catch (err) {
      console.error('Error assigning trainer to member:', err);
      alert('Failed to assign trainer.');
    }
  };

  // --- Approve / Reject Session Cancellation Requests or Delete Session ---
  const handleResolveCancelRequest = async (session: Session, approve: boolean) => {
    try {
      const nowIso = new Date().toISOString();
      await updateDoc(doc(db, 'sessions', session.id), {
        ...(approve ? { status: 'Cancelled' } : {}),
        cancellationRequest: {
          ...(session.cancellationRequest || {}),
          status: approve ? 'Approved' : 'Rejected',
          resolvedBy: currentUser?.name || 'Fitness Manager',
          resolvedAt: nowIso,
        },
        updatedAt: nowIso,
      });
    } catch (err) {
      console.error('Error resolving cancellation request:', err);
      alert('Failed to process cancellation request.');
    }
  };

  const handleDeleteSession = async (session: Session) => {
    if (!window.confirm(`Permanently delete PT session for ${session.clientName || 'Member'} on ${session.date}?`)) return;
    try {
      await deleteDoc(doc(db, 'sessions', session.id));
    } catch (err) {
      console.error('Error deleting session:', err);
      alert('Failed to delete session.');
    }
  };

  // --- Approve / Reject Workouts ---
  const handleApproveWorkout = async (collectionName: 'workoutTemplates' | 'assignedWorkouts', id: string, status: 'Approved' | 'Rejected') => {
    try {
      await updateDoc(doc(db, collectionName, id), {
        approvalStatus: status,
        approvedBy: currentUser?.name || 'Fitness Manager',
        approvedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error('Error updating workout approval:', err);
      alert('Failed to update workout approval.');
    }
  };

  const mergedTriageList = useMemo(() => {
    const list: any[] = [...assessments];
    const seenClientIds = new Set<string>(assessments.map((a) => a.clientId).filter(Boolean));

    Object.values(clientsMap).forEach((c: Client) => {
      if (seenClientIds.has(c.id)) return;
      const cAny = c as any;
      const coachId = c.assignedCoachId || cAny.staffAssignments?.coach?.uid || cAny.staffAssignments?.coach?.staffId || '';
      const coachName = c.assignedCoachName || cAny.trainerName || cAny.coach || cAny.staffAssignments?.coach?.name || cAny.staffAssignments?.coach?.staffName || '';
      const pkgs: any[] = Array.isArray(c.packages) ? c.packages : [];
      const activePtPkg = pkgs.find(
        (p) =>
          p?.status === 'Active' &&
          (/pt|private|trainer/i.test(`${p?.category || ''} ${p?.packageName || ''}`) || p?.type === 'pt' || p?.type === 'Private' || p?.hierarchy === 'Secondary')
      );
      const ptRem = Number(c.ptSessionsRemaining ?? activePtPkg?.sessionsRemaining ?? 0);
      const freePtRem = Number(cAny.freePtSessionsRemaining ?? 0);

      const isActive = c.status === 'Active' || (c as any).isActive === true;
      if (coachId || coachName || (isActive && (activePtPkg || ptRem > 3))) {
        list.push({
          id: `client-triage-${c.id}`,
          clientId: c.id,
          clientName: c.name || 'Member',
          phone: c.phone || '',
          email: c.email || '',
          membershipId: c.memberId || '',
          assignedCoachId: coachId || (coachName ? coachName : ''),
          assignedCoachName: coachName || '',
          triageStatus: coachId || coachName ? 'AssignedByFitnessManager' : 'AwaitingFitnessManager',
          createdAt: activePtPkg?.createdAt || c.startDate || c.createdAt || '',
          source: 'crm',
          freePtSessionsRemaining: freePtRem,
        });
      }
    });

    return list;
  }, [assessments, clientsMap]);

  const filteredAssessments = useMemo(() => {
    return mergedTriageList.filter((a: any) => {
      const isAssigned = Boolean((a.assignedCoachId || a.assignedCoachName) && a.triageStatus !== 'AwaitingFitnessManager');
      if (filterTab === 'unassigned' && isAssigned) return false;
      if (filterTab === 'assigned' && !isAssigned) return false;

      if (search.trim()) {
        const q = search.toLowerCase();
        const matchName = (a.clientName || '').toLowerCase().includes(q);
        const matchPhone = (a.phone || '').includes(q);
        const matchId = String(a.membershipId || '').toLowerCase().includes(q);
        const matchCoach = (a.assignedCoachName || a.preferredCoachName || '').toLowerCase().includes(q);
        if (!matchName && !matchPhone && !matchId && !matchCoach) return false;
      }
      return true;
    });
  }, [mergedTriageList, filterTab, search]);

  const unassignedCount = mergedTriageList.filter(
    (a: any) => (!a.assignedCoachId && !a.assignedCoachName) || a.triageStatus === 'AwaitingFitnessManager'
  ).length;
  const assignedCount = mergedTriageList.length - unassignedCount;

  const pendingCancelSessions = useMemo(
    () => sessions.filter((s) => s.cancellationRequest?.status === 'Pending'),
    [sessions]
  );

  // Services Revenue Only (PT, Classes/Instructors, Nutrition — NO Memberships)
  const servicesPayments = useMemo(
    () => payments.filter((p) => isPaymentInRevenueScope(p, 'services_only')),
    [payments]
  );

  const kitchenTotal = useMemo(() => {
    return juiceOrders.reduce((sum, order) => {
      const isSettled = order.status === 'Completed' || order.status === 'Ready' || order.status === 'Preparing';
      return sum + (isSettled ? (Number(order.totalAmount) || Number(order.total) || 0) : 0);
    }, 0);
  }, [juiceOrders]);

  const servicesBreakdown = useMemo(() => {
    let ptTotal = 0;
    let nutritionTotal = 0;
    let classesTotal = 0;
    servicesPayments.forEach((p: any) => {
      const amt = Number(p.amount) || 0;
      const text = `${p.category || ''} ${p.packageName || ''} ${p.type || ''} ${p.notes || ''}`.toLowerCase();
      if (/nutrition|diet|inbody/i.test(text)) {
        nutritionTotal += amt;
      } else if (/class|instructor|group|sgf|mma|boxing|yoga|spinning/i.test(text)) {
        classesTotal += amt;
      } else {
        ptTotal += amt;
      }
    });
    return {
      ptTotal,
      nutritionTotal,
      classesTotal,
      kitchenTotal,
      grandTotal: ptTotal + nutritionTotal + classesTotal + kitchenTotal,
    };
  }, [servicesPayments, kitchenTotal]);

  const assessmentConversion = useMemo(() => {
    const total = assessments.length;
    if (total === 0) return { total: 0, completed: 0, converted: 0, ratePct: 0 };

    const evaluated = assessments.filter(
      (a) => a.status === 'Completed' || a.status === 'Scheduled' || a.status === 'Contacted'
    );

    let convertedCount = 0;
    assessments.forEach((a) => {
      const client = a.clientId ? clientsMap[a.clientId] : null;
      if (!client) return;
      const pkgs: any[] = Array.isArray(client.packages) ? client.packages : [];
      const hasPaidPt =
        pkgs.some(
          (p) =>
            (p?.status === 'Active' || p?.status === 'Completed') &&
            (/pt|private|trainer/i.test(`${p?.category || ''} ${p?.packageName || ''}`) || p?.type === 'pt') &&
            (Number(p?.price) > 0 || Number(p?.sessionsTotal) > 0)
        ) ||
        (typeof client.ptSessionsRemaining === 'number' && client.ptSessionsRemaining > 0);

      if (hasPaidPt) {
        convertedCount++;
      }
    });

    const baseCount = evaluated.length > 0 ? evaluated.length : total;
    const ratePct = baseCount > 0 ? Math.round((convertedCount / baseCount) * 100) : 0;
    return {
      total,
      completed: evaluated.length,
      converted: convertedCount,
      ratePct,
    };
  }, [assessments, clientsMap]);

  const ptBurnRate = useMemo(() => {
    const nowMs = Date.now();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;

    let past7Days = 0;
    let prior7Days = 0;

    sessions.forEach((s) => {
      const isAttended = s.status === 'Attended' || s.status === 'Completed';
      if (!isAttended) return;

      const dateStr = s.date || (s as any).scheduledDate || (s as any).createdAt;
      if (!dateStr) return;
      const timeMs = new Date(dateStr).getTime();
      if (isNaN(timeMs)) return;

      const ageMs = nowMs - timeMs;
      if (ageMs >= 0 && ageMs <= sevenDaysMs) {
        past7Days++;
      } else if (ageMs > sevenDaysMs && ageMs <= fourteenDaysMs) {
        prior7Days++;
      }
    });

    const diff = past7Days - prior7Days;
    const trendPct = prior7Days > 0 ? Math.round((diff / prior7Days) * 100) : (past7Days > 0 ? 100 : 0);

    return {
      past7Days,
      prior7Days,
      trendPct,
    };
  }, [sessions]);

  const searchedMembers = useMemo(() => {
    const all = Object.values(clientsMap);
    if (!memberSearch.trim()) return all.slice(0, 15);
    const q = memberSearch.toLowerCase();
    return all
      .filter(
        (c) =>
          (c.name || '').toLowerCase().includes(q) ||
          (c.phone || '').includes(q) ||
          String(c.memberId || '').toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [clientsMap, memberSearch]);

  const selectedMember = selectedMemberId ? clientsMap[selectedMemberId] : null;

  if (loading) {
    return (
      <div className="flex items-center justify-center h-48">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-in fade-in duration-300">
      {/* Header Banner */}
      <Card className="border-2 border-primary/25 bg-gradient-to-br from-primary/10 via-card to-card shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge className="bg-primary text-primary-foreground text-[10px] font-extrabold uppercase tracking-wider">
              {clubLabel} • Fitness Manager Command Suite
            </Badge>
            <div className="flex items-center gap-2 text-xs font-bold">
              <Badge variant="outline" className="border-amber-500/40 text-amber-600 dark:text-amber-400">
                {unassignedCount} Awaiting Coach Assignment
              </Badge>
              {pendingCancelSessions.length > 0 && (
                <Badge className="bg-red-500 text-white">
                  {pendingCancelSessions.length} Session Cancel Requests
                </Badge>
              )}
            </div>
          </div>
          <CardTitle className="text-xl font-extrabold flex items-center gap-2 mt-2">
            <UserCheck className="h-5 w-5 text-primary" />
            Fitness Manager Operations &amp; Approvals
          </CardTitle>
          <CardDescription className="text-xs leading-relaxed">
            Distribute clients to trainers, manage trainer targets/salaries/commissions, freeze PT packages, add/deduct/reset PT sessions, approve coach session cancellations &amp; workouts, and monitor Services financials (PT, Classes, Nutrition &amp; Earth&apos;s Kitchen).
          </CardDescription>
        </CardHeader>
      </Card>

      {/* High-Level Fitness & Performance Executive KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="border bg-card/60 shadow-sm">
          <CardContent className="p-3.5">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-[10px] font-bold uppercase tracking-wider">Assessment &rarr; Paid PT</span>
              <TrendingUp className="h-4 w-4 text-emerald-500" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
                {assessmentConversion.ratePct}%
              </span>
              <span className="text-[10px] text-muted-foreground font-semibold">
                ({assessmentConversion.converted} of {assessmentConversion.completed})
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">Assessed members enrolled in paid PT</p>
          </CardContent>
        </Card>

        <Card className="border bg-card/60 shadow-sm">
          <CardContent className="p-3.5">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-[10px] font-bold uppercase tracking-wider">Weekly PT Burn Rate</span>
              <Flame className="h-4 w-4 text-primary" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-black text-primary">
                {ptBurnRate.past7Days}
              </span>
              <span className="text-[10px] text-muted-foreground font-semibold">
                sessions / 7d
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">
              {ptBurnRate.trendPct >= 0 ? `+${ptBurnRate.trendPct}%` : `${ptBurnRate.trendPct}%`} vs prior 7 days ({ptBurnRate.prior7Days})
            </p>
          </CardContent>
        </Card>

        <Card className="border bg-card/60 shadow-sm">
          <CardContent className="p-3.5">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-[10px] font-bold uppercase tracking-wider">Services Revenue</span>
              <DollarSign className="h-4 w-4 text-emerald-500" />
            </div>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-2xl font-black text-foreground">
                {currency} {Math.round(servicesBreakdown.grandTotal).toLocaleString()}
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">PT, Classes, Nutrition &amp; EK Kitchen</p>
          </CardContent>
        </Card>

        <Card className="border bg-card/60 shadow-sm">
          <CardContent className="p-3.5">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-[10px] font-bold uppercase tracking-wider">Triage Queue</span>
              <Activity className="h-4 w-4 text-amber-500" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-black text-amber-600 dark:text-amber-400">
                {unassignedCount}
              </span>
              <span className="text-[10px] text-muted-foreground font-semibold">
                awaiting coach
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">{assignedCount} assigned active intakes</p>
          </CardContent>
        </Card>
      </div>

      {/* Command Suite Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b pb-3">
        {(
          isStudioMgrOnly
            ? [
                { id: 'group_classes', label: 'Group Classes & Studio Ops', icon: <Calendar className="h-3.5 w-3.5" /> },
                { id: 'feedback', label: `Confidential Class Feedback (${feedbackRecords.length})`, icon: <Star className="h-3.5 w-3.5" /> },
              ]
            : [
                { id: 'roster', label: `Coaches & Members (${coaches.length})`, icon: <Users className="h-3.5 w-3.5" /> },
                { id: 'triage', label: `Client Distribution (${unassignedCount})`, icon: <UserCheck className="h-3.5 w-3.5" /> },
                { id: 'group_classes', label: 'Group Classes & Schedule', icon: <Calendar className="h-3.5 w-3.5" /> },
                { id: 'trainers', label: `Trainers, Targets & KPI (${coaches.length})`, icon: <Target className="h-3.5 w-3.5" /> },
                { id: 'pt_controls', label: 'PT Freeze & Session (+/-) Controls', icon: <Snowflake className="h-3.5 w-3.5" /> },
                { id: 'session_approvals', label: `Session Cancellations (${pendingCancelSessions.length})`, icon: <Clock className="h-3.5 w-3.5" /> },
                { id: 'workouts', label: 'Approve Workouts', icon: <FileCheck className="h-3.5 w-3.5" /> },
                { id: 'feedback', label: `Confidential Feedback (${feedbackRecords.length})`, icon: <Star className="h-3.5 w-3.5" /> },
                { id: 'services_revenue', label: 'Services Revenue (PT / Classes / Nutrition / Kitchen)', icon: <DollarSign className="h-3.5 w-3.5" /> },
              ] as const
        ).map((tab) => (
          <Button
            key={tab.id}
            size="sm"
            variant={commandTab === tab.id ? 'default' : 'outline'}
            onClick={() => setCommandTab(tab.id as FMCommandTab)}
            className="text-xs font-bold gap-1.5 rounded-xl"
          >
            {tab.icon}
            {tab.label}
          </Button>
        ))}
      </div>

      {/* TAB 1A: COACHES & MEMBERS DUMBPROOF ROSTER + SCHEDULER */}
      {commandTab === 'roster' && (
        <div className="space-y-4">
          <Card className="border-2 border-emerald-500/30 bg-emerald-500/5">
            <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-black flex items-center gap-2">
                  <Users className="h-5 w-5 text-emerald-500" />
                  1-Tap Coach Roster &amp; Client Scheduling
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Pick any coach below, tap <strong>+ Add Members</strong> to assign their clients in bulk, then tap <strong>Schedule Clients</strong> to book sessions.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
                <div className="relative w-full sm:w-64">
                  <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    value={rosterSearch}
                    onChange={(e) => setRosterSearch(e.target.value)}
                    placeholder="Search coach by name or ID..."
                    className="pl-9 h-10 text-xs rounded-xl bg-background"
                  />
                </div>
                {canManageCoaches && (
                  <Button
                    type="button"
                    onClick={() => setAddCoachModalOpen(true)}
                    className="h-10 px-4 text-xs font-black gap-1.5 rounded-xl bg-primary text-primary-foreground shrink-0"
                  >
                    <UserPlus className="h-4 w-4" />
                    + Add Coach
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {coaches
              .filter((c) => {
                const q = rosterSearch.trim().toLowerCase();
                if (!q) return true;
                return `${c.name} ${c.coachId || ''} ${c.email || ''} ${c.phone || ''}`.toLowerCase().includes(q);
              })
              .map((coach: any) => {
                const coachRef: CoachTargetRef = {
                  id: coach.id,
                  userId: coach.userId || coach.id,
                  coachDocId: coach.coachDocId,
                  coachId: coach.coachId,
                  name: coach.name,
                  email: coach.email,
                  phone: coach.phone,
                };
                const allClients = Object.values(clientsMap);
                const rosterClients = allClients.filter((cl) => clientBelongsToCoach(cl, coachRef));
                const upcomingCount = sessions.filter((s: any) => {
                  const sid = String(s.coachId || s.trainerId || '');
                  const sname = String(s.coachName || '').trim().toLowerCase();
                  const today = new Date().toISOString().slice(0, 10);
                  return (
                    (sid === coach.id || sid === coach.coachDocId || sname === coach.name.trim().toLowerCase()) &&
                    String(s.date || '') >= today &&
                    s.status !== 'Cancelled'
                  );
                }).length;

                return (
                  <Card key={coach.id} className="border bg-card hover:border-primary/40 transition-colors">
                    <CardContent className="p-4 space-y-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="font-black text-base truncate">{coach.name}</h4>
                            {coach.coachId && /^COACH-\d+$/i.test(coach.coachId) && (
                              <Badge variant="outline" className="font-mono text-[10px]">
                                {coach.coachId}
                              </Badge>
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                            {coach.email || coach.phone || 'Coach Profile'}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            <Badge variant="secondary" className="text-[10px] font-bold">
                              {coach.jobTitle || coach.specialty || 'Personal Trainer'}
                            </Badge>
                            {coach.active === false && (
                              <Badge variant="destructive" className="text-[10px] font-bold">
                                Inactive
                              </Badge>
                            )}
                            {coach.portalLoginInitialized ? (
                              <Badge variant="outline" className="text-[10px] font-bold border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
                                <ShieldCheck className="h-3 w-3 mr-1" /> Portal Login Ready
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-[10px] font-bold border-amber-500/40 text-amber-600 dark:text-amber-400">
                                <KeyRound className="h-3 w-3 mr-1" /> Portal Not Initialized
                              </Badge>
                            )}
                          </div>
                        </div>
                        <Badge className="bg-primary/15 text-primary border-primary/30 text-xs font-extrabold shrink-0">
                          {rosterClients.length} Members
                        </Badge>
                      </div>

                      {rosterClients.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {rosterClients.slice(0, 4).map((m) => (
                            <Badge key={m.id} variant="secondary" className="text-[10px] font-semibold">
                              {m.name}
                            </Badge>
                          ))}
                          {rosterClients.length > 4 && (
                            <Badge variant="outline" className="text-[10px]">
                              +{rosterClients.length - 4} more
                            </Badge>
                          )}
                        </div>
                      ) : (
                        <p className="text-[11px] text-muted-foreground italic">
                          No members assigned yet — tap below to add.
                        </p>
                      )}

                      <div className="space-y-2 pt-1">
                        <div className="grid grid-cols-2 gap-2">
                          <Button
                            type="button"
                            disabled={!canAssignMembers}
                            onClick={() => {
                              setRosterInitialTab('assign');
                              setRosterCoachModal(coachRef);
                            }}
                            className="h-11 text-xs font-black gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white"
                          >
                            <UserPlus className="h-4 w-4" />
                            + Add Members
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                              setRosterInitialTab('schedule');
                              setRosterCoachModal(coachRef);
                            }}
                            className="h-11 text-xs font-black gap-1.5 rounded-xl border-primary/40 text-primary hover:bg-primary/10"
                          >
                            <Calendar className="h-4 w-4" />
                            Schedule ({upcomingCount})
                          </Button>
                        </div>
                        {(canInitCoachLogin || canManageCoaches) && (
                          <div className={`grid gap-2 ${canInitCoachLogin && canManageCoaches ? 'grid-cols-2' : 'grid-cols-1'}`}>
                            {canInitCoachLogin && (
                              <Button
                                type="button"
                                size="sm"
                                variant={coach.portalLoginInitialized ? 'outline' : 'secondary'}
                                disabled={initializingCoachId === coach.id}
                                onClick={() => void initializeCoachPortalAccount(coach)}
                                className="h-9 text-xs font-bold gap-1.5 rounded-xl"
                              >
                                <KeyRound className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">
                                  {initializingCoachId === coach.id
                                    ? 'Initializing...'
                                    : coach.portalLoginInitialized
                                    ? 'Re-Init Login'
                                    : 'Init Portal Login'}
                                </span>
                              </Button>
                            )}
                            {canManageCoaches && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => openEditCoachModal(coach)}
                                className="h-9 text-xs font-bold gap-1.5 rounded-xl"
                              >
                                <Pencil className="h-3.5 w-3.5 shrink-0" />
                                Edit Role
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
          </div>
        </div>
      )}

      {/* TAB 1B: GROUP CLASSES & SCHEDULE MANAGER */}
      {commandTab === 'group_classes' && (
        <div className="space-y-4">
          <ClassManager />
        </div>
      )}

      {/* TAB 1: CLIENT DISTRIBUTION & ASSESSMENT TRIAGE */}
      {commandTab === 'triage' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 bg-muted/60 p-1 rounded-xl border w-full sm:w-auto max-w-full overflow-x-auto no-scrollbar">
              <button
                type="button"
                data-pill="true"
                onClick={() => setFilterTab('unassigned')}
                className={`flex-[1_0_auto] sm:flex-none whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                  filterTab === 'unassigned'
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Clock className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                Needs Assignment ({unassignedCount})
              </button>
              <button
                type="button"
                data-pill="true"
                onClick={() => setFilterTab('assigned')}
                className={`flex-[1_0_auto] sm:flex-none whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                  filterTab === 'assigned'
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                Assigned ({assignedCount})
              </button>
              <button
                type="button"
                data-pill="true"
                onClick={() => setFilterTab('all')}
                className={`flex-[1_0_auto] sm:flex-none whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  filterTab === 'all'
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                All ({mergedTriageList.length})
              </button>
            </div>

            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-9 h-9 text-xs"
                placeholder="Search member name, ID, phone, or coach..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          {filteredAssessments.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center justify-center py-14 text-muted-foreground gap-2">
                <ClipboardList className="h-10 w-10 opacity-25" />
                <p className="text-sm font-semibold">No PT Assessment requests in this view.</p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-3.5">
              {filteredAssessments.map((assessment: any) => {
                const entitlement = getClientEntitlementInfo(assessment);
                const isAssigned = Boolean(
                  assessment.assignedCoachId && assessment.triageStatus !== 'AwaitingFitnessManager'
                );
                const currentSelectedCoach =
                  selectedCoachByAssessment[assessment.id] ??
                  assessment.assignedCoachId ??
                  assessment.preferredCoachId ??
                  '';
                const cleanPhone = String(assessment.phone || '').replace(/[^0-9]/g, '');

                return (
                  <Card
                    key={assessment.id}
                    className={`border transition-all shadow-xs ${
                      isAssigned ? 'bg-card/60' : 'border-l-4 border-l-amber-500 bg-card'
                    }`}
                  >
                    <CardContent className="p-4 space-y-3.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-extrabold text-base">{assessment.clientName}</span>
                            {assessment.source === 'website' && (
                              <Badge variant="outline" className="text-[11px] bg-blue-500/10 text-blue-600 border-blue-500/30 gap-1">
                                <Globe className="h-3 w-3" /> Website
                              </Badge>
                            )}
                            {assessment.membershipId && (
                              <Badge variant="outline" className="font-mono text-[11px]">
                                ID: {assessment.membershipId}
                              </Badge>
                            )}
                            <Badge variant="outline" className={`text-[11px] font-bold ${entitlement.badgeClass}`}>
                              <Dumbbell className="h-3 w-3 mr-1" />
                              {entitlement.label}
                            </Badge>
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                            {assessment.phone && (
                              <span className="flex items-center gap-1">
                                <Phone className="h-3 w-3" />
                                {assessment.phone}
                                {cleanPhone && (
                                  <a
                                    href={`https://wa.me/${cleanPhone}`}
                                    target="whatsapp_crm"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      openWhatsAppChat({ phone: cleanPhone });
                                    }}
                                    className="text-emerald-600 dark:text-emerald-400 font-bold hover:underline ml-1"
                                  >
                                    WhatsApp ↗
                                  </a>
                                )}
                              </span>
                            )}
                            {assessment.email && (
                              <span className="flex items-center gap-1">
                                <Mail className="h-3 w-3" />
                                {assessment.email}
                              </span>
                            )}
                            <span>
                              Requested: {safeFormatDate(assessment.createdAt, 'dd MMM yyyy HH:mm', 'Recently')}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {assessment.hasCoachPreference && (
                            <Badge variant="outline" className="border-primary/40 bg-primary/5 text-primary text-xs font-bold">
                              <Award className="h-3 w-3 mr-1" />
                              Preferred: {assessment.preferredCoachName || assessment.coachName}
                            </Badge>
                          )}
                          <Badge
                            variant={isAssigned ? 'default' : 'outline'}
                            className={
                              isAssigned
                                ? 'bg-emerald-600 text-white text-xs'
                                : 'border-amber-500/50 text-amber-600 dark:text-amber-400 text-xs font-bold'
                            }
                          >
                            {isAssigned ? `Assigned: ${assessment.assignedCoachName}` : 'Unassigned'}
                          </Badge>
                        </div>
                      </div>

                      <div className="pt-2 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="text-[11px] text-muted-foreground">
                          Assign or redistribute this client to any trainer on your team.
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Select
                            value={currentSelectedCoach}
                            onValueChange={(val) =>
                              setSelectedCoachByAssessment((prev) => ({
                                ...prev,
                                [assessment.id]: val || '',
                              }))
                            }
                          >
                            <SelectTrigger className="w-52 h-8 text-xs bg-background">
                              <SelectValue placeholder="Assign to Coach..." />
                            </SelectTrigger>
                            <SelectContent>
                              {coaches.map((c) => (
                                <SelectItem key={c.id} value={c.id}>
                                  {c.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>

                          <Button
                            size="sm"
                            disabled={assigningId === assessment.id || !currentSelectedCoach}
                            onClick={() => handleAssignCoach(assessment)}
                            className="h-8 text-xs font-bold gap-1.5"
                          >
                            <UserCheck className="h-3.5 w-3.5" />
                            {assigningId === assessment.id
                              ? 'Assigning...'
                              : isAssigned
                              ? 'Reassign Coach'
                              : 'Assign to Coach'}
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: TRAINERS, TARGETS, SALARIES & COMMISSIONS */}
      {commandTab === 'trainers' && (
        <div className="space-y-6">
          <Card className="border border-cyan-500/30 bg-cyan-500/5">
            <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">
                    Minimum Athletes KPI &amp; 3-Month Commission Rule
                  </span>
                  {kpiPolicy.lowSeasonExempt && (
                    <Badge className="bg-cyan-500 text-zinc-950 text-[10px] font-bold">
                      LOW-SEASON EXEMPT ACTIVE
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  Month 1 below min = Grace &bull; Month 2 = Warning &bull; Month 3+ = Commission step-down (&minus;{kpiPolicy.penaltyStepPercent}%). Enable Summer / Low-Season Exemption to pause penalties club-wide.
                </p>
              </div>
              <div className="flex flex-wrap items-end gap-2.5 shrink-0">
                <label className="flex items-center gap-2 h-8 px-3 rounded-lg border bg-card cursor-pointer text-xs font-bold">
                  <input
                    type="checkbox"
                    checked={kpiPolicy.lowSeasonExempt}
                    onChange={(e) => setKpiPolicy((p) => ({ ...p, lowSeasonExempt: e.target.checked }))}
                  />
                  <span>Summer / Low-Season Exempt</span>
                </label>
                <div>
                  <Label className="text-[10px] text-muted-foreground">Step-Down %</Label>
                  <Input
                    type="number"
                    min={0}
                    max={50}
                    value={kpiPolicy.penaltyStepPercent}
                    onChange={(e) => setKpiPolicy((p) => ({ ...p, penaltyStepPercent: Number(e.target.value) || 0 }))}
                    className="h-8 w-20 text-xs"
                  />
                </div>
                <Button size="sm" variant="outline" disabled={savingKpiPolicy} onClick={handleSaveKpiPolicy} className="h-8 text-xs font-bold">
                  {savingKpiPolicy ? 'Saving...' : 'Save Policy'}
                </Button>
                <Button size="sm" onClick={handleRunMonthlyKpiCheck} className="h-8 text-xs font-bold bg-cyan-600 hover:bg-cyan-700 text-white">
                  Run Monthly KPI Check
                </Button>
              </div>
            </CardContent>
          </Card>
          <Card className="border bg-card">
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-bold flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-primary" /> Add New Trainer / Coach
              </CardTitle>
              <CardDescription className="text-xs">
                Create a trainer profile and configure their initial monthly target, base salary, and commission percentage.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreateTrainer} className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
                <div className="space-y-1">
                  <Label className="text-[11px] font-bold">Trainer Name *</Label>
                  <Input
                    value={newTrainerName}
                    onChange={(e) => setNewTrainerName(e.target.value)}
                    placeholder="Coach Name"
                    className="h-8 text-xs"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-bold">Email (auto if empty)</Label>
                  <Input
                    type="email"
                    value={newTrainerEmail}
                    onChange={(e) => setNewTrainerEmail(e.target.value)}
                    placeholder="Auto-generated if empty"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-bold">Phone</Label>
                  <Input
                    value={newTrainerPhone}
                    onChange={(e) => setNewTrainerPhone(e.target.value)}
                    placeholder="010..."
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-bold">Monthly Target ({currency})</Label>
                  <Input
                    type="number"
                    value={newTrainerTarget}
                    onChange={(e) => setNewTrainerTarget(e.target.value)}
                    placeholder="50000"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-bold">Base Salary ({currency})</Label>
                  <Input
                    type="number"
                    value={newTrainerSalary}
                    onChange={(e) => setNewTrainerSalary(e.target.value)}
                    placeholder="8000"
                    className="h-8 text-xs"
                  />
                </div>
                <Button type="submit" size="sm" disabled={creatingTrainer} className="h-8 text-xs font-bold gap-1">
                  <Plus className="h-3.5 w-3.5" />
                  {creatingTrainer ? 'Adding...' : 'Add Trainer'}
                </Button>
              </form>
            </CardContent>
          </Card>

          <div className="grid gap-3">
            {coaches.map((coach) => {
              const edit = coachEdits[coach.id] || {
                target: '0',
                baseSalary: '0',
                commissionPct: '15',
                minAthletesTarget: '',
                kpiConsecutiveLowMonths: '0',
                commissionApproved: false,
              };
              const activeAthletes = getActiveAthleteCountForCoach(coach);
              const posLower = String((coach as any).jobTitle || (coach as any).trainerType || 'Full-Time Trainer').toLowerCase();
              const tierKey = posLower.includes('part')
                ? 'Part-Time Trainer'
                : posLower.includes('senior')
                ? 'Senior Trainer'
                : posLower.includes('head') || posLower.includes('zone')
                ? 'Zone Head'
                : posLower.includes('junior')
                ? 'Junior Trainer'
                : 'Full-Time Trainer';
              const minAthletesReq = edit.minAthletesTarget && edit.minAthletesTarget.trim() !== ''
                ? Number(edit.minAthletesTarget)
                : Number((coach as any).minAthletesTarget ?? COACH_POSITION_MIN_ATHLETES[tierKey]);
              const kpiEval = evaluateCoachMinAthleteKpi({
                minAthletes: minAthletesReq,
                activeAthletesCount: activeAthletes,
                consecutiveLowMonths: Number(edit.kpiConsecutiveLowMonths || 0),
                baseCommissionPct: Number(edit.commissionPct || 15),
                penaltyStepPct: kpiPolicy.penaltyStepPercent,
                isLowSeason: kpiPolicy.lowSeasonExempt,
              });
              return (
                <Card key={coach.id} className="border bg-card">
                  <CardContent className="p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-sm">{coach.name}</span>
                        <Badge variant="outline" className="text-[10px] font-mono">
                          {coach.email || coach.id}
                        </Badge>
                        <Badge variant="secondary" className="text-[10px] font-bold">
                          {activeAthletes} / {minAthletesReq} Athletes
                        </Badge>
                        {kpiEval.status === 'low_season_exempt' ? (
                          <Badge className="bg-cyan-500/15 text-cyan-600 border-cyan-500/30 text-[10px]">Low-Season Exempt</Badge>
                        ) : kpiEval.penaltyAppliedPct > 0 ? (
                          <Badge className="bg-rose-500/15 text-rose-600 border-rose-500/30 text-[10px]">
                            {kpiEval.label} ({kpiEval.effectiveCommissionPct}%)
                          </Badge>
                        ) : kpiEval.status === 'month2_warning' ? (
                          <Badge className="bg-amber-500/15 text-amber-600 border-amber-500/30 text-[10px]">Month 2 Warning</Badge>
                        ) : kpiEval.status === 'month1_grace' ? (
                          <Badge variant="outline" className="border-amber-500/40 text-amber-600 text-[10px]">Month 1 Grace</Badge>
                        ) : (
                          <Badge className="bg-emerald-500/15 text-emerald-600 border-emerald-500/30 text-[10px]">KPI Met</Badge>
                        )}
                        {edit.commissionApproved && (
                          <Badge className="bg-emerald-500/20 text-emerald-500 border-emerald-500/30 text-[10px]">
                            ✓ Commission &amp; Salary Approved
                          </Badge>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end">
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Min Athletes</Label>
                        <Input
                          type="number"
                          placeholder={String(minAthletesReq)}
                          className="h-8 text-xs"
                          value={edit.minAthletesTarget ?? ''}
                          onChange={(e) =>
                            setCoachEdits((prev) => ({
                              ...prev,
                              [coach.id]: { ...edit, minAthletesTarget: e.target.value },
                            }))
                          }
                        />
                      </div>
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Low Months</Label>
                        <Input
                          type="number"
                          min={0}
                          className="h-8 text-xs"
                          value={edit.kpiConsecutiveLowMonths ?? '0'}
                          onChange={(e) =>
                            setCoachEdits((prev) => ({
                              ...prev,
                              [coach.id]: { ...edit, kpiConsecutiveLowMonths: e.target.value },
                            }))
                          }
                        />
                      </div>
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Target ({currency})</Label>
                        <Input
                          type="number"
                          className="h-8 text-xs"
                          value={edit.target}
                          onChange={(e) =>
                            setCoachEdits((prev) => ({
                              ...prev,
                              [coach.id]: { ...edit, target: e.target.value },
                            }))
                          }
                        />
                      </div>
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Base Salary ({currency})</Label>
                        <Input
                          type="number"
                          className="h-8 text-xs"
                          value={edit.baseSalary}
                          onChange={(e) =>
                            setCoachEdits((prev) => ({
                              ...prev,
                              [coach.id]: { ...edit, baseSalary: e.target.value },
                            }))
                          }
                        />
                      </div>
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Commission (%)</Label>
                        <Input
                          type="number"
                          className="h-8 text-xs"
                          value={edit.commissionPct}
                          onChange={(e) =>
                            setCoachEdits((prev) => ({
                              ...prev,
                              [coach.id]: { ...edit, commissionPct: e.target.value },
                            }))
                          }
                        />
                      </div>
                      <div className="flex gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setRosterInitialTab('assign');
                            setRosterCoachModal({
                              id: coach.id,
                              userId: (coach as any).userId || coach.id,
                              coachDocId: (coach as any).coachDocId,
                              coachId: coach.coachId,
                              name: coach.name,
                              email: coach.email,
                              phone: coach.phone,
                            });
                          }}
                          className="h-8 text-xs font-bold gap-1"
                        >
                          <Users className="h-3.5 w-3.5" />
                          Members
                        </Button>
                        <Button
                          size="sm"
                          disabled={savingCoachId === coach.id}
                          onClick={() => handleSaveTrainerFinancials(coach, true)}
                          className="h-8 text-xs font-bold gap-1 flex-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Save &amp; Approve
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: PT PACKAGE FREEZE & SESSION (+/- / RESET) CONTROLS */}
      {commandTab === 'pt_controls' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="border lg:col-span-1">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-bold">Select Member</CardTitle>
              <CardDescription className="text-xs">
                Search any member to distribute to a trainer, freeze PT package, or add/remove/reset PT sessions.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-2.5" />
                <Input
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder="Name, phone, or Member ID..."
                  className="pl-9 h-8 text-xs"
                />
              </div>
              <div className="max-h-96 overflow-y-auto divide-y border rounded-xl">
                {searchedMembers.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSelectedMemberId(m.id);
                      setSelectedCoachForMember((m as any).assignedCoachId || '');
                    }}
                    className={`w-full text-left p-2.5 text-xs flex items-center justify-between transition-colors ${
                      selectedMemberId === m.id ? 'bg-primary/10 font-bold text-primary' : 'hover:bg-muted/50'
                    }`}
                  >
                    <div>
                      <p className="font-bold">{m.name}</p>
                      <p className="text-[10px] text-muted-foreground">
                        ID: {m.memberId || 'N/A'} • {m.phone}
                      </p>
                    </div>
                    <Badge variant="outline" className="text-[10px]">
                      {Number(m.ptSessionsRemaining ?? m.sessionsRemaining ?? 0)} PT
                    </Badge>
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card className="border lg:col-span-2">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-bold">
                {selectedMember ? `PT Controls: ${selectedMember.name}` : 'Select a Member from the left list'}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {!selectedMember ? (
                <p className="text-xs text-muted-foreground py-12 text-center">
                  Choose a member to manage their PT sessions, trainer assignment, or PT package freeze.
                </p>
              ) : (
                <div className="space-y-6">
                  {/* Session Balance (+ / - / Reset) */}
                  <div className="p-4 rounded-xl border bg-muted/20 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <p className="text-xs font-bold uppercase text-muted-foreground">Current PT Session Balance</p>
                      <p className="text-3xl font-black text-primary mt-1">
                        {Number(selectedMember.ptSessionsRemaining ?? selectedMember.sessionsRemaining ?? 0)} Sessions
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Assigned Coach: <strong>{(selectedMember as any).assignedCoachName || 'Unassigned'}</strong>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        onClick={() => handleAdjustMemberPtSessions(selectedMember, 'add')}
                        className="h-9 text-xs font-bold gap-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add Session (+1)
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleAdjustMemberPtSessions(selectedMember, 'deduct')}
                        className="h-9 text-xs font-bold gap-1 border-amber-500/40 text-amber-500"
                      >
                        <Minus className="h-3.5 w-3.5" /> Deduct Session (-1)
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleAdjustMemberPtSessions(selectedMember, 'reset')}
                        className="h-9 text-xs font-bold gap-1 border-red-500/40 text-red-500"
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Reset Old Sessions (0)
                      </Button>
                    </div>
                  </div>

                  {/* Distribute / Assign Member to Trainer */}
                  <div className="p-4 rounded-xl border space-y-2">
                    <Label className="text-xs font-bold">Distribute / Assign Client to Trainer</Label>
                    <div className="flex items-center gap-2">
                      <Select value={selectedCoachForMember} onValueChange={(v) => setSelectedCoachForMember(v || '')}>
                        <SelectTrigger className="h-9 text-xs flex-1">
                          <SelectValue placeholder="Choose Trainer..." />
                        </SelectTrigger>
                        <SelectContent>
                          {coaches.map((c) => (
                            <SelectItem key={c.id} value={c.id}>
                              {c.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button
                        size="sm"
                        disabled={!selectedCoachForMember}
                        onClick={() => handleDirectAssignMemberCoach(selectedMember, selectedCoachForMember)}
                        className="h-9 text-xs font-bold"
                      >
                        Assign Trainer
                      </Button>
                    </div>
                  </div>

                  {/* PT Package Freeze */}
                  <div className="p-4 rounded-xl border border-cyan-500/30 bg-cyan-500/5 space-y-3">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-bold flex items-center gap-1.5 text-cyan-500">
                        <Snowflake className="h-4 w-4" /> Freeze PT Package
                      </Label>
                      {(selectedMember as any).ptPackageFrozen && (
                        <Badge className="bg-cyan-500 text-black text-[10px] font-bold">
                          Frozen until {(selectedMember as any).ptFreezeEndDate}
                        </Badge>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Start Date (Future Only)</Label>
                        <Input
                          type="date"
                          min={new Date().toISOString().slice(0, 10)}
                          value={ptFreezeStartDate}
                          onChange={(e) => setPtFreezeStartDate(e.target.value)}
                          className="h-8 text-xs"
                        />
                      </div>
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Freeze Duration (Days)</Label>
                        <Input
                          type="number"
                          value={ptFreezeDays}
                          onChange={(e) => setPtFreezeDays(e.target.value)}
                          className="h-8 text-xs"
                        />
                      </div>
                      <div>
                        <Label className="text-[10px]">Reason</Label>
                        <Input
                          value={ptFreezeReason}
                          onChange={(e) => setPtFreezeReason(e.target.value)}
                          placeholder="Travel / Injury / Request..."
                          className="h-8 text-xs"
                        />
                      </div>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          onClick={() => handleFreezePtPackage(selectedMember)}
                          className="h-8 text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-black flex-1"
                        >
                          Freeze PT
                        </Button>
                        {(selectedMember as any).ptPackageFrozen && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleUnfreezePtPackage(selectedMember)}
                            className="h-8 text-xs font-bold"
                          >
                            Unfreeze
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 4: SESSION CANCELLATION APPROVALS & SESSION DELETION */}
      {commandTab === 'session_approvals' && (
        <div className="space-y-4">
          <Card className="border">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-bold">
                Coach Session Cancellation Requests &amp; All PT Sessions
              </CardTitle>
              <CardDescription className="text-xs">
                Regular coaches cannot cancel a PT session on their own. Approve or decline their cancellation requests here, or delete any session directly.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {sessions.slice(0, 40).map((s) => {
                const isPendingCancel = s.cancellationRequest?.status === 'Pending';
                return (
                  <div
                    key={s.id}
                    className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      isPendingCancel ? 'border-amber-500 bg-amber-500/10' : 'bg-card'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm">{s.clientName || 'Member'}</span>
                        <Badge variant="outline" className="text-[10px]">
                          Coach: {(s as any).coachName || s.coachId}
                        </Badge>
                        <Badge variant="secondary" className="text-[10px]">
                          {s.status}
                        </Badge>
                        {isPendingCancel && (
                          <Badge className="bg-amber-500 text-black text-[10px] font-bold">
                            Cancel Requested: {s.cancellationRequest?.reason}
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {s.date} • {s.startTime} {s.endTime ? `- ${s.endTime}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {isPendingCancel && (
                        <>
                          <Button
                            size="sm"
                            onClick={() => handleResolveCancelRequest(s, true)}
                            className="h-8 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                          >
                            Approve Cancel
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleResolveCancelRequest(s, false)}
                            className="h-8 text-xs font-bold"
                          >
                            Reject
                          </Button>
                        </>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleDeleteSession(s)}
                        className="h-8 text-xs text-red-500 hover:bg-red-500/10 gap-1"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete Session
                      </Button>
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 5: WORKOUT APPROVALS */}
      {commandTab === 'workouts' && (
        <div className="space-y-4">
          <Card className="border">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-bold">Trainer Workouts &amp; Templates Approval Queue</CardTitle>
              <CardDescription className="text-xs">
                Review and approve workouts created or assigned by trainers.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {[
                ...assignedWorkouts.map((w) => ({ ...w, _col: 'assignedWorkouts' as const })),
                ...workoutTemplates.map((w) => ({ ...w, _col: 'workoutTemplates' as const })),
              ].length === 0 ? (
                <p className="text-xs text-muted-foreground py-8 text-center">No workouts found.</p>
              ) : (
                [
                  ...assignedWorkouts.map((w) => ({ ...w, _col: 'assignedWorkouts' as const })),
                  ...workoutTemplates.map((w) => ({ ...w, _col: 'workoutTemplates' as const })),
                ].map((item) => (
                  <div
                    key={`${item._col}-${item.id}`}
                    className="p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm">{item.name || item.title || 'Workout Plan'}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {item._col === 'assignedWorkouts' ? `Assigned to ${item.clientName || 'Member'}` : 'Template'}
                        </Badge>
                        <Badge
                          className={`text-[10px] ${
                            item.approvalStatus === 'Approved'
                              ? 'bg-emerald-500/20 text-emerald-500'
                              : item.approvalStatus === 'Rejected'
                              ? 'bg-red-500/20 text-red-500'
                              : 'bg-amber-500/20 text-amber-500'
                          }`}
                        >
                          {item.approvalStatus || 'Pending Approval'}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Created by: {item.coachName || item.createdBy || 'Trainer'} • Exercises:{' '}
                        {Array.isArray(item.exercises) ? item.exercises.length : 0}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        onClick={() => handleApproveWorkout(item._col, item.id, 'Approved')}
                        className="h-8 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve Workout
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleApproveWorkout(item._col, item.id, 'Rejected')}
                        className="h-8 text-xs font-bold text-red-500 border-red-500/30 gap-1"
                      >
                        <XCircle className="h-3.5 w-3.5" /> Reject
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 6B: CONFIDENTIAL MEMBER FEEDBACK (ADMIN & FM ONLY; CLASS-ONLY FOR STUDIO MANAGER) */}
      {commandTab === 'feedback' && (
        <div className="space-y-4">
          <Card className="border border-emerald-500/30 bg-emerald-500/5">
            <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold flex items-center gap-2">
                  <Star className="h-4 w-4 text-amber-500 fill-amber-500" /> Confidential Member Ratings &amp; Reviews
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Written comments submitted after PT sessions &amp; Group Classes. Strictly restricted from coaches.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!isStudioMgrOnly && (
                  <div className="flex items-center gap-1 bg-card border rounded-lg p-0.5">
                    {(['all', 'pt', 'class'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setFeedbackTypeFilter(t)}
                        className={`px-2.5 py-1 rounded-md text-xs font-bold uppercase ${
                          feedbackTypeFilter === t ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {t === 'all' ? 'All' : t === 'pt' ? 'PT' : 'Classes'}
                      </button>
                    ))}
                  </div>
                )}
                <Select value={feedbackCoachFilter} onValueChange={setFeedbackCoachFilter}>
                  <SelectTrigger className="h-8 w-44 text-xs bg-card">
                    <SelectValue placeholder="Filter Coach" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Coaches / Instructors</SelectItem>
                    {coaches.map((c) => (
                      <SelectItem key={c.id} value={c.name}>{c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          <Card className="border">
            <CardContent className="p-4 divide-y">
              {(() => {
                const visibleFeedback = feedbackRecords.filter((f) => {
                  if (feedbackTypeFilter !== 'all' && f.sessionType !== feedbackTypeFilter) return false;
                  if (feedbackCoachFilter !== 'all' && String(f.coachName || '').toLowerCase() !== feedbackCoachFilter.toLowerCase()) return false;
                  return true;
                });
                if (visibleFeedback.length === 0) {
                  return <p className="text-xs text-muted-foreground py-8 text-center">No confidential member feedback matches the selected filters.</p>;
                }
                return visibleFeedback.map((fb) => (
                  <div key={fb.id} className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant="outline" className="text-[10px] font-bold uppercase">
                          {fb.sessionType === 'class' ? 'Group Class' : 'PT Session'}
                        </Badge>
                        <span className="font-bold text-sm">{fb.coachName || 'Coach'}</span>
                        <span className="text-xs text-muted-foreground">&bull; {fb.sessionTitle || ''}</span>
                        <span className="text-xs text-amber-500 font-bold flex items-center gap-0.5">
                          <Star className="h-3.5 w-3.5 fill-amber-500" /> {fb.rating}/5
                        </span>
                      </div>
                      <p className="text-xs text-foreground leading-relaxed">
                        {fb.comment ? `"${fb.comment}"` : <span className="italic text-muted-foreground">Star rating only — no written comment</span>}
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        From Member: {fb.clientName || 'Anonymous'} &bull; {safeFormatDate(fb.sessionDate || fb.createdAt, 'dd MMM yyyy', '')}
                      </p>
                    </div>
                  </div>
                ));
              })()}
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 6: SERVICES FINANCIALS ONLY (PT, CLASSES/INSTRUCTORS, NUTRITION, KITCHEN) */}
      {commandTab === 'services_revenue' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
            <Card className="border bg-emerald-500/5 border-emerald-500/30">
              <CardContent className="p-4">
                <p className="text-[11px] font-bold uppercase text-muted-foreground">Total Services Revenue</p>
                <p className="text-2xl font-black text-emerald-500 mt-1">
                  {currency} {Math.round(servicesBreakdown.grandTotal).toLocaleString()}
                </p>
                <p className="text-[10px] text-muted-foreground mt-1">Excludes Membership Sales</p>
              </CardContent>
            </Card>
            <Card className="border">
              <CardContent className="p-4">
                <p className="text-[11px] font-bold uppercase text-muted-foreground">Personal Training (PT)</p>
                <p className="text-2xl font-black text-primary mt-1">
                  {currency} {servicesBreakdown.ptTotal.toLocaleString()}
                </p>
              </CardContent>
            </Card>
            <Card className="border">
              <CardContent className="p-4">
                <p className="text-[11px] font-bold uppercase text-muted-foreground">Classes &amp; Instructors</p>
                <p className="text-2xl font-black text-blue-500 mt-1">
                  {currency} {servicesBreakdown.classesTotal.toLocaleString()}
                </p>
              </CardContent>
            </Card>
            <Card className="border">
              <CardContent className="p-4">
                <p className="text-[11px] font-bold uppercase text-muted-foreground">Nutrition Services</p>
                <p className="text-2xl font-black text-amber-500 mt-1">
                  {currency} {servicesBreakdown.nutritionTotal.toLocaleString()}
                </p>
              </CardContent>
            </Card>
            <Card className="border">
              <CardContent className="p-4">
                <p className="text-[11px] font-bold uppercase text-muted-foreground">Earth&apos;s Kitchen</p>
                <p className="text-2xl font-black text-teal-500 mt-1">
                  {currency} {kitchenTotal.toLocaleString()}
                </p>
                <p className="text-[10px] text-muted-foreground mt-1">{juiceOrders.length} Mobile &amp; Kiosk Orders</p>
              </CardContent>
            </Card>
          </div>

          <Card className="border">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-bold">Recent Service Payments (PT, Classes, Nutrition &amp; Kitchen)</CardTitle>
            </CardHeader>
            <CardContent>
              {servicesPayments.length === 0 ? (
                <p className="text-xs text-muted-foreground py-8 text-center">No service payments recorded yet.</p>
              ) : (
                <div className="divide-y max-h-96 overflow-y-auto">
                  {servicesPayments.slice(0, 50).map((p: any) => (
                    <div key={p.id} className="py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-bold">{p.clientName || 'Member'}</p>
                        <p className="text-[10px] text-muted-foreground">
                          {p.packageName || p.category || p.type || 'Service'} • {safeFormatDate(p.date || p.createdAt, 'dd MMM yyyy', '')}
                        </p>
                      </div>
                      <Badge variant="outline" className="font-mono font-bold text-emerald-500 border-emerald-500/30">
                        {currency} {Number(p.amount || 0).toLocaleString()}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      <CoachRosterSchedulerModal
        open={Boolean(rosterCoachModal)}
        onOpenChange={(open) => {
          if (!open) setRosterCoachModal(null);
        }}
        coach={rosterCoachModal}
        clients={Object.values(clientsMap)}
        sessions={sessions}
        initialTab={rosterInitialTab}
        currentUserName={currentUser?.name || 'Fitness Manager'}
      />

      {/* Add New Coach & Initialize Portal Login Modal */}
      <Dialog open={addCoachModalOpen} onOpenChange={setAddCoachModalOpen}>
        <DialogContent className="max-w-lg rounded-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg font-black">
              <UserPlus className="h-5 w-5 text-primary" />
              Add New Coach &amp; Initialize Portal Login
            </DialogTitle>
            <DialogDescription className="text-xs">
              Creates the coach profile in INZAN and immediately activates their Coach Portal login so you can assign members right away.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateTrainer} className="space-y-3.5 py-1">
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Coach Name *</Label>
                <Input
                  value={newTrainerName}
                  onChange={(e) => setNewTrainerName(e.target.value)}
                  placeholder="e.g. Coach Karim"
                  className="h-10 text-sm"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Phone</Label>
                <Input
                  value={newTrainerPhone}
                  onChange={(e) => setNewTrainerPhone(e.target.value)}
                  placeholder="010..."
                  className="h-10 text-sm"
                />
              </div>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Email (optional)</Label>
                <Input
                  type="email"
                  value={newTrainerEmail}
                  onChange={(e) => setNewTrainerEmail(e.target.value)}
                  placeholder="Auto-generated if blank"
                  className="h-10 text-sm"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Temporary Password</Label>
                <Input
                  value={newTrainerPassword}
                  onChange={(e) => setNewTrainerPassword(e.target.value)}
                  placeholder="12345678"
                  className="h-10 text-sm font-mono"
                />
              </div>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Role / Coach Type</Label>
                <select
                  value={newTrainerSpecialty}
                  onChange={(e) => setNewTrainerSpecialty(e.target.value)}
                  className="w-full h-10 rounded-md border bg-background px-3 text-sm"
                >
                  {FITNESS_TEAM_ROLE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                  {!FITNESS_TEAM_ROLE_OPTIONS.some((o) => o.value === newTrainerSpecialty) && (
                    <option value={newTrainerSpecialty}>{newTrainerSpecialty}</option>
                  )}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Monthly Target ({currency})</Label>
                <Input
                  type="number"
                  value={newTrainerTarget}
                  onChange={(e) => setNewTrainerTarget(e.target.value)}
                  placeholder="50000"
                  className="h-10 text-sm"
                />
              </div>
            </div>
            <DialogFooter className="pt-2 gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddCoachModalOpen(false)}
                className="rounded-xl"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={creatingTrainer}
                className="rounded-xl font-black gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                <KeyRound className="h-4 w-4" />
                {creatingTrainer ? 'Creating & Initializing...' : 'Create Coach & Activate Login'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Portal Credentials Ready Modal */}
      <Dialog open={Boolean(portalCredsModal)} onOpenChange={(open) => !open && setPortalCredsModal(null)}>
        <DialogContent className="max-w-md rounded-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg font-black text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="h-5 w-5" />
              Portal Credentials Ready
            </DialogTitle>
            <DialogDescription className="text-xs">
              Share these login details with <strong>{portalCredsModal?.name}</strong>. They can sign in immediately and will be prompted to set a personal password.
            </DialogDescription>
          </DialogHeader>
          {portalCredsModal && (
            <div className="space-y-3 py-1">
              <div className="p-3.5 rounded-2xl border bg-muted/40 space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Coach ID</span>
                  <span className="font-mono font-black">{portalCredsModal.coachId}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Login Email</span>
                  <span className="font-mono font-bold break-all text-right">{portalCredsModal.email}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Temporary Password</span>
                  <span className="font-mono font-black text-emerald-600 dark:text-emerald-400">{portalCredsModal.password}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Portal URL</span>
                  <span className="font-mono text-right">https://admin.inzanathletics.com</span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 rounded-xl font-bold gap-1.5"
                  onClick={() => {
                    const text = [
                      `INZAN Coach Portal Login — ${portalCredsModal.name}`,
                      `URL: https://admin.inzanathletics.com`,
                      `Coach ID: ${portalCredsModal.coachId}`,
                      `Email: ${portalCredsModal.email}`,
                      `Temporary Password: ${portalCredsModal.password}`,
                    ].join('\n');
                    navigator.clipboard.writeText(text).then(
                      () => toast.success('Login details copied to clipboard!'),
                      () => toast.error('Could not copy login details')
                    );
                  }}
                >
                  <Copy className="h-4 w-4" />
                  Copy Login Details
                </Button>
                <Button
                  type="button"
                  className="h-11 rounded-xl font-black gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white"
                  onClick={() => {
                    const ref = portalCredsModal.coachRef;
                    setPortalCredsModal(null);
                    setRosterInitialTab('assign');
                    setRosterCoachModal(ref);
                  }}
                >
                  <UserPlus className="h-4 w-4" />
                  + Assign Members Now
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit Coach / Instructor Role & Profile Modal */}
      <Dialog open={Boolean(editingCoach)} onOpenChange={(open) => !open && setEditingCoach(null)}>
        <DialogContent className="max-w-lg rounded-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg font-black">
              <Pencil className="h-5 w-5 text-primary" />
              Edit Coach / Instructor Role &amp; Profile
            </DialogTitle>
            <DialogDescription className="text-xs">
              Change whether <strong>{editingCoach?.name}</strong> is a Personal Trainer, Group Class Instructor, Full-Time / Part-Time Trainer, Zone Head, Studio Manager, or Fitness Manager — synced across both CRM and Coach Portal.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveCoachProfileEdit} className="space-y-3.5 py-1">
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Full Name *</Label>
                <Input
                  value={editCoachName}
                  onChange={(e) => setEditCoachName(e.target.value)}
                  className="h-10 text-sm"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Phone</Label>
                <Input
                  value={editCoachPhone}
                  onChange={(e) => setEditCoachPhone(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-bold">Email</Label>
              <Input
                type="email"
                value={editCoachEmail}
                onChange={(e) => setEditCoachEmail(e.target.value)}
                placeholder="coach@inzan.com"
                className="h-10 text-sm"
              />
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Role / Coach Type</Label>
                <select
                  value={editCoachRoleTitle}
                  onChange={(e) => {
                    const nextTitle = e.target.value;
                    setEditCoachRoleTitle(nextTitle);
                    const { defaultTrainerType } = resolveSystemRoleFromJobTitle(nextTitle);
                    setEditCoachTrainerType(defaultTrainerType);
                  }}
                  className="w-full h-10 rounded-md border bg-background px-3 text-sm"
                >
                  {FITNESS_TEAM_ROLE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                  {!FITNESS_TEAM_ROLE_OPTIONS.some((o) => o.value === editCoachRoleTitle) && (
                    <option value={editCoachRoleTitle}>{editCoachRoleTitle}</option>
                  )}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Employment Type</Label>
                <select
                  value={editCoachTrainerType}
                  onChange={(e) => setEditCoachTrainerType(e.target.value === 'Part-Time' ? 'Part-Time' : 'Full-Time')}
                  className="w-full h-10 rounded-md border bg-background px-3 text-sm"
                >
                  <option value="Full-Time">Full-Time</option>
                  <option value="Part-Time">Part-Time</option>
                </select>
              </div>
            </div>
            <div className="flex items-center justify-between p-3 rounded-xl border bg-muted/30">
              <div>
                <p className="text-xs font-bold">Active Status</p>
                <p className="text-[11px] text-muted-foreground">
                  Inactive coaches are marked disabled and hidden from new class assignments.
                </p>
              </div>
              <select
                value={editCoachActive ? 'active' : 'inactive'}
                onChange={(e) => setEditCoachActive(e.target.value === 'active')}
                className="h-9 rounded-md border bg-background px-2.5 text-xs font-bold"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
            <DialogFooter className="pt-2 gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditingCoach(null)}
                className="rounded-xl"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={savingCoachProfile}
                className="rounded-xl font-black gap-1.5 bg-primary text-primary-foreground"
              >
                <CheckCircle2 className="h-4 w-4" />
                {savingCoachProfile ? 'Saving Changes...' : 'Save Role & Profile'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
export { CoachFitnessManagerView };

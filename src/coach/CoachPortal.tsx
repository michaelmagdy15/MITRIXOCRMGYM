import React, { useState, useMemo, useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Home, Calendar, Users, Dumbbell, User, LogOut, Sun, Moon, DollarSign, Flame, UserCheck, UserPlus, Bell, Check, BookOpen, Menu, X } from 'lucide-react';
import { InzanLogo } from '../components/InzanLogo';
import { useTheme } from '../contexts/ThemeContext';
import { createFirebaseUser, db, getTenantId } from '../firebase';
import { collection, query, where, onSnapshot, doc, setDoc, updateDoc, getDocs } from 'firebase/firestore';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getScopedManagementHubCapabilities } from '../utils/inzanOrg';
import CoachHome from './CoachHome';
import CoachSchedule from './CoachSchedule';
import CoachClients from './CoachClients';
import CoachSessions from './CoachSessions';
import CoachProfile from './CoachProfile';
import CoachClassPortal from './CoachClassPortal';
import CoachEarnings from './CoachEarnings';
import CoachFloorMode from './CoachFloorMode';
import { COACH_AVAILABILITY_STATUSES, type CoachLiveAvailability } from '../utils/liveWorkoutSync';
import CoachFitnessManagerView from './CoachFitnessManagerView';
import ExerciseLibraryHub from '../components/ExerciseLibraryHub';
import InzanNutritionGuidelines from '../components/InzanNutritionGuidelines';
import { Client, Session } from '../types';
import { isStudioManagerUser } from '../utils/permissions';

export type CoachTab = 'home' | 'triage' | 'classes' | 'schedule' | 'members' | 'sessions' | 'library' | 'nutrition' | 'earnings' | 'profile' | 'floor';

const BASE_NAV_ITEMS: { tab: CoachTab; label: string; icon: React.ReactNode }[] = [
  { tab: 'home',     label: 'Home',     icon: <Home className="h-5 w-5" /> },
  { tab: 'schedule', label: 'Schedule', icon: <Calendar className="h-5 w-5" /> },
  { tab: 'floor',    label: 'Floor',    icon: <Flame className="h-5 w-5" /> },
  { tab: 'members',  label: 'Athletes', icon: <Users className="h-5 w-5" /> },
  { tab: 'profile',  label: 'Profile',  icon: <User className="h-5 w-5" /> },
];

const SECONDARY_TOOL_PILLS: { tab: CoachTab; label: string }[] = [
  { tab: 'sessions', label: 'PT Sessions' },
  { tab: 'library',  label: 'Workouts' },
  { tab: 'classes',  label: 'Classes' },
  { tab: 'earnings', label: 'Earnings' },
];

export default function CoachPortal() {
  const { currentUser, logout } = useAuth();
  const { branding, features } = useSettings();
  const { theme, toggleTheme, themeLocked } = useTheme();

  const isInzan = useMemo(() => {
    const t = getTenantId().toLowerCase();
    return t.includes('inzan') || t === 'db-inzanathletics' || (branding?.companyName || '').toLowerCase().includes('inzan');
  }, [branding?.companyName]);

  const canAccessFitnessManagerBoard = useMemo(() => {
    if (!currentUser) return false;
    const roleStr = String(currentUser.role || '').toLowerCase();
    const nameStr = String(currentUser.name || '').toLowerCase();
    const specStr = String((currentUser as any).specialty || (currentUser as any).department || '').toLowerCase();
    return (
      Boolean(currentUser.isFitnessManager) ||
      roleStr === 'fitness_manager' ||
      roleStr === 'admin' ||
      roleStr === 'crm_admin' ||
      roleStr === 'super_admin' ||
      roleStr === 'manager' ||
      specStr.includes('fitness manager') ||
      specStr.includes('head coach') ||
      nameStr.includes('fitness manager')
    );
  }, [isInzan, currentUser]);

  const isStudioManager = useMemo(() => isStudioManagerUser(currentUser), [currentUser]);
  const mgmtCaps = useMemo(() => getScopedManagementHubCapabilities(currentUser as any), [currentUser]);

  const [activeTab, setActiveTab] = useState<CoachTab>('home');
  const [quickAddCoachKind, setQuickAddCoachKind] = useState<'trainer' | 'instructor' | null>(null);
  const [quickCoachName, setQuickCoachName] = useState('');
  const [quickCoachPhone, setQuickCoachPhone] = useState('');
  const [quickCoachEmail, setQuickCoachEmail] = useState('');
  const [savingQuickCoach, setSavingQuickCoach] = useState(false);
  const [floorContext, setFloorContext] = useState<{ client?: Client | null; clients?: Client[]; session?: Session | null } | null>(null);
  const [coachNotifications, setCoachNotifications] = useState<any[]>([]);
  const [readCoachNotifIds, setReadCoachNotifIds] = useState<Set<string>>(() => {
    try {
      const storageKey = `coach_read_notifications_${currentUser?.id || ''}`;
      const raw = currentUser?.id ? localStorage.getItem(storageKey) : null;
      const parsed = raw ? JSON.parse(raw) : [];
      const set = new Set<string>(Array.isArray(parsed) ? parsed : []);
      if (Array.isArray(currentUser?.readNotifications)) {
        currentUser.readNotifications.forEach((id) => set.add(String(id)));
      }
      return set;
    } catch {
      return new Set<string>();
    }
  });
  const [notifOpen, setNotifOpen] = useState(false);
  const [coachDrawerOpen, setCoachDrawerOpen] = useState(false);
  const [liveStatus, setLiveStatus] = useState<CoachLiveAvailability>('available');

  useEffect(() => {
    if (!currentUser?.id) return;
    getDocs(query(collection(db, 'coachSchedules'), where('__name__', '==', currentUser.id))).then((snap) => {
      const first = snap.docs[0];
      const st = first?.data()?.liveStatus as CoachLiveAvailability | undefined;
      if (st && COACH_AVAILABILITY_STATUSES.some((s) => s.key === st)) {
        setLiveStatus(st);
      }
    }).catch(() => {});
  }, [currentUser?.id]);

  const handleCycleLiveStatus = async () => {
    if (!currentUser?.id) return;
    const idx = COACH_AVAILABILITY_STATUSES.findIndex((s) => s.key === liveStatus);
    const next = COACH_AVAILABILITY_STATUSES[(idx + 1) % COACH_AVAILABILITY_STATUSES.length]!;
    setLiveStatus(next.key);
    try {
      await setDoc(
        doc(db, 'coachSchedules', currentUser.id),
        { liveStatus: next.key, liveStatusUpdatedAt: new Date().toISOString() },
        { merge: true }
      );
      toast.success(`Status updated: ${next.label}`);
    } catch {
      // non-blocking
    }
  };
  const hasLoadedInitialNotifs = useRef(false);

  useEffect(() => {
    if (!currentUser?.id) return;
    try {
      const storageKey = `coach_read_notifications_${currentUser.id}`;
      const raw = localStorage.getItem(storageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      setReadCoachNotifIds((prev) => {
        const next = new Set(prev);
        if (Array.isArray(parsed)) parsed.forEach((id) => next.add(String(id)));
        if (Array.isArray(currentUser.readNotifications)) {
          currentUser.readNotifications.forEach((id) => next.add(String(id)));
        }
        return next;
      });
    } catch {
      // ignore
    }
  }, [currentUser?.id, currentUser?.readNotifications]);

  const persistCoachReadIds = (ids: string[]) => {
    if (!currentUser?.id || ids.length === 0) return;
    setReadCoachNotifIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.add(id));
      const capped = Array.from(next).slice(-500);
      try {
        localStorage.setItem(`coach_read_notifications_${currentUser.id}`, JSON.stringify(capped));
      } catch {}
      setDoc(doc(db, 'users', currentUser.id), { readNotifications: capped }, { merge: true }).catch(() => {});
      return next;
    });
  };

  const visibleCoachNotifications = useMemo(
    () => coachNotifications.filter((n) => !readCoachNotifIds.has(n.id)),
    [coachNotifications, readCoachNotifIds]
  );

  useEffect(() => {
    if (!currentUser) return;
    const coachId = currentUser.id;
    const coachCustomId = currentUser.coachId || '';
    const coachNameLower = (currentUser.name || '').trim().toLowerCase();

    const q = query(collection(db, 'notifications'), where('read', '==', false));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const matchesCoach = (n: any) =>
          (coachId && (n.recipientUid === coachId || n.recipientId === coachId || n.coachId === coachId)) ||
          (coachCustomId && (n.coachCustomId === coachCustomId || n.coachId === coachCustomId)) ||
          (coachNameLower && String(n.coachName || '').toLowerCase() === coachNameLower);

        if (hasLoadedInitialNotifs.current) {
          snap.docChanges().forEach(change => {
            if (change.type === 'added') {
              const data = change.doc.data();
              if (matchesCoach(data)) {
                toast.success(data.title || 'New PT Client Assigned', {
                  description: data.body || data.description,
                });
              }
            }
          });
        }
        hasLoadedInitialNotifs.current = true;

        const list = snap.docs
          .map(d => ({ ...d.data(), id: d.id } as any))
          .filter(matchesCoach)
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        setCoachNotifications(list);
      },
      () => {}
    );
    return () => unsub();
  }, [currentUser?.id, currentUser?.coachId, currentUser?.name]);

  useEffect(() => {
    if (isStudioManager && !canAccessFitnessManagerBoard) {
      setActiveTab('classes');
    } else if (canAccessFitnessManagerBoard && (String(currentUser?.role || '').toLowerCase() === 'fitness_manager' || currentUser?.isFitnessManager)) {
      setActiveTab('triage');
    }
  }, [isStudioManager, canAccessFitnessManagerBoard, currentUser?.role, currentUser?.isFitnessManager]);

  const navItems = useMemo(() => {
    if (isStudioManager && !canAccessFitnessManagerBoard) {
      return [
        { tab: 'classes' as CoachTab, label: 'Studio Ops', icon: <Flame className="h-5 w-5" /> },
        { tab: 'triage' as CoachTab,  label: 'Feedback',   icon: <UserCheck className="h-5 w-5" /> },
        { tab: 'profile' as CoachTab, label: 'Profile',    icon: <User className="h-5 w-5" /> },
      ];
    }
    return BASE_NAV_ITEMS;
  }, [isStudioManager, canAccessFitnessManagerBoard]);

  const secondaryTools = useMemo(() => {
    if (isStudioManager && !canAccessFitnessManagerBoard) return [];
    const list = SECONDARY_TOOL_PILLS
      .filter((item) => !(item.tab === 'library' && features?.workoutLibrary === false))
      .map((item) => (isInzan && item.tab === 'classes' ? { ...item, label: 'Schedules' } : item));
    if (isInzan) {
      list.push({ tab: 'nutrition' as CoachTab, label: 'Nutrition Guide' });
    }
    if (canAccessFitnessManagerBoard && features?.fitnessAssessmentQueue !== false) {
      return [{ tab: 'triage' as CoachTab, label: 'FM Hub' }, ...list];
    }
    return list;
  }, [isInzan, isStudioManager, canAccessFitnessManagerBoard, features?.workoutLibrary, features?.fitnessAssessmentQueue]);

  const handleQuickAddCoach = async () => {
    if (!quickCoachName.trim() || !quickAddCoachKind) {
      toast.error('Please enter a full name.');
      return;
    }
    setSavingQuickCoach(true);
    try {
      const existingSnap = await getDocs(collection(db, 'coaches'));
      const nextNum = existingSnap.size + 1;
      const coachCode = `COACH-${String(nextNum).padStart(3, '0')}`;
      const cleanFirst = quickCoachName.trim().split(' ')[0]?.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'coach';
      const tenantPrefix = getTenantId() || 'inzanathletics';
      const resolvedEmail =
        quickCoachEmail.trim().toLowerCase() ||
        `${tenantPrefix}-coach-${cleanFirst}-${String(nextNum).padStart(3, '0')}@mitrixogymcrm-coach.local`;
      const uid = await createFirebaseUser(resolvedEmail, '12345678');
      const coachDocId = doc(collection(db, 'coaches')).id;
      const isInstructor = quickAddCoachKind === 'instructor';
      const specialties = isInstructor ? ['Group Classes'] : ['Personal Training'];

      await setDoc(doc(db, 'coaches', coachDocId), {
        id: coachDocId,
        name: quickCoachName.trim(),
        phone: quickCoachPhone.trim() || '',
        email: resolvedEmail,
        active: true,
        specialties,
        coachId: coachCode,
        userId: uid,
        createdAt: new Date().toISOString(),
      });
      await setDoc(doc(db, 'users', uid), {
        id: uid,
        name: quickCoachName.trim(),
        email: resolvedEmail,
        phone: quickCoachPhone.trim() || '',
        role: 'coach',
        coachId: coachCode,
        department: 'Fitness',
        jobTitle: isInstructor ? 'Group Class Instructor' : 'Full-Time Trainer',
        trainerType: isInstructor ? 'Part-Time' : 'Full-Time',
        mustChangePassword: true,
        uiModePolicy: 'simple_only',
        status: 'working',
      });
      toast.success(
        `${isInstructor ? 'Instructor' : 'Trainer'} ${quickCoachName.trim()} added [${coachCode}, password: 12345678].`
      );
      setQuickAddCoachKind(null);
      setQuickCoachName('');
      setQuickCoachPhone('');
      setQuickCoachEmail('');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to add fitness team member.');
    } finally {
      setSavingQuickCoach(false);
    }
  };

  const handleStartFloor = (client?: Client | null, session?: Session | null, clients?: Client[]) => {
    setFloorContext({ client: client || null, clients: clients || undefined, session: session || null });
    setActiveTab('floor');
  };

  return (
    <div className="min-h-screen bg-background flex flex-col font-sans">
      <header className="apple-glass-bar border-b shadow-sm min-h-[calc(3.75rem+var(--safe-top))] pt-[var(--safe-top)] flex items-center justify-between px-2.5 sm:px-6 sticky top-0 z-50 gap-2">
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 flex-1 overflow-hidden">
          {isInzan && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-compact
              onClick={() => setCoachDrawerOpen(true)}
              aria-label="Open team menu"
              className="h-8 w-8 sm:h-9 sm:w-9 rounded-lg border border-border/70 shrink-0"
            >
              <Menu className="h-5 w-5" />
            </Button>
          )}
          {isInzan ? (
            <InzanLogo
              variant="primary"
              className={`h-3.5 min-[390px]:h-4 sm:h-5 w-auto object-contain shrink ${
                canAccessFitnessManagerBoard ? 'max-w-[78px] min-[390px]:max-w-[104px]' : 'max-w-[96px] min-[390px]:max-w-[120px]'
              } sm:max-w-[165px]`}
            />
          ) : branding.logoUrl ? (
            <img src={branding.logoUrl} alt={branding.companyName} className={`h-7 sm:h-8 w-auto object-contain shrink-0 ${branding.logoUrl.includes('_white') ? '' : 'dark:brightness-0 dark:invert'}`} referrerPolicy="no-referrer" />
          ) : (
            <h1 className="text-sm sm:text-lg font-extralight tracking-[0.15em] sm:tracking-[0.2em] uppercase text-primary font-logo truncate">{branding.companyName}</h1>
          )}
          <Badge variant="outline" className="hidden md:inline-flex text-[10px] font-bold tracking-widest uppercase text-primary border-primary/30 shrink-0">
            {canAccessFitnessManagerBoard && activeTab === 'triage' ? 'Fitness Manager Portal' : 'Coach Portal'}
          </Badge>
        </div>
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {canAccessFitnessManagerBoard && (
            <Button
              variant={activeTab === 'triage' ? 'default' : 'outline'}
              size="sm"
              data-compact
              onClick={() => setActiveTab(activeTab === 'triage' ? 'home' : 'triage')}
              className="h-8 sm:h-9 px-2 sm:px-3 text-[11px] sm:text-xs font-bold gap-1 sm:gap-1.5 rounded-xl border-primary/40 shadow-xs shrink-0"
            >
              <UserCheck className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">Fitness Manager</span>
              <span>Triage</span>
            </Button>
          )}

          {/* 1-Tap Coach Live Availability Pill */}
          {(() => {
            const st = COACH_AVAILABILITY_STATUSES.find((s) => s.key === liveStatus) || COACH_AVAILABILITY_STATUSES[0]!;
            return (
              <button
                type="button"
                onClick={handleCycleLiveStatus}
                title="Tap to cycle status: Available / In Session / On Break / Offline"
                className={`h-8 sm:h-9 px-2 sm:px-2.5 rounded-xl border text-[10px] sm:text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors ${st.pillClass}`}
              >
                <span className={`h-2 w-2 rounded-full ${st.dotClass}`} />
                <span className="hidden min-[430px]:inline">{st.label}</span>
              </button>
            );
          })()}

          {/* Quick Floor Mode Launcher Button */}
          <Button
            variant={activeTab === 'floor' ? 'default' : 'outline'}
            size="sm"
            data-compact
            onClick={() => handleStartFloor()}
            className="h-8 sm:h-9 px-2 sm:px-3 text-[11px] sm:text-xs font-bold gap-1 sm:gap-1.5 rounded-xl border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 shadow-xs shrink-0"
          >
            <Flame className="h-3.5 w-3.5 fill-current shrink-0" />
            <span className={canAccessFitnessManagerBoard ? 'hidden min-[390px]:inline' : undefined}>Floor</span>
            <span className="hidden sm:inline">Mode</span>
          </Button>

          <Button variant="ghost" size="icon" data-compact onClick={toggleTheme} disabled={themeLocked} className="h-8 w-8 sm:h-9 sm:w-9 rounded-xl shrink-0">
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
          <div className="relative">
            <Button
              variant="ghost"
              size="icon"
              data-compact
              onClick={() => setNotifOpen(v => !v)}
              title="Notifications"
              className="h-8 w-8 sm:h-9 sm:w-9 rounded-xl relative shrink-0"
            >
              <Bell className="h-4 w-4" />
              {visibleCoachNotifications.length > 0 && (
                <span className="absolute -top-0.5 -right-0.5 h-4 min-w-[16px] px-1 rounded-full bg-emerald-500 text-zinc-950 text-[10px] font-extrabold flex items-center justify-center">
                  {visibleCoachNotifications.length}
                </span>
              )}
            </Button>
            <AnimatePresence>
              {notifOpen && (
                <>
                  <motion.div
                    key="coach-notif-backdrop"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
                    className="fixed inset-0 z-40"
                    onClick={() => setNotifOpen(false)}
                    aria-hidden="true"
                  />
                  <motion.div
                    key="coach-notif-panel"
                    initial={{ opacity: 0, scale: 0.94, y: -8 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96, y: -6 }}
                    transition={{ type: 'spring', stiffness: 460, damping: 32, mass: 0.8 }}
                    className="fixed left-3 right-3 top-[calc(4rem+var(--safe-top))] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 origin-top-right rounded-2xl bg-card border shadow-2xl z-50 overflow-hidden"
                  >
                    <div className="flex items-center justify-between px-4 py-3 border-b bg-muted/30">
                      <span className="text-xs font-extrabold uppercase tracking-wider">Coach Notifications ({visibleCoachNotifications.length})</span>
                      {visibleCoachNotifications.length > 0 && (
                        <button
                          type="button"
                          onClick={async () => {
                            const ids = visibleCoachNotifications.map((n) => n.id);
                            persistCoachReadIds(ids);
                            setCoachNotifications((prev) => prev.filter((n) => !ids.includes(n.id)));
                            await Promise.all(
                              ids.map((id) => updateDoc(doc(db, 'notifications', id), { read: true }).catch(() => {}))
                            );
                            setNotifOpen(false);
                          }}
                          className="text-[11px] font-bold text-primary hover:underline flex items-center gap-1"
                        >
                          <Check className="h-3 w-3" /> Mark all read
                        </button>
                      )}
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y">
                      {visibleCoachNotifications.length === 0 ? (
                        <div className="p-6 text-center text-xs text-muted-foreground">
                          No unread notifications
                        </div>
                      ) : (
                        visibleCoachNotifications.map(n => (
                          <div
                            key={n.id}
                            onClick={async () => {
                              persistCoachReadIds([n.id]);
                              setCoachNotifications((prev) => prev.filter((item) => item.id !== n.id));
                              try {
                                await updateDoc(doc(db, 'notifications', n.id), { read: true });
                              } catch {}
                              setNotifOpen(false);
                              setActiveTab('members');
                            }}
                            className="p-3.5 hover:bg-muted/50 cursor-pointer transition-colors"
                          >
                            <p className="text-xs font-bold text-foreground">{n.title || 'New PT Client Assigned'}</p>
                            <p className="text-[11px] text-muted-foreground mt-0.5">{n.body || n.description}</p>
                          </div>
                        ))
                      )}
                    </div>
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>
          <div className="text-right hidden sm:block">
            <p className="text-sm font-semibold leading-tight">{currentUser?.name}</p>
            {currentUser?.coachId && (
              <p className="text-xs font-mono text-primary">{currentUser.coachId}</p>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon"
            data-compact
            onClick={logout}
            title="Logout"
            aria-label="Logout"
            className="h-8 w-8 sm:h-9 sm:w-9 rounded-xl text-destructive hover:bg-destructive/10 hover:text-destructive shrink-0"
          >
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </header>

      {secondaryTools.length > 0 && activeTab !== 'floor' && (
        <div className="border-b bg-muted/30 px-3 sm:px-6 py-1.5 overflow-x-auto no-scrollbar">
          <div className="mx-auto max-w-6xl flex items-center gap-1.5 w-max min-w-full">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mr-1 shrink-0 hidden sm:inline">Quick Tools:</span>
            {secondaryTools.map((tool) => {
              const active = activeTab === tool.tab;
              return (
                <button
                  key={tool.tab}
                  type="button"
                  data-pill
                  onClick={() => setActiveTab(tool.tab)}
                  className={`relative overflow-hidden shrink-0 px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-colors border apple-pressable ${
                    active
                      ? 'text-primary-foreground border-primary shadow-xs'
                      : 'bg-card hover:bg-muted text-muted-foreground hover:text-foreground border-border/70'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="coach-tool-pill"
                      transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
                      className="absolute inset-0 rounded-full bg-primary"
                    />
                  )}
                  <span className="relative z-10">{tool.label}</span>
                </button>
              );
            })}
            {isInzan && mgmtCaps.canAddTrainers && (
              <button
                type="button"
                data-pill
                onClick={() => setQuickAddCoachKind('trainer')}
                className="shrink-0 px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap border border-emerald-500/40 bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20 flex items-center gap-1 apple-pressable"
              >
                <UserPlus className="h-3 w-3" /> + Add Trainer
              </button>
            )}
            {isInzan && mgmtCaps.canAddInstructors && (
              <button
                type="button"
                data-pill
                onClick={() => setQuickAddCoachKind('instructor')}
                className="shrink-0 px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap border border-amber-500/40 bg-amber-500/10 text-amber-500 hover:bg-amber-500/20 flex items-center gap-1 apple-pressable"
              >
                <UserPlus className="h-3 w-3" /> + Add Instructor
              </button>
            )}
          </div>
        </div>
      )}

      {isInzan && activeTab !== 'floor' && (
        <div className="bg-amber-500/10 border-b border-amber-500/25 px-3 sm:px-6 py-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300 text-center">
          [ PAYOUT RULE: ONLY SCHEDULED &amp; COMPLETED SESSIONS ON DIGITAL SCHEDULES ARE PAID ]
        </div>
      )}

      <main className={`flex-1 container mx-auto px-3 sm:px-4 py-5 ${isInzan ? 'pb-6' : 'pb-[calc(6.5rem+var(--safe-bottom))]'} max-w-6xl`}>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 10, scale: 0.992 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.995 }}
            transition={{ type: 'spring', stiffness: 440, damping: 36, mass: 0.85 }}
          >
            {activeTab === 'home'     && <CoachHome onNavigate={setActiveTab} onStartFloor={handleStartFloor} />}
            {activeTab === 'triage'   && (canAccessFitnessManagerBoard || isStudioManager) && <CoachFitnessManagerView />}
            {activeTab === 'classes'  && <CoachClassPortal />}
            {activeTab === 'schedule' && <CoachSchedule onStartFloor={handleStartFloor} />}
            {activeTab === 'members'  && <CoachClients onStartFloor={handleStartFloor} />}
            {activeTab === 'library'  && <ExerciseLibraryHub mode="staff" onStartFloorWithClient={(c) => handleStartFloor(c)} />}
            {activeTab === 'nutrition' && isInzan && (
              <div className="-mx-3 sm:mx-0">
                <InzanNutritionGuidelines scopeKey={`coach-${currentUser?.id || 'default'}`} />
              </div>
            )}
            {activeTab === 'sessions' && <CoachSessions />}
            {activeTab === 'earnings' && <CoachEarnings />}
            {activeTab === 'profile'  && <CoachProfile />}
            {activeTab === 'floor'    && (
              <CoachFloorMode 
                initialClient={floorContext?.client} 
                initialClients={floorContext?.clients}
                initialSession={floorContext?.session} 
                onExit={() => setActiveTab('home')} 
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {!isInzan && (
      <nav className="fixed bottom-0 left-0 right-0 bg-card/95 border-t z-50 flex items-center justify-between sm:justify-around overflow-x-auto no-scrollbar pt-1.5 pb-[max(0.5rem,var(--safe-bottom))] px-1 shadow-lg backdrop-blur-xl">
        {navItems.map(({ tab, label, icon }) => {
          const isActive = activeTab === tab;
          return (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`flex flex-col items-center justify-center gap-0.5 flex-1 min-w-[44px] sm:min-w-[56px] px-1 py-1 transition-all relative ${
                isActive ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <div className="relative flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-xl transition-all duration-300">
                {isActive && (
                  <>
                    {/* Glowing background */}
                    <div className="absolute inset-0 bg-primary/10 rounded-xl blur-[1px]" />
                    {/* Glass border and inner shadows */}
                    <div className="absolute inset-0 rounded-xl border border-primary/20 bg-gradient-to-tr from-primary/5 to-primary/15 shadow-[inset_0_1px_2px_rgba(255,255,255,0.15)] pointer-events-none" />
                  </>
                )}
                <div className={`relative z-10 transition-transform ${isActive ? 'scale-110' : 'scale-100'}`}>
                  {icon}
                </div>
              </div>
              <span className={`text-[9px] sm:text-[10px] font-bold tracking-tight truncate max-w-full transition-all ${
                isActive ? 'text-primary font-black scale-105' : 'text-muted-foreground'
              }`}>
                {label}
              </span>
            </button>
          );
        })}
      </nav>
      )}

      {/* INZAN Slide-Push Team Coach Drawer */}
      <AnimatePresence>
        {isInzan && coachDrawerOpen && (
          <div className="fixed inset-0 z-50 flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              className="fixed inset-0 bg-black/70 backdrop-blur-xs touch-none"
              onClick={() => setCoachDrawerOpen(false)}
            />
            <motion.aside
              initial={{ transform: 'translate3d(-100%, 0, 0)' }}
              animate={{ transform: 'translate3d(0px, 0, 0)' }}
              exit={{ transform: 'translate3d(-100%, 0, 0)' }}
              transition={{ type: 'spring', bounce: 0, duration: 0.34 }}
              className="relative z-10 w-72 max-w-[85vw] h-full bg-card border-r border-border flex flex-col pt-[var(--safe-top)] pb-[var(--safe-bottom)]"
            >
              <div className="p-4 border-b border-border flex items-center justify-between">
                <InzanLogo variant="primary" className="h-4 w-auto" />
                <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg" onClick={() => setCoachDrawerOpen(false)}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-1">
                <div className="inzan-eyebrow text-muted-foreground px-3 py-1">[ FITNESS TEAM ]</div>
                {navItems.map(({ tab, label, icon }) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => {
                      setActiveTab(tab);
                      setCoachDrawerOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors apple-pressable ${
                      activeTab === tab
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                    }`}
                  >
                    {icon}
                    <span>{label}</span>
                  </button>
                ))}
                {secondaryTools.length > 0 && (
                  <>
                    <div className="inzan-eyebrow text-muted-foreground px-3 pt-3 pb-1 border-t border-border/60 mt-2">
                      [ TOOLS ]
                    </div>
                    {secondaryTools.map((tool) => (
                      <button
                        key={tool.tab}
                        type="button"
                        onClick={() => {
                          setActiveTab(tool.tab);
                          setCoachDrawerOpen(false);
                        }}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors apple-pressable ${
                          activeTab === tool.tab
                            ? 'bg-primary text-primary-foreground'
                            : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                        }`}
                      >
                        <span>{tool.label}</span>
                      </button>
                    ))}
                  </>
                )}
              </div>
              <div className="p-3 border-t border-border">
                <Button variant="destructive" size="sm" onClick={logout} className="w-full text-xs font-semibold gap-1.5">
                  <LogOut className="h-3.5 w-3.5" /> Sign Out
                </Button>
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Scoped + Add Trainer / + Add Instructor Quick Modal */}
      <Dialog open={quickAddCoachKind !== null} onOpenChange={(o) => !o && setQuickAddCoachKind(null)}>
        <DialogContent className="sm:max-w-md border-border bg-card">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserPlus className="h-4 w-4" />
              {quickAddCoachKind === 'instructor' ? 'Add Class Instructor' : 'Add Personal Trainer'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Creates the Fitness roster profile and initializes their Team login [default password: 12345678].
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Full Name *</Label>
              <Input value={quickCoachName} onChange={(e) => setQuickCoachName(e.target.value)} placeholder="e.g. Coach Tarek Adel" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Mobile Phone</Label>
                <Input value={quickCoachPhone} onChange={(e) => setQuickCoachPhone(e.target.value)} placeholder="010..." />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Email [Optional]</Label>
                <Input type="email" value={quickCoachEmail} onChange={(e) => setQuickCoachEmail(e.target.value)} placeholder="Auto-generated if blank" />
              </div>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setQuickAddCoachKind(null)}>Cancel</Button>
            <Button onClick={handleQuickAddCoach} disabled={savingQuickCoach || !quickCoachName.trim()}>
              {savingQuickCoach ? 'Saving...' : quickAddCoachKind === 'instructor' ? 'Save Instructor' : 'Save Trainer'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

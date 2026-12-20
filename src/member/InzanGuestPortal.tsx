import React, { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDocs, limit, query, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { InzanLogo } from '../components/InzanLogo';
import {
  generateInzanGuestWorkout,
  type GuestGender,
  type GuestWorkoutGoal,
  type GuestWorkoutLocation,
} from '../utils/inzanGuestWorkoutGenerator';
import {
  calculateInzanNutritionTargets,
  type InzanNutritionGoal,
  type InzanTrainingFreq,
} from '../utils/inzanNutritionCalculator';
import {
  ArrowLeft,
  Calendar,
  Dumbbell,
  Lock,
  Menu,
  ShieldAlert,
  Sparkles,
  UserCheck,
  Utensils,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

type GuestTab = 'club' | 'schedule' | 'workouts' | 'nutrition';

interface GuestProfile {
  name: string;
  phone: string;
  email: string;
  leadSource: string;
  registeredAt: string;
}

export interface InzanGuestPortalProps {
  onBackToLogin?: () => void;
  initialSource?: string;
  /** When embedded inside MemberPortal for non-member or expired Clients */
  embeddedForClient?: {
    name: string;
    phone?: string;
    email?: string;
    initialSection?: 'workouts' | 'nutrition' | 'schedule' | 'club';
    statusLabel?: string;
  };
}

const STORAGE_KEY = 'inzan_guest_portal_profile_v1';

const REFERRAL_SOURCES = [
  'Walk-in / Passing By',
  'Instagram',
  'Word Of Mouth / Friend',
  'Google',
  'TikTok',
  'Event / Pop-Up',
  'Other',
];

export default function InzanGuestPortal({
  onBackToLogin,
  initialSource,
  embeddedForClient,
}: InzanGuestPortalProps) {
  const [guestProfile, setGuestProfile] = useState<GuestProfile | null>(() => {
    if (embeddedForClient) {
      return {
        name: embeddedForClient.name,
        phone: embeddedForClient.phone || '',
        email: embeddedForClient.email || '',
        leadSource: 'Existing Client',
        registeredAt: new Date().toISOString(),
      };
    }
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  // Registration form
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [leadSource, setLeadSource] = useState(initialSource || 'Walk-in / Passing By');
  const [submitting, setSubmitting] = useState(false);

  // Navigation (slide-push menu only — zero bottom bar)
  const [activeTab, setActiveTab] = useState<GuestTab>(embeddedForClient?.initialSection || 'club');
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Club Schedule & News (public catalog collections)
  const [classesList, setClassesList] = useState<any[]>([]);
  const [loadingSchedule, setLoadingSchedule] = useState(false);
  const [announcementsList, setAnnouncementsList] = useState<any[]>([]);

  // Algorithmic Workout State + Anti-Screenshot Blur Shield
  const [gender, setGender] = useState<GuestGender>('male');
  const [goal, setGoal] = useState<GuestWorkoutGoal>('strength');
  const [durationMin, setDurationMin] = useState<20 | 30 | 45>(30);
  const [location, setLocation] = useState<GuestWorkoutLocation>('home');
  const [isScreenObscured, setIsScreenObscured] = useState(false);

  // Nutrition Teaser State
  const [nutrAge, setNutrAge] = useState('28');
  const [nutrWeight, setNutrWeight] = useState('75');
  const [nutrHeight, setNutrHeight] = useState('175');
  const [nutrActivity, setNutrActivity] = useState<InzanTrainingFreq>('1.55');
  const [nutrGoal, setNutrGoal] = useState<InzanNutritionGoal>('keep');

  useEffect(() => {
    if (activeTab !== 'club') return;
    let cancelled = false;
    getDocs(query(collection(db, 'announcements'), limit(8)))
      .then((snap) => {
        if (cancelled) return;
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) }))
          .sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0));
        setAnnouncementsList(rows.slice(0, 4));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== 'schedule') return;
    let cancelled = false;
    setLoadingSchedule(true);
    getDocs(query(collection(db, 'classSchedules'), limit(60)))
      .then((snap) => {
        if (cancelled) return;
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) }))
          .filter((c) => c.status !== 'cancelled')
          .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
        setClassesList(rows);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingSchedule(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  // Anti-screenshot / print-block defense when viewing algorithmic workouts
  useEffect(() => {
    if (activeTab !== 'workouts') {
      setIsScreenObscured(false);
      return;
    }
    const handleVisibility = () => setIsScreenObscured(document.hidden);
    const handleBlur = () => setIsScreenObscured(true);
    const handleFocus = () => setIsScreenObscured(false);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
    };
  }, [activeTab]);

  const workoutPlan = useMemo(
    () => generateInzanGuestWorkout({ gender, goal, durationMin, location }),
    [gender, goal, durationMin, location]
  );

  const teaserTargets = useMemo(() => {
    return calculateInzanNutritionTargets({
      client: guestProfile?.name || 'Guest',
      sex: gender === 'female' ? 'f' : 'm',
      age: Number(nutrAge) || 28,
      ht: Number(nutrHeight) || 175,
      wt: Number(nutrWeight) || 75,
      freq: nutrActivity,
      type: 'mix',
      int: 'mod',
      goal: nutrGoal,
    });
  }, [guestProfile?.name, nutrAge, gender, nutrWeight, nutrHeight, nutrActivity, nutrGoal]);

  const handleRegisterGuest = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = phone.replace(/\D/g, '');
    if (!name.trim() || digits.length < 8) {
      toast.error('Please enter your full name and a valid phone number.');
      return;
    }
    setSubmitting(true);
    try {
      const id = `guest_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const profile: GuestProfile = {
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim().toLowerCase(),
        leadSource,
        registeredAt: new Date().toISOString(),
      };
      // Write unauthenticated-safe lead payload into pendingAccounts so staff CRM Promotions / Leads picks it up cleanly
      await setDoc(doc(db, 'pendingAccounts', id), {
        id,
        kind: 'guest_lead',
        name: profile.name,
        phone: profile.phone,
        email: profile.email || `${digits}@guest.inzanathletics.com`,
        leadSource: profile.leadSource,
        stage: 'Trial/Visit',
        role: 'client',
        status: 'pending',
        requestedAt: profile.registeredAt,
        createdAt: profile.registeredAt,
      });
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
      } catch {}
      setGuestProfile(profile);
      toast.success('Welcome to INZAN Athletics. Your guest pass & club toolkit are ready.');
    } catch (err: any) {
      // Fallback: let visitor browse club toolkit even if offline while queueing notice
      const fallbackProfile: GuestProfile = {
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim().toLowerCase(),
        leadSource,
        registeredAt: new Date().toISOString(),
      };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(fallbackProfile));
      } catch {}
      setGuestProfile(fallbackProfile);
      toast.info('Welcome to INZAN. Please check in at the front desk if online registration is delayed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!guestProfile) {
    return (
      <div className="inzan-dark-surface min-h-[100dvh] bg-[#1A1A1A] text-white flex flex-col items-center justify-center px-4 py-8">
        <div className="w-full max-w-[440px] space-y-6">
          <div className="flex items-center justify-between">
            {onBackToLogin ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onBackToLogin}
                className="text-zinc-400 hover:text-white gap-1.5 px-2"
              >
                <ArrowLeft className="h-4 w-4" /> Back
              </Button>
            ) : (
              <span />
            )}
            <Badge variant="outline" className="border-[#2B2B2B] text-zinc-400 uppercase tracking-[0.14em] text-[10px]">
              [ GUEST ACCESS ]
            </Badge>
          </div>

          <div className="flex flex-col items-center text-center space-y-3">
            <InzanLogo variant="primary" tone="white" className="h-7 w-auto" />
            <p className="inzan-eyebrow text-zinc-400">[ ENTRANCE REGISTRATION ]</p>
            <h1 className="inzan-display text-xl sm:text-2xl tracking-[0.14em] text-white">
              WELCOME TO INZAN
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-sm">
              What we do is fitness, but we are not defining it. Register for a club tour, drop-in visit, or access INZAN home &amp; travel workouts.
            </p>
          </div>

          <Card className="bg-[#000000]/70 border border-[#2B2B2B] text-white rounded-xl shadow-none">
            <CardContent className="p-5 sm:p-6">
              <form onSubmit={handleRegisterGuest} className="space-y-4">
                <div className="space-y-1.5">
                  <Label className="text-xs text-zinc-300">Full Name *</Label>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                    className="h-11 bg-[#1A1A1A] border-[#2B2B2B] text-white"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-zinc-300">Mobile Phone *</Label>
                  <Input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="010..."
                    className="h-11 bg-[#1A1A1A] border-[#2B2B2B] text-white"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-zinc-300">Email [Optional]</Label>
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="h-11 bg-[#1A1A1A] border-[#2B2B2B] text-white"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-zinc-300">How did you hear about INZAN?</Label>
                  <Select value={leadSource} onValueChange={(v) => setLeadSource(v || 'Walk-in / Passing By')}>
                    <SelectTrigger className="h-11 bg-[#1A1A1A] border-[#2B2B2B] text-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-[#1A1A1A] text-white border-[#2B2B2B] max-w-[calc(100vw-2rem)]">
                      {REFERRAL_SOURCES.map((src) => (
                        <SelectItem key={src} value={src} className="focus:bg-[#2B2B2B] focus:text-white">
                          {src}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 bg-white text-black hover:bg-zinc-200 font-semibold rounded-lg"
                >
                  {submitting ? 'Registering...' : 'Enter INZAN Guest Portal →'}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const navTabs: { id: GuestTab; label: string; icon: React.ReactNode }[] = [
    { id: 'club', label: 'Club & Zones', icon: <Sparkles className="h-4 w-4" /> },
    { id: 'schedule', label: 'Class Schedule', icon: <Calendar className="h-4 w-4" /> },
    { id: 'workouts', label: 'Home / Travel Workouts', icon: <Dumbbell className="h-4 w-4" /> },
    { id: 'nutrition', label: 'Nutrition Calculator', icon: <Utensils className="h-4 w-4" /> },
  ];

  const watermarkText = `${guestProfile.phone || guestProfile.name} · ${new Date().toISOString().slice(0, 10)} · INZAN ATHLETICS`;

  return (
    <div className={embeddedForClient ? 'inzan-dark-surface rounded-xl bg-[#1A1A1A] text-white p-3 sm:p-4 space-y-4' : 'inzan-dark-surface min-h-[100dvh] bg-[#1A1A1A] text-white flex flex-col'}>
      {!embeddedForClient && (
        <header className="border-b border-[#2B2B2B] bg-[#1A1A1A]/95 backdrop-blur-xl min-h-[3.75rem] flex items-center justify-between px-3 sm:px-6 sticky top-0 z-40">
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open guest menu"
              className="h-9 w-9 border border-[#2B2B2B] text-white"
            >
              <Menu className="h-5 w-5" />
            </Button>
            <InzanLogo variant="primary" tone="white" className="h-4 sm:h-5 w-auto" />
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="border-[#2B2B2B] text-zinc-300 text-[10px] uppercase tracking-[0.12em]">
              [ GUEST · {guestProfile.name.split(' ')[0]} ]
            </Badge>
            {onBackToLogin && (
              <Button variant="ghost" size="sm" onClick={onBackToLogin} className="text-xs text-zinc-300">
                Sign In
              </Button>
            )}
          </div>
        </header>
      )}

      {embeddedForClient && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
          {navTabs.map((t) => (
            <Button
              key={t.id}
              type="button"
              size="sm"
              variant={activeTab === t.id ? 'default' : 'outline'}
              onClick={() => setActiveTab(t.id)}
              className="h-9 text-xs gap-1.5"
            >
              {t.icon}
              <span>{t.label}</span>
            </Button>
          ))}
        </div>
      )}

      <main className={embeddedForClient ? 'space-y-4' : 'flex-1 max-w-4xl w-full mx-auto px-4 py-6 space-y-6'}>
        {activeTab === 'club' && (
          <div className="space-y-5">
            <div className="rounded-xl border border-[#2B2B2B] bg-[#000000]/60 p-6">
              <p className="inzan-eyebrow text-zinc-400">[ OUR SPACE · 360° APPROACH ]</p>
              <h2 className="inzan-display text-2xl sm:text-3xl tracking-[0.14em] text-white mt-2">
                TO EACH THEIR OWN.
              </h2>
              <p className="text-sm text-zinc-300 mt-3 max-w-2xl leading-relaxed">
                Fitness is personal. We provide the tools, guidance and programs, and every client&apos;s journey is their own.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-5">
                <div className="border border-[#2B2B2B] p-4 rounded-lg bg-[#1A1A1A]">
                  <p className="inzan-display text-2xl text-white">3000</p>
                  <p className="inzan-eyebrow text-zinc-400 mt-1">SQM</p>
                  <p className="text-xs text-zinc-400 mt-2">State-of-the-art high-performance center.</p>
                </div>
                <div className="border border-[#2B2B2B] p-4 rounded-lg bg-[#1A1A1A]">
                  <p className="inzan-display text-2xl text-white">12</p>
                  <p className="inzan-eyebrow text-zinc-400 mt-1">ZONES</p>
                  <p className="text-xs text-zinc-400 mt-2">Equipped for complete beginners and elite athletes alike.</p>
                </div>
                <div className="border border-[#2B2B2B] p-4 rounded-lg bg-[#1A1A1A]">
                  <p className="inzan-display text-2xl text-white">2×</p>
                  <p className="inzan-eyebrow text-zinc-400 mt-1">HEIGHT</p>
                  <p className="text-xs text-zinc-400 mt-2">Double-height ceilings over an expansive open floor plan.</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Card className="bg-[#1A1A1A] border-[#2B2B2B] text-white">
                <CardHeader>
                  <CardTitle className="text-sm inzan-display">[ SERVICES ]</CardTitle>
                  <CardDescription className="text-zinc-400 text-xs">
                    Private Coaching · Small-Group Classes · SGF Martial Arts · Nutrition Counseling · Earth&apos;s Kitchen
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="bg-[#000000] hover:bg-[#2B2B2B] border-[#2B2B2B] text-white h-9 text-xs"
                    onClick={() => setActiveTab('schedule')}
                  >
                    View Class Schedule →
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="bg-[#000000] hover:bg-[#2B2B2B] border-[#2B2B2B] text-white h-9 text-xs"
                    onClick={() => setActiveTab('workouts')}
                  >
                    Try Home Workout →
                  </Button>
                </CardContent>
              </Card>

              <Card className="bg-[#1A1A1A] border-[#2B2B2B] text-white">
                <CardHeader>
                  <CardTitle className="text-sm inzan-display">[ FRONT DESK TRIAL ]</CardTitle>
                  <CardDescription className="text-zinc-400 text-xs">
                    Your inquiry is logged for our Client Relationship team. Show your name at reception for a guided tour or drop-in session.
                  </CardDescription>
                </CardHeader>
                <CardContent className="text-xs text-zinc-300 flex items-center gap-2">
                  <UserCheck className="h-4 w-4 text-white shrink-0" />
                  <span>Registered under {guestProfile.name} [{guestProfile.phone || 'Guest'}]</span>
                </CardContent>
              </Card>
            </div>

            {announcementsList.length > 0 && (
              <Card className="bg-[#1A1A1A] border-[#2B2B2B] text-white">
                <CardHeader className="pb-2">
                  <p className="inzan-eyebrow text-zinc-400">[ CLUB UPDATES ]</p>
                  <CardTitle className="text-sm inzan-display">CLUB NEWS &amp; ANNOUNCEMENTS</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {announcementsList.map((a) => (
                    <div key={a.id} className="rounded-lg border border-[#2B2B2B] bg-[#000000]/50 p-3 space-y-1">
                      <p className="text-xs font-semibold text-white uppercase tracking-wide">{a.title}</p>
                      {a.body && <p className="text-xs text-zinc-400 leading-relaxed">{a.body}</p>}
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {activeTab === 'schedule' && (
          <Card className="bg-[#1A1A1A] border-[#2B2B2B] text-white">
            <CardHeader>
              <p className="inzan-eyebrow text-zinc-400">[ LIVE TIMETABLE ]</p>
              <CardTitle className="inzan-display text-lg">CLUB SCHEDULE</CardTitle>
              <CardDescription className="text-zinc-400 text-xs">
                Capped small-group classes designed to maintain coaching precision. Speak with Reception to reserve a drop-in spot.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {loadingSchedule ? (
                <p className="text-xs text-zinc-400 py-6 text-center">Loading schedule...</p>
              ) : classesList.length === 0 ? (
                <p className="text-xs text-zinc-400 py-6 text-center">No upcoming group sessions published yet.</p>
              ) : (
                classesList.slice(0, 20).map((cls) => (
                  <div
                    key={cls.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg border border-[#2B2B2B] bg-[#000000]/40"
                  >
                    <div>
                      <p className="font-bold text-sm text-white">{cls.name || cls.className || 'Group Class'}</p>
                      <p className="text-xs text-zinc-400">
                        {cls.date} · {cls.time || cls.startTime} · Coach {cls.instructorName || cls.coachName || 'INZAN Team'}
                      </p>
                    </div>
                    <Badge variant="outline" className="w-fit border-[#2B2B2B] text-zinc-300 text-[10px]">
                      [{cls.branch || 'INZAN Club'}]
                    </Badge>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        )}

        {activeTab === 'workouts' && (
          <div className="space-y-4">
            <Card className="bg-[#1A1A1A] border-[#2B2B2B] text-white print:hidden">
              <CardHeader>
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <p className="inzan-eyebrow text-zinc-400">[ IN-APP ONLY · PROTECTED ]</p>
                    <CardTitle className="inzan-display text-lg mt-1">HOME &amp; TRAVEL GENERATOR</CardTitle>
                  </div>
                  <Badge variant="outline" className="border-amber-500/40 text-amber-300 text-[10px]">
                    [ VIEW IN-APP ONLY · NO PDF EXPORT ]
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <Label className="text-[11px] text-zinc-400">Profile</Label>
                  <Select value={gender} onValueChange={(v) => setGender((v as GuestGender) || 'male')}>
                    <SelectTrigger className="h-9 bg-[#000000] border-[#2B2B2B] text-white text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-[#1A1A1A] text-white border-[#2B2B2B] max-w-[calc(100vw-2rem)]">
                      <SelectItem value="male" className="focus:bg-[#2B2B2B] focus:text-white">Male</SelectItem>
                      <SelectItem value="female" className="focus:bg-[#2B2B2B] focus:text-white">Female</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] text-zinc-400">Focus</Label>
                  <Select value={goal} onValueChange={(v) => setGoal((v as GuestWorkoutGoal) || 'strength')}>
                    <SelectTrigger className="h-9 bg-[#000000] border-[#2B2B2B] text-white text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-[#1A1A1A] text-white border-[#2B2B2B] max-w-[calc(100vw-2rem)]">
                      <SelectItem value="strength" className="focus:bg-[#2B2B2B] focus:text-white">Strength</SelectItem>
                      <SelectItem value="conditioning" className="focus:bg-[#2B2B2B] focus:text-white">Conditioning</SelectItem>
                      <SelectItem value="mobility" className="focus:bg-[#2B2B2B] focus:text-white">Mobility</SelectItem>
                      <SelectItem value="fat_loss" className="focus:bg-[#2B2B2B] focus:text-white">Body Recomp</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] text-zinc-400">Duration</Label>
                  <Select value={String(durationMin)} onValueChange={(v) => setDurationMin(Number(v) as any)}>
                    <SelectTrigger className="h-9 bg-[#000000] border-[#2B2B2B] text-white text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-[#1A1A1A] text-white border-[#2B2B2B] max-w-[calc(100vw-2rem)]">
                      <SelectItem value="20" className="focus:bg-[#2B2B2B] focus:text-white">20 Minutes</SelectItem>
                      <SelectItem value="30" className="focus:bg-[#2B2B2B] focus:text-white">30 Minutes</SelectItem>
                      <SelectItem value="45" className="focus:bg-[#2B2B2B] focus:text-white">45 Minutes</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] text-zinc-400">Location</Label>
                  <Select value={location} onValueChange={(v) => setLocation((v as GuestWorkoutLocation) || 'home')}>
                    <SelectTrigger className="h-9 bg-[#000000] border-[#2B2B2B] text-white text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-[#1A1A1A] text-white border-[#2B2B2B] max-w-[calc(100vw-2rem)]">
                      <SelectItem value="home" className="focus:bg-[#2B2B2B] focus:text-white">Home Space</SelectItem>
                      <SelectItem value="travel_hotel" className="focus:bg-[#2B2B2B] focus:text-white">Travel / Hotel</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </CardContent>
            </Card>

            {/* Protected Workout Container: select-none, no print, dynamic watermark overlay, blur on focus loss */}
            <div
              onContextMenu={(e) => e.preventDefault()}
              className="relative overflow-hidden rounded-xl border border-[#2B2B2B] bg-[#000000] p-5 sm:p-6 select-none print:hidden"
              style={{ WebkitUserSelect: 'none', WebkitTouchCallout: 'none' }}
            >
              {/* Subtle repeating diagonal watermark (12% opacity per Brand Book watermark restraint) */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex flex-col justify-around items-center opacity-[0.11] -rotate-12 select-none"
              >
                {[0, 1, 2].map((idx) => (
                  <p key={idx} className="font-mono text-xs tracking-[0.2em] uppercase text-white whitespace-nowrap">
                    {watermarkText}
                  </p>
                ))}
              </div>

              {isScreenObscured && (
                <div className="absolute inset-0 z-20 bg-black/95 backdrop-blur-xl flex flex-col items-center justify-center p-6 text-center">
                  <ShieldAlert className="h-8 w-8 text-white mb-2" />
                  <p className="inzan-display text-sm text-white">SCREEN PROTECTION ACTIVE</p>
                  <p className="text-xs text-zinc-400 mt-1">Return focus to INZAN Athletics to continue viewing your session.</p>
                </div>
              )}

              <div className="relative z-10 space-y-5">
                <div className="border-b border-[#2B2B2B] pb-3">
                  <p className="inzan-eyebrow text-zinc-400">[ GENERATED PROTOCOL ]</p>
                  <h3 className="inzan-display text-xl text-white mt-1">{workoutPlan.headline}</h3>
                  <p className="text-xs text-zinc-400 mt-1">{workoutPlan.subtitle}</p>
                </div>

                {workoutPlan.blocks.map((block) => (
                  <div key={block.blockCode} className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inzan-eyebrow text-white">
                        {block.blockCode} · {block.title}
                      </span>
                      <span className="font-mono text-zinc-400">[{block.durationLabel}]</span>
                    </div>
                    <div className="space-y-2">
                      {block.exercises.map((ex, i) => (
                        <div key={i} className="rounded-lg border border-[#2B2B2B] bg-[#1A1A1A]/90 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-semibold text-sm text-white">{ex.name}</p>
                            <span className="text-xs font-mono text-zinc-300">
                              {ex.setsReps} · Rest {ex.rest}
                            </span>
                          </div>
                          <p className="text-xs text-zinc-400 mt-1">{ex.cue}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}

                <p className="text-xs text-zinc-400 border-t border-[#2B2B2B] pt-3 italic">
                  {workoutPlan.coachingNote}
                </p>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'nutrition' && (
          <div className="space-y-4">
            <Card className="bg-[#1A1A1A] border-[#2B2B2B] text-white">
              <CardHeader>
                <p className="inzan-eyebrow text-zinc-400">[ NUTRITION TEASER ]</p>
                <CardTitle className="inzan-display text-lg">DAILY CALORIE &amp; MACRO CALCULATOR</CardTitle>
                <CardDescription className="text-zinc-400 text-xs">
                  Guidance that supports training and recovery, without diet culture.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="space-y-1 min-w-0">
                      <Label className="text-[11px] text-zinc-400">Age</Label>
                      <Input type="number" value={nutrAge} onChange={(e) => setNutrAge(e.target.value)} className="h-10 bg-[#000000] border-[#2B2B2B] text-white" />
                    </div>
                    <div className="space-y-1 min-w-0">
                      <Label className="text-[11px] text-zinc-400">Weight [kg]</Label>
                      <Input type="number" value={nutrWeight} onChange={(e) => setNutrWeight(e.target.value)} className="h-10 bg-[#000000] border-[#2B2B2B] text-white" />
                    </div>
                    <div className="space-y-1 min-w-0">
                      <Label className="text-[11px] text-zinc-400">Height [cm]</Label>
                      <Input type="number" value={nutrHeight} onChange={(e) => setNutrHeight(e.target.value)} className="h-10 bg-[#000000] border-[#2B2B2B] text-white" />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1 min-w-0">
                      <Label className="text-[11px] text-zinc-400">Activity</Label>
                      <Select value={nutrActivity} onValueChange={(v) => setNutrActivity(v as InzanTrainingFreq)}>
                        <SelectTrigger className="h-10 w-full bg-[#000000] border-[#2B2B2B] text-white text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="bg-[#1A1A1A] text-white border-[#2B2B2B] max-w-[calc(100vw-2rem)]">
                          <SelectItem value="1.2" className="focus:bg-[#2B2B2B] focus:text-white">Sedentary [0-1d/wk]</SelectItem>
                          <SelectItem value="1.375" className="focus:bg-[#2B2B2B] focus:text-white">Light [1-3d/wk]</SelectItem>
                          <SelectItem value="1.55" className="focus:bg-[#2B2B2B] focus:text-white">Moderate [3-5d/wk]</SelectItem>
                          <SelectItem value="1.725" className="focus:bg-[#2B2B2B] focus:text-white">Very Active [6-7d/wk]</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1 min-w-0">
                      <Label className="text-[11px] text-zinc-400">Goal</Label>
                      <Select value={nutrGoal} onValueChange={(v) => setNutrGoal(v as InzanNutritionGoal)}>
                        <SelectTrigger className="h-10 w-full bg-[#000000] border-[#2B2B2B] text-white text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="bg-[#1A1A1A] text-white border-[#2B2B2B] max-w-[calc(100vw-2rem)]">
                          <SelectItem value="loss" className="focus:bg-[#2B2B2B] focus:text-white">Lean Cut [Fat Loss]</SelectItem>
                          <SelectItem value="keep" className="focus:bg-[#2B2B2B] focus:text-white">Maintenance / Recomp</SelectItem>
                          <SelectItem value="gain" className="focus:bg-[#2B2B2B] focus:text-white">Strength &amp; Muscle Gain</SelectItem>
                          <SelectItem value="perf" className="focus:bg-[#2B2B2B] focus:text-white">Athletic Performance</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2">
                  <div className="border border-[#2B2B2B] rounded-lg p-3 bg-[#000000]/60 min-w-0">
                    <p className="inzan-eyebrow text-zinc-400">DAILY ENERGY</p>
                    <p className="inzan-display text-lg sm:text-xl text-white mt-1 truncate">{teaserTargets.kcal.toLocaleString()}</p>
                    <p className="text-[11px] text-zinc-400">kcal / day</p>
                  </div>
                  <div className="border border-[#2B2B2B] rounded-lg p-3 bg-[#000000]/60 min-w-0">
                    <p className="inzan-eyebrow text-zinc-400">PROTEIN</p>
                    <p className="inzan-display text-lg sm:text-xl text-white mt-1 truncate">{teaserTargets.protein}G</p>
                    <p className="text-[11px] text-zinc-400">{teaserTargets.gPerKg.toFixed(1)} g/kg</p>
                  </div>
                  <div className="border border-[#2B2B2B] rounded-lg p-3 bg-[#000000]/60 min-w-0">
                    <p className="inzan-eyebrow text-zinc-400">CARBS</p>
                    <p className="inzan-display text-lg sm:text-xl text-white mt-1 truncate">{teaserTargets.carb}G</p>
                    <p className="text-[11px] text-zinc-400">{(teaserTargets.carb * 4).toLocaleString()} kcal</p>
                  </div>
                  <div className="border border-[#2B2B2B] rounded-lg p-3 bg-[#000000]/60 min-w-0">
                    <p className="inzan-eyebrow text-zinc-400">FATS</p>
                    <p className="inzan-display text-lg sm:text-xl text-white mt-1 truncate">{teaserTargets.fat}G</p>
                    <p className="text-[11px] text-zinc-400">{teaserTargets.waterLiters.toFixed(1)}L water</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-[#000000] border border-[#2B2B2B] text-white">
              <CardContent className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <Lock className="h-5 w-5 text-zinc-300 mt-0.5 shrink-0" />
                  <div>
                    <p className="inzan-eyebrow text-white">[ FULL NUTRITION GUIDELINES · ACTIVE MEMBERS ONLY ]</p>
                    <p className="text-xs text-zinc-400 mt-1">
                      Complete INZAN Portion Exchange Tables, Dietitian Consultations, and InBody progression tracking unlock with an active membership.
                    </p>
                  </div>
                </div>
                <Badge variant="outline" className="w-fit border-[#2B2B2B] text-zinc-300 text-[10px]">
                  VISIT FRONT DESK
                </Badge>
              </CardContent>
            </Card>
          </div>
        )}
      </main>

      {/* Slide-Push Guest Drawer */}
      {!embeddedForClient && drawerOpen && (
        <div className="fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-black/75 backdrop-blur-xs" onClick={() => setDrawerOpen(false)} />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full bg-[#1A1A1A] border-r border-[#2B2B2B] flex flex-col animate-in slide-in-from-left duration-200">
            <div className="p-4 border-b border-[#2B2B2B] flex items-center justify-between">
              <InzanLogo variant="primary" tone="white" className="h-4 w-auto" />
              <Button variant="ghost" size="icon" className="h-8 w-8 text-white" onClick={() => setDrawerOpen(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex-1 p-3 space-y-1">
              <div className="inzan-eyebrow text-zinc-400 px-3 py-1">[ GUEST MENU ]</div>
              {navTabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setDrawerOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors ${
                    activeTab === item.id ? 'bg-white text-black' : 'text-zinc-300 hover:bg-[#2B2B2B]'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
            {onBackToLogin && (
              <div className="p-3 border-t border-[#2B2B2B]">
                <Button variant="outline" size="sm" onClick={onBackToLogin} className="w-full bg-[#000000] hover:bg-[#2B2B2B] border-[#2B2B2B] text-white">
                  Sign In as Client or Team
                </Button>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

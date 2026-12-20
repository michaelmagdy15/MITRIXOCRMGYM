import React, { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Users,
  UserPlus,
  Package,
  ShieldCheck,
  MapPin,
  Dumbbell,
  Calendar,
  Sparkles,
  CheckCircle2,
  Loader2,
  ArrowRight,
  SlidersHorizontal,
} from 'lucide-react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAppContext } from '../context';
import {
  getDepartmentForJobTitle,
  getScopedManagementHubCapabilities,
  getSystemRoleForJobTitle,
  INZAN_JOB_TITLES,
} from '../utils/inzanOrg';
import { getRecommendedTemplateIdForJobTitle } from '../utils/permissions';
import type { InzanDepartment, InzanJobTitle } from '../types';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';

interface InzanManagementHubProps {
  onNavigateTab: (tab: string) => void;
}

export default function InzanManagementHub({ onNavigateTab }: InzanManagementHubProps) {
  const { currentUser, coaches, addCoach, users, inviteUser } = useAppContext();
  const caps = getScopedManagementHubCapabilities(currentUser as any);

  // Add Trainer / Instructor Modal State
  const [coachModalKind, setCoachModalKind] = useState<'trainer' | 'instructor' | null>(null);
  const [coachName, setCoachName] = useState('');
  const [coachPhone, setCoachPhone] = useState('');
  const [coachEmail, setCoachEmail] = useState('');
  const [coachTrainerType, setCoachTrainerType] = useState<'Full-Time' | 'Part-Time'>('Full-Time');
  const [createPortalLogin, setCreatePortalLogin] = useState(true);
  const [savingCoach, setSavingCoach] = useState(false);

  // Inline Add Scoped Department Staff Modal (Sales / Operations / Experience / Marketing / Finance)
  const [staffModalDept, setStaffModalDept] = useState<InzanDepartment | null>(null);
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffJobTitle, setStaffJobTitle] = useState<InzanJobTitle | ''>('');
  const [savingStaff, setSavingStaff] = useState(false);

  // Smart Locker 100m Geofence Settings (stored in public settings/club_info so Client App can read safely)
  const [geoEnforced, setGeoEnforced] = useState(false);
  const [geoLat, setGeoLat] = useState('30.0254');
  const [geoLng, setGeoLng] = useState('31.4918');
  const [geoRadius, setGeoRadius] = useState('100');
  const [savingGeo, setSavingGeo] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getDoc(doc(db, 'settings', 'club_info'))
      .then((snap) => {
        if (cancelled || !snap.exists()) return;
        const lg = (snap.data() as any)?.lockerGeofence;
        if (lg) {
          setGeoEnforced(Boolean(lg.enforced));
          if (lg.lat !== undefined) setGeoLat(String(lg.lat));
          if (lg.lng !== undefined) setGeoLng(String(lg.lng));
          if (lg.radiusMeters !== undefined) setGeoRadius(String(lg.radiusMeters));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSaveCoach = async () => {
    if (!coachName.trim() || !coachModalKind) {
      toast.error('Please enter a full name.');
      return;
    }
    setSavingCoach(true);
    try {
      const specialties =
        coachModalKind === 'instructor' ? ['Group Classes'] : ['Personal Training'];
      await addCoach({
        name: coachName.trim(),
        phone: coachPhone.trim() || undefined,
        email: coachEmail.trim() || undefined,
        active: createPortalLogin,
        specialties,
        trainerType: coachTrainerType,
      } as any);

      toast.success(
        createPortalLogin
          ? `${coachModalKind === 'instructor' ? 'Instructor' : 'Trainer'} added & Team portal login initialized [Default PIN: 12345678].`
          : `${coachModalKind === 'instructor' ? 'Instructor' : 'Trainer'} added to Fitness roster.`
      );
      setCoachModalKind(null);
      setCoachName('');
      setCoachPhone('');
      setCoachEmail('');
      setCoachTrainerType('Full-Time');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to add fitness team member.');
    } finally {
      setSavingCoach(false);
    }
  };

  const openStaffModalForDept = (dept: InzanDepartment) => {
    const titles = INZAN_JOB_TITLES[dept] || [];
    const defaultTitle =
      dept === 'Sales'
        ? 'Client Relationship Manager'
        : dept === 'Experience'
          ? 'Front Desk'
          : dept === 'Operations'
            ? 'Floor Manager I'
            : titles[0] || '';
    setStaffModalDept(dept);
    setStaffJobTitle(defaultTitle as InzanJobTitle);
    setStaffName('');
    setStaffEmail('');
    setStaffPhone('');
  };

  const handleSaveScopedStaff = async () => {
    if (!staffModalDept || !staffName.trim() || !staffEmail.trim() || !staffJobTitle) {
      toast.error('Please enter full name, email, and role.');
      return;
    }
    setSavingStaff(true);
    try {
      const role = getSystemRoleForJobTitle(staffJobTitle as InzanJobTitle);
      const dept = getDepartmentForJobTitle(staffJobTitle as InzanJobTitle);
      const templateId = getRecommendedTemplateIdForJobTitle(staffJobTitle) || '';
      await inviteUser(staffEmail.trim().toLowerCase(), role, staffName.trim(), staffPhone.trim(), templateId, {
        department: dept,
        jobTitle: staffJobTitle,
        uiModePolicy: 'simple_only',
        branch: currentUser?.branch || undefined,
      });
      toast.success(`${staffName.trim()} [${staffJobTitle}] invited! Default password: 12345678.`);
      setStaffModalDept(null);
      setStaffName('');
      setStaffEmail('');
      setStaffPhone('');
    } catch (err: any) {
      toast.error(err?.message || 'Could not invite team member.');
    } finally {
      setSavingStaff(false);
    }
  };

  const handleSaveGeofence = async () => {
    setSavingGeo(true);
    try {
      const lat = Number(geoLat);
      const lng = Number(geoLng);
      const radiusMeters = Math.max(25, Math.min(2000, Number(geoRadius) || 100));
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        toast.error('Please enter valid GPS latitude and longitude coordinates.');
        setSavingGeo(false);
        return;
      }
      await setDoc(
        doc(db, 'settings', 'club_info'),
        {
          lockerGeofence: {
            lat,
            lng,
            radiusMeters,
            enforced: geoEnforced,
            updatedAt: new Date().toISOString(),
            updatedBy: currentUser?.email || currentUser?.name || 'Manager',
          },
        },
        { merge: true }
      );
      toast.success(
        geoEnforced
          ? `100m Smart Locker Geofence active [${radiusMeters}m radius].`
          : 'Smart Locker GPS Geofence saved [Advisory mode].'
      );
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save geofence settings.');
    } finally {
      setSavingGeo(false);
    }
  };

  if (!caps.hasAnyAccess) {
    return (
      <Card className="border-border bg-card">
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          Management Hub actions are scoped to Department Managers, GM, and Executive leadership.
        </CardContent>
      </Card>
    );
  }

  const activeCoachesCount = coaches.filter((c) => c.active !== false).length;
  const activeSalesCount = users.filter(
    (u) => u.department === 'Sales' && u.status !== 'nonworking'
  ).length;

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Header */}
      <div className="rounded-xl border border-border bg-card p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="inzan-eyebrow text-muted-foreground">[ SELF-SERVICE RESOURCE CENTER ]</p>
            <h1 className="inzan-display text-xl sm:text-2xl font-normal tracking-[0.14em] text-foreground mt-1">
              MANAGEMENT HUB
            </h1>
            <p className="text-xs sm:text-sm text-muted-foreground mt-1.5 max-w-2xl">
              Scoped operational controls for <strong className="text-foreground">{currentUser?.jobTitle || currentUser?.role}</strong>. Add team members, manage schedules, and configure workflows without technical assistance.
            </p>
          </div>
          <Badge variant="outline" className="w-fit uppercase tracking-[0.12em] text-[10px] font-semibold px-3 py-1">
            [{caps.tier.replace('_', ' ')}]
          </Badge>
        </div>
      </div>

      {/* Role-Scoped Action Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {caps.canAddTrainers && (
          <Card className="border-border bg-card hover:border-foreground/30 transition-colors">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <span className="inzan-eyebrow text-muted-foreground">[ FITNESS · PT ]</span>
                <Dumbbell className="h-4 w-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-base font-bold mt-1">Add Personal Trainer</CardTitle>
              <CardDescription className="text-xs">
                Register a new trainer on the active roster [{activeCoachesCount} active] and initialize their Team portal login.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                className="w-full h-10 font-semibold gap-2"
                onClick={() => {
                  setCreatePortalLogin(true);
                  setCoachModalKind('trainer');
                }}
              >
                <UserPlus className="h-4 w-4" />+ Add Trainer
              </Button>
            </CardContent>
          </Card>
        )}

        {caps.canAddInstructors && (
          <Card className="border-border bg-card hover:border-foreground/30 transition-colors">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <span className="inzan-eyebrow text-muted-foreground">[ STUDIO · CLASSES ]</span>
                <Sparkles className="h-4 w-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-base font-bold mt-1">Add Class Instructor</CardTitle>
              <CardDescription className="text-xs">
                Onboard a Group Class / Studio instructor so Studio Managers can assign them directly on Schedules.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                variant="outline"
                className="w-full h-10 font-semibold gap-2"
                onClick={() => {
                  setCreatePortalLogin(true);
                  setCoachModalKind('instructor');
                }}
              >
                <UserPlus className="h-4 w-4" />+ Add Instructor
              </Button>
            </CardContent>
          </Card>
        )}

        {(caps.canAddSalesTeam || caps.canAddAnyStaff) && (
          <Card className="border-border bg-card hover:border-foreground/30 transition-colors">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <span className="inzan-eyebrow text-muted-foreground">
                  {caps.canAddAnyStaff ? '[ ALL DEPARTMENTS ]' : '[ SALES TEAM ]'}
                </span>
                <Users className="h-4 w-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-base font-bold mt-1">
                {caps.canAddAnyStaff ? 'Team Addition & Roster' : 'Add & Manage Sales Team'}
              </CardTitle>
              <CardDescription className="text-xs">
                {caps.canAddAnyStaff
                  ? 'Add staff straight into any INZAN department with role-locked permissions, or audit ghost accounts.'
                  : `Add Client Relationship Managers [${activeSalesCount} active in Sales] directly from here.`}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <Button
                className="flex-1 h-10 font-semibold gap-1.5"
                onClick={() => openStaffModalForDept('Sales')}
              >
                <UserPlus className="h-4 w-4" />+ Add Sales Rep
              </Button>
              {caps.canAddAnyStaff && (
                <Button variant="outline" className="h-10 font-semibold gap-1.5" onClick={() => onNavigateTab('users')}>
                  Full Roster <ArrowRight className="h-4 w-4" />
                </Button>
              )}
            </CardContent>
          </Card>
        )}

        {(caps.canAddOperationsTeam || caps.canAddExperienceTeam || caps.canAddMarketingTeam || caps.canAddFinanceTeam) && (
          <Card className="border-border bg-card hover:border-foreground/30 transition-colors">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <span className="inzan-eyebrow text-muted-foreground">[ SCOPED ADDITION ]</span>
                <UserPlus className="h-4 w-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-base font-bold mt-1">Add Department Staff</CardTitle>
              <CardDescription className="text-xs">
                Invite staff straight into your department without needing Admin Settings.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {caps.canAddOperationsTeam && (
                <Button variant="outline" size="sm" className="h-9 text-xs font-semibold gap-1" onClick={() => openStaffModalForDept('Operations')}>
                  <UserPlus className="h-3.5 w-3.5" />+ Ops / Housekeeping
                </Button>
              )}
              {caps.canAddExperienceTeam && (
                <Button variant="outline" size="sm" className="h-9 text-xs font-semibold gap-1" onClick={() => openStaffModalForDept('Experience')}>
                  <UserPlus className="h-3.5 w-3.5" />+ Front Desk
                </Button>
              )}
              {caps.canAddMarketingTeam && (
                <Button variant="outline" size="sm" className="h-9 text-xs font-semibold gap-1" onClick={() => openStaffModalForDept('Marketing')}>
                  <UserPlus className="h-3.5 w-3.5" />+ Marketing
                </Button>
              )}
              {caps.canAddFinanceTeam && (
                <Button variant="outline" size="sm" className="h-9 text-xs font-semibold gap-1" onClick={() => openStaffModalForDept('Finance')}>
                  <UserPlus className="h-3.5 w-3.5" />+ Finance
                </Button>
              )}
            </CardContent>
          </Card>
        )}

        {caps.canManageClasses && (
          <Card className="border-border bg-card hover:border-foreground/30 transition-colors">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <span className="inzan-eyebrow text-muted-foreground">[ TIMETABLE ]</span>
                <Calendar className="h-4 w-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-base font-bold mt-1">Schedules & Studio</CardTitle>
              <CardDescription className="text-xs">
                Manage group class timetables, PT session calendars, capacities, and instructor assignments.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="outline" className="w-full h-10 font-semibold gap-2" onClick={() => onNavigateTab('calendar')}>
                Open Schedules <ArrowRight className="h-4 w-4" />
              </Button>
            </CardContent>
          </Card>
        )}

        {caps.canManagePackages && (
          <Card className="border-border bg-card hover:border-foreground/30 transition-colors">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <span className="inzan-eyebrow text-muted-foreground">[ PRICING & OFFERS ]</span>
                <Package className="h-4 w-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-base font-bold mt-1">Packages & Discounts</CardTitle>
              <CardDescription className="text-xs">
                Audit exact membership pricing, PT tiers, time restrictions, and approved discount rules.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="outline" className="w-full h-10 font-semibold gap-2" onClick={() => onNavigateTab('packages')}>
                Manage Packages <ArrowRight className="h-4 w-4" />
              </Button>
            </CardContent>
          </Card>
        )}

        {caps.canConfigureApprovals && (
          <Card className="border-border bg-card hover:border-foreground/30 transition-colors">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <span className="inzan-eyebrow text-muted-foreground">[ GOVERNANCE ]</span>
                <ShieldCheck className="h-4 w-4 text-muted-foreground" />
              </div>
              <CardTitle className="text-base font-bold mt-1">Multi-Stage Approvals</CardTitle>
              <CardDescription className="text-xs">
                Review biometric sign-offs and configure branch approval chains on Desktop.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="outline" className="w-full h-10 font-semibold gap-2" onClick={() => onNavigateTab('pending-approvals')}>
                Open Approvals Hub <ArrowRight className="h-4 w-4" />
              </Button>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Executive / GM 100m Smart Locker Geofence Control */}
      {caps.canConfigureApprovals && (
        <Card className="border-border bg-card">
          <CardHeader className="pb-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="inzan-eyebrow text-muted-foreground">[ FACILITY ACCESS · PROXIMITY ]</p>
                <CardTitle className="text-base font-bold flex items-center gap-2 mt-1">
                  <MapPin className="h-4 w-4" />
                  Smart Locker 100m GPS Geofence
                </CardTitle>
                <CardDescription className="text-xs mt-0.5">
                  Prevent remote locker hoarding by requiring Clients to be within radius of INZAN Athletics when booking or unlocking lockers.
                </CardDescription>
              </div>
              <div className="flex items-center gap-2.5">
                <Label htmlFor="geo-enforce" className="text-xs font-semibold">
                  Enforce 100m Lock
                </Label>
                <Switch id="geo-enforce" checked={geoEnforced} onCheckedChange={setGeoEnforced} />
              </div>
            </div>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div className="space-y-1">
              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Club Latitude</Label>
              <Input value={geoLat} onChange={(e) => setGeoLat(e.target.value)} className="h-9 font-mono text-xs" />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Club Longitude</Label>
              <Input value={geoLng} onChange={(e) => setGeoLng(e.target.value)} className="h-9 font-mono text-xs" />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Radius [Meters]</Label>
              <Input type="number" value={geoRadius} onChange={(e) => setGeoRadius(e.target.value)} className="h-9 font-mono text-xs" />
            </div>
            <Button onClick={handleSaveGeofence} disabled={savingGeo} className="h-9 gap-1.5 text-xs font-semibold">
              {savingGeo ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              Save Geofence
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Quick Add Trainer / Instructor Modal */}
      <Dialog open={coachModalKind !== null} onOpenChange={(o) => !o && setCoachModalKind(null)}>
        <DialogContent className="sm:max-w-md border-border bg-card">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4" />
              {coachModalKind === 'instructor' ? 'Add Class Instructor' : 'Add Personal Trainer'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Adds directly to the Fitness roster so they can immediately be scheduled and tracked on leaderboards.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Full Name *</Label>
              <Input
                value={coachName}
                onChange={(e) => setCoachName(e.target.value)}
                placeholder="e.g. Coach Tarek Mansour"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Phone</Label>
                <Input
                  value={coachPhone}
                  onChange={(e) => setCoachPhone(e.target.value)}
                  placeholder="010..."
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Email [Optional]</Label>
                <Input
                  type="email"
                  value={coachEmail}
                  onChange={(e) => setCoachEmail(e.target.value)}
                  placeholder="coach@inzan.com"
                />
              </div>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-border p-3 bg-muted/20">
              <div>
                <p className="text-xs font-semibold">Initialize Team Portal Login</p>
                <p className="text-[11px] text-muted-foreground">Auto-generates Team Coach ID with default password 12345678</p>
              </div>
              <Switch checked={createPortalLogin} onCheckedChange={setCreatePortalLogin} />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setCoachModalKind(null)}>
              Cancel
            </Button>
            <Button onClick={handleSaveCoach} disabled={savingCoach || !coachName.trim()}>
              {savingCoach && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              {coachModalKind === 'instructor' ? 'Save Instructor' : 'Save Trainer'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Scoped Add Department Staff Modal (Sales / Ops / Experience / Marketing / Finance) */}
      <Dialog open={staffModalDept !== null} onOpenChange={(o) => !o && setStaffModalDept(null)}>
        <DialogContent className="sm:max-w-md border-border bg-card">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserPlus className="h-4 w-4" />
              Add {staffModalDept || 'Department'} Team Member
            </DialogTitle>
            <DialogDescription className="text-xs">
              Creates a Simple-Mode portal account pre-locked to the selected INZAN job title &amp; department permissions.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Department</Label>
              <Select
                value={staffModalDept || 'Sales'}
                disabled={!caps.canAddAnyStaff}
                onValueChange={(v) => {
                  const dept = v as InzanDepartment;
                  setStaffModalDept(dept);
                  const first = (INZAN_JOB_TITLES[dept] || [])[0] || '';
                  setStaffJobTitle(first as InzanJobTitle);
                }}
              >
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {caps.scopedDepartments.map((d) => (
                    <SelectItem key={d} value={d}>{d}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Role / Job Title *</Label>
              <Select value={staffJobTitle} onValueChange={(v) => setStaffJobTitle(v as InzanJobTitle)}>
                <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="Choose role..." /></SelectTrigger>
                <SelectContent>
                  {(staffModalDept ? INZAN_JOB_TITLES[staffModalDept] : []).map((t) => (
                    <SelectItem key={t} value={t}>{t}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Full Name *</Label>
              <Input value={staffName} onChange={(e) => setStaffName(e.target.value)} placeholder="e.g. Omar Hassan" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Login Email *</Label>
                <Input type="email" value={staffEmail} onChange={(e) => setStaffEmail(e.target.value)} placeholder="omar@inzanathletics.com" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Mobile Phone</Label>
                <Input value={staffPhone} onChange={(e) => setStaffPhone(e.target.value)} placeholder="010..." />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Default initial password is <span className="font-mono font-semibold text-foreground">12345678</span> (forced change on first sign-in).
            </p>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setStaffModalDept(null)}>Cancel</Button>
            <Button onClick={handleSaveScopedStaff} disabled={savingStaff || !staffName.trim() || !staffEmail.trim()}>
              {savingStaff && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              Create Account
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { db, getTenantId } from '../firebase';
import { collection, query, where, getDocs, doc, updateDoc, addDoc } from 'firebase/firestore';
import { Client, PTPackageRecord } from '../types';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Users, Search, Phone, Minus, CheckCircle2, AlertTriangle, Activity, TrendingUp, Flame, MessageSquare } from 'lucide-react';
import { format, parseISO, differenceInDays, isAfter } from 'date-fns';
import { openWhatsAppChat } from '../utils/whatsappTemplates';
import { useTheme } from '../contexts/ThemeContext';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import MemberInBodyPanel from '../components/MemberInBodyPanel';
import { buildAthleteQuickBrief } from '../utils/liveWorkoutSync';

export default function CoachClients({ 
  onStartFloor 
}: { 
  onStartFloor?: (client?: Client) => void; 
} = {}) {
  const { currentUser } = useAuth();
  const { theme } = useTheme();
  const isInzan = useMemo(() => {
    const t = getTenantId().toLowerCase();
    return t.includes('inzan') || t === 'db-inzanathletics' || t === 'default';
  }, []);
  const isFitnessManagerOrAdmin = useMemo(() => {
    if (!currentUser) return false;
    const roleStr = String(currentUser.role || '').toLowerCase();
    const specStr = String((currentUser as any).specialty || '').toLowerCase();
    return (
      roleStr === 'fitness_manager' ||
      roleStr === 'admin' ||
      roleStr === 'crm_admin' ||
      roleStr === 'super_admin' ||
      roleStr === 'manager' ||
      specStr.includes('fitness manager')
    );
  }, [currentUser]);
  const [activeTab, setActiveTab] = useState<'my-clients' | 'all-members'>('my-clients');
  const [quickFilter, setQuickFilter] = useState<'all' | 'low-balance' | 'inactive'>('all');
  const [myClients, setMyClients] = useState<Client[]>([]);
  const [allMembers, setAllMembers] = useState<Client[]>([]);
  const [lastSessionMap, setLastSessionMap] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  // Manual deduction modal state
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const [deductionNotes, setDeductionNotes] = useState('');
  const [isDeducting, setIsDeducting] = useState(false);
  const [deductionSuccess, setDeductionSuccess] = useState(false);

  // Performance modal state
  const [selectedPerformanceClient, setSelectedPerformanceClient] = useState<Client | null>(null);
  const [performanceTab, setPerformanceTab] = useState<'history' | 'log' | 'inbody'>('history');
  const [performanceHistory, setPerformanceHistory] = useState<any[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // New Performance Log Form State
  const [logWeight, setLogWeight] = useState('');
  const [logNutrition, setLogNutrition] = useState('');
  const [logWorkoutNotes, setLogWorkoutNotes] = useState('');
  const [logPrs, setLogPrs] = useState<{ exercise: string; weight: string; reps: string }[]>([]);
  const [isSavingPerformance, setIsSavingPerformance] = useState(false);

  // Fetch coach's clients (sessions + PT package coach assignment + Fitness Manager assigned clients & assessments)
  const fetchMyClients = async () => {
    if (!currentUser) return;
    try {
      const coachId = currentUser.id;
      const coachCustomId = currentUser.coachId || '';
      const coachEmail = (currentUser.email || '').trim().toLowerCase();
      const coachName = (currentUser.name || '').trim();
      const coachNameLower = coachName.toLowerCase();

      // Resolve any coaches-collection document IDs linked to this user
      const linkedCoachDocIds = new Set<string>();
      try {
        const coachesSnap = await getDocs(collection(db, 'coaches'));
        coachesSnap.docs.forEach(d => {
          const data = d.data() as any;
          const dName = String(data.name || '').trim().toLowerCase();
          const dEmail = String(data.email || '').trim().toLowerCase();
          if (
            data.userId === coachId ||
            d.id === coachId ||
            (coachCustomId && (data.coachId === coachCustomId || d.id === coachCustomId)) ||
            (coachNameLower && dName === coachNameLower) ||
            (coachEmail && dEmail === coachEmail)
          ) {
            linkedCoachDocIds.add(d.id);
          }
        });
      } catch {}

      const queries: Promise<any>[] = [
        getDocs(query(collection(db, 'sessions'), where('trainerId', '==', coachId))),
        getDocs(query(collection(db, 'sessions'), where('coachId', '==', coachId))),
        getDocs(query(collection(db, 'assessments'), where('assignedCoachId', '==', coachId))),
        getDocs(query(collection(db, 'clients'), where('assignedCoachId', '==', coachId))),
        getDocs(query(collection(db, 'clients'), where('assignedTo', '==', coachId))),
      ];
      if (coachCustomId) {
        queries.push(getDocs(query(collection(db, 'clients'), where('assignedCoachId', '==', coachCustomId))));
        queries.push(getDocs(query(collection(db, 'clients'), where('assignedCoachCustomId', '==', coachCustomId))));
      }
      linkedCoachDocIds.forEach(docId => {
        queries.push(getDocs(query(collection(db, 'clients'), where('assignedCoachId', '==', docId))));
        queries.push(getDocs(query(collection(db, 'clients'), where('assignedCoachDocId', '==', docId))));
        queries.push(getDocs(query(collection(db, 'clients'), where('assignedTo', '==', docId))));
      });
      if (coachEmail) {
        queries.push(getDocs(query(collection(db, 'clients'), where('assignedCoachEmail', '==', coachEmail))));
      }
      if (coachName) {
        queries.push(getDocs(query(collection(db, 'clients'), where('assignedCoachName', '==', coachName))));
        queries.push(getDocs(query(collection(db, 'clients'), where('trainerName', '==', coachName))));
        queries.push(getDocs(query(collection(db, 'clients'), where('coach', '==', coachName))));
      }

      const [
        sessionsSnap1,
        sessionsSnap2,
        assignedAssessmentsSnap,
        ...clientSnaps
      ] = await Promise.all(queries);

      const lastMap: Record<string, string> = {};
      const sessionDocs = [...sessionsSnap1.docs, ...sessionsSnap2.docs];
      sessionDocs.forEach(d => {
        const data = d.data();
        const cid = data.clientId as string;
        const dt = data.date as string;
        const st = data.status as string;
        if (cid && dt && (!st || st === 'Attended' || st === 'Completed')) {
          if (!lastMap[cid] || dt > lastMap[cid]) {
            lastMap[cid] = dt;
          }
        }
      });
      setLastSessionMap(lastMap);

      const directClientMap = new Map<string, Client>();
      clientSnaps.forEach(snap => {
        snap?.docs?.forEach((d: any) => {
          directClientMap.set(d.id, { ...d.data(), id: d.id } as Client);
        });
      });

      // Also scan active clients for PT packages where trainerName / coachName / coachId matches this coach
      try {
        const activeSnap = await getDocs(query(collection(db, 'clients'), where('status', '==', 'Active')));
        activeSnap.docs.forEach(d => {
          if (directClientMap.has(d.id)) return;
          const c = { ...d.data(), id: d.id } as Client;
          const matchesProfile =
            c.assignedCoachId === coachId ||
            (c as any).assignedTo === coachId ||
            (coachCustomId && (c.assignedCoachId === coachCustomId || (c as any).assignedCoachCustomId === coachCustomId)) ||
            (c.assignedCoachId && linkedCoachDocIds.has(c.assignedCoachId)) ||
            ((c as any).assignedCoachDocId && linkedCoachDocIds.has((c as any).assignedCoachDocId)) ||
            ((c as any).assignedTo && linkedCoachDocIds.has((c as any).assignedTo)) ||
            (coachEmail && String((c as any).assignedCoachEmail || '').toLowerCase() === coachEmail) ||
            (coachNameLower && (
              (c.assignedCoachName || '').toLowerCase() === coachNameLower ||
              String((c as any).trainerName || '').toLowerCase() === coachNameLower ||
              String((c as any).coach || '').toLowerCase() === coachNameLower ||
              (c.staffAssignments?.coach?.staffName || '').toLowerCase() === coachNameLower
            ));
          const matchesPkg = (c.packages || []).some(p => {
            const pCoachName = (p.trainerName || (p as any).coachName || '').toLowerCase();
            const pCoachId = (p as any).coachId || (p as any).trainerId || '';
            return (
              (coachNameLower && pCoachName === coachNameLower) ||
              pCoachId === coachId ||
              (coachCustomId && pCoachId === coachCustomId) ||
              (pCoachId && linkedCoachDocIds.has(pCoachId))
            );
          });
          if (matchesProfile || matchesPkg) {
            directClientMap.set(d.id, c);
          }
        });
      } catch {}

      const clientIdSet = new Set<string>(directClientMap.keys());
      sessionDocs.forEach(d => {
        const cid = d.data().clientId as string;
        if (cid) clientIdSet.add(cid);
      });
      assignedAssessmentsSnap.docs.forEach((d: any) => {
        const cid = d.data().clientId as string;
        if (cid && cid !== 'guest') clientIdSet.add(cid);
      });

      const missingIds = Array.from(clientIdSet).filter(id => !directClientMap.has(id));
      for (let i = 0; i < missingIds.length; i += 30) {
        const batch = missingIds.slice(i, i + 30);
        const clientsQ = query(collection(db, 'clients'), where('__name__', 'in', batch));
        const snap = await getDocs(clientsQ);
        snap.docs.forEach(d => directClientMap.set(d.id, { ...d.data(), id: d.id } as Client));
      }
      setMyClients(Array.from(directClientMap.values()));
    } catch (err) {
      console.error("Error fetching my clients:", err);
    }
  };

  // Fetch all active members in the gym (only for non-Inzan or Fitness Manager/Admin)
  const fetchAllActiveMembers = async () => {
    if (isInzan && !isFitnessManagerOrAdmin) {
      setAllMembers([]);
      return;
    }
    try {
      const q = query(collection(db, 'clients'), where('status', '==', 'Active'));
      const snap = await getDocs(q);
      const list = snap.docs.map(d => ({ ...d.data(), id: d.id } as Client));
      setAllMembers(list);
    } catch (err) {
      console.error("Error fetching active members:", err);
    }
  };

  const fetchPerformanceHistory = async (clientId: string) => {
    setLoadingHistory(true);
    try {
      const q = query(collection(db, 'clientPerformance'), where('clientId', '==', clientId));
      const snap = await getDocs(q);
      const list = snap.docs.map(d => ({ ...d.data(), id: d.id }));
      list.sort((a: any, b: any) => b.date.localeCompare(a.date));
      setPerformanceHistory(list);
    } catch (err) {
      console.error("Error fetching performance history:", err);
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    const loadData = async () => {
      setLoading(true);
      await fetchMyClients();
      await fetchAllActiveMembers();
      setLoading(false);
    };
    loadData();
  }, [currentUser?.id, isInzan, isFitnessManagerOrAdmin]);

  const handleDeductSession = async () => {
    if (!selectedClient || !currentUser) return;
    setIsDeducting(true);
    try {
      const remaining = typeof selectedClient.sessionsRemaining === 'number' 
        ? selectedClient.sessionsRemaining 
        : parseInt(String(selectedClient.sessionsRemaining || '0'), 10);

      if (isNaN(remaining) || remaining <= 0) {
        throw new Error('No sessions remaining to deduct.');
      }

      const newRemaining = remaining - 1;

      // 1. Update clients collection
      await updateDoc(doc(db, 'clients', selectedClient.id), {
        sessionsRemaining: newRemaining
      });

      // 2. Add to sessions collection (PT Session Attended)
      await addDoc(collection(db, 'sessions'), {
        clientId: selectedClient.id,
        date: new Date().toISOString(),
        status: 'Attended',
        notes: deductionNotes.trim() || 'Manually deducted by Coach',
        trainerId: currentUser.id,
        branch: currentUser.branch || selectedClient.branch || 'ALL'
      });

      // 3. Add to attendance collection (Check-in log)
      await addDoc(collection(db, 'attendance'), {
        clientId: selectedClient.id,
        branch: currentUser.branch || selectedClient.branch || 'ALL',
        date: new Date().toISOString(),
        recordedBy: currentUser.id,
        packageName: selectedClient.packageType || '',
      });

      // 4. Log to auditLogs
      await addDoc(collection(db, 'auditLogs'), {
        action: 'UPDATE',
        entityType: 'CLIENT',
        entityId: selectedClient.id,
        details: `Manual PT session deduction: -1 session for ${selectedClient.name}. Notes: ${deductionNotes || 'None'}. Remaining: ${newRemaining}`,
        timestamp: new Date().toISOString(),
        userId: currentUser.id,
        userName: currentUser.name || 'Coach',
      });

      setDeductionSuccess(true);
      
      // Refresh local lists
      await fetchMyClients();
      await fetchAllActiveMembers();
      
      setTimeout(() => {
        setSelectedClient(null);
        setDeductionSuccess(false);
        setDeductionNotes('');
      }, 1500);

    } catch (err: any) {
      alert(err.message || 'Failed to deduct session.');
    } finally {
      setIsDeducting(false);
    }
  };

  const handleSavePerformance = async () => {
    if (!selectedPerformanceClient || !currentUser) return;
    setIsSavingPerformance(true);
    try {
      const parsedPrs = logPrs
        .filter(pr => pr.exercise.trim() !== '')
        .map(pr => ({
          exercise: pr.exercise.trim(),
          weight: parseFloat(pr.weight) || 0,
          reps: parseInt(pr.reps, 10) || 0
        }));

      await addDoc(collection(db, 'clientPerformance'), {
        clientId: selectedPerformanceClient.id,
        coachId: currentUser.id,
        coachName: currentUser.name || 'Coach',
        date: new Date().toISOString(),
        weight: parseFloat(logWeight) || null,
        nutritionNotes: logNutrition.trim(),
        workoutNotes: logWorkoutNotes.trim(),
        prs: parsedPrs
      });

      if (parseFloat(logWeight) > 0) {
        await addDoc(collection(db, 'bodyRecords'), {
          memberId: selectedPerformanceClient.id,
          date: new Date().toISOString(),
          weight: parseFloat(logWeight),
          notes: logWorkoutNotes.trim() || 'Logged by Coach'
        });
      }

      // Log in audit log
      await addDoc(collection(db, 'auditLogs'), {
        action: 'CREATE',
        entityType: 'CLIENT',
        entityId: selectedPerformanceClient.id,
        details: `Logged performance details (Weight: ${logWeight || 'N/A'}, PRs count: ${parsedPrs.length}) for ${selectedPerformanceClient.name}`,
        timestamp: new Date().toISOString(),
        userId: currentUser.id,
        userName: currentUser.name || 'Coach',
      });

      // Reset form
      setLogWeight('');
      setLogNutrition('');
      setLogWorkoutNotes('');
      setLogPrs([]);
      
      // Refresh history & switch tab
      await fetchPerformanceHistory(selectedPerformanceClient.id);
      setPerformanceTab('history');

    } catch (err: any) {
      alert(err.message || 'Failed to save performance log.');
    } finally {
      setIsSavingPerformance(false);
    }
  };

  const statusColor: Record<string, string> = {
    Active: 'bg-zinc-900 text-white border-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:border-zinc-300 font-bold',
    'Nearly Expired': 'bg-zinc-200 text-zinc-800 border-zinc-400 dark:bg-zinc-800 dark:text-zinc-200 dark:border-zinc-600 font-medium',
    Expired: 'bg-zinc-100 text-zinc-500 border-zinc-300 dark:bg-zinc-900 dark:text-zinc-500 dark:border-zinc-800 line-through',
    Lead: 'bg-zinc-100 text-zinc-700 border-zinc-300 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700',
    Hold: 'bg-zinc-100 text-zinc-600 border-zinc-300 dark:bg-zinc-800/80 dark:text-zinc-400 dark:border-zinc-700',
  };

  const displayedList = activeTab === 'my-clients' ? myClients : allMembers;

  const getClientRemaining = (c: Client): number | null => {
    const raw = c.ptSessionsRemaining ?? c.sessionsRemaining;
    if (typeof raw === 'number') return isNaN(raw) ? null : raw;
    if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
      const parsed = parseInt(String(raw), 10);
      return isNaN(parsed) ? null : parsed;
    }
    return null;
  };

  const isClientInactiveOver10d = (c: Client): boolean => {
    const lastIso = lastSessionMap[c.id] || c.lastContactDate;
    if (!lastIso) return true;
    try {
      const d = parseISO(lastIso);
      if (isNaN(d.getTime())) return true;
      return differenceInDays(new Date(), d) > 10;
    } catch {
      return true;
    }
  };

  const filtered = displayedList.filter(c => {
    const matchesSearch =
      String(c.name || '').toLowerCase().includes(search.toLowerCase()) ||
      String(c.phone || '').includes(search) ||
      String(c.memberId || '').toLowerCase().includes(search.toLowerCase());
    if (!matchesSearch) return false;

    if (quickFilter === 'low-balance') {
      const rem = getClientRemaining(c);
      return rem !== null && rem <= 2;
    }
    if (quickFilter === 'inactive') {
      return isClientInactiveOver10d(c);
    }
    return true;
  });

  if (loading) {
    return <div className="flex items-center justify-center h-48"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" /></div>;
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-bold tracking-tight flex items-center gap-2">
          <Users className="h-6 w-6 text-primary" /> Member Management
        </h2>
        <p className="text-sm text-muted-foreground mt-1">
          View client sessions, log fitness performance, and manually deduct attending sessions.
        </p>
      </div>

      <div className="flex border-b border-border">
        <button
          className={`px-4 py-2 text-sm font-semibold border-b-2 transition-colors ${activeTab === 'my-clients' ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
          onClick={() => { setActiveTab('my-clients'); setSearch(''); }}
        >
          {isInzan ? 'My Assigned Clients' : 'My Clients'}
        </button>
        {(!isInzan || isFitnessManagerOrAdmin) && (
          <button
            className={`px-4 py-2 text-sm font-semibold border-b-2 transition-colors ${activeTab === 'all-members' ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
            onClick={() => { setActiveTab('all-members'); setSearch(''); }}
          >
            Search All Active Members
          </button>
        )}
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          className="pl-9"
          placeholder="Search by name, phone, or member ID..."
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </div>

      {/* Quick Filter Pill Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { id: 'all', label: 'All' },
          { id: 'low-balance', label: 'Low Balance (≤2)' },
          { id: 'inactive', label: 'Inactive (>10d)' },
        ].map(pill => {
          const active = quickFilter === pill.id;
          return (
            <button
              key={pill.id}
              type="button"
              onClick={() => setQuickFilter(pill.id as 'all' | 'low-balance' | 'inactive')}
              className={`px-3 py-1 rounded-full text-xs font-bold border transition-all ${
                active
                  ? 'bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-900 dark:border-zinc-100 shadow-xs'
                  : 'bg-card text-muted-foreground border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600 hover:text-foreground'
              }`}
            >
              {pill.label}
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-3">
            <Users className="h-12 w-12 opacity-20" />
            <p>
              {search
                ? 'No assigned members match your search.'
                : isInzan
                ? 'No members have been assigned to you by the Fitness Manager yet.'
                : 'No members found.'}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {filtered.map(client => {
            const remaining = getClientRemaining(client);
            const sessionsCount = remaining ?? 0;
            const freePtTotal =
              (client as any).freePtSessionsTotal ??
              (Array.isArray(client.packages)
                ? client.packages.reduce((acc: number, p: any) => acc + (Number(p?.freePtSessions) || 0), 0)
                : 0);
            const freePtUsed = (client as any).freePtSessionsUsed ?? 0;
            const freePtRemaining = Math.max(0, freePtTotal - freePtUsed);
            const paidPtPkg = Array.isArray(client.packages)
              ? client.packages.find(
                  (p: any) =>
                    p?.status === 'Active' &&
                    (/pt|private|trainer/i.test(`${p?.category || ''} ${p?.packageName || ''}`) || p?.type === 'pt')
                )
              : null;
            const paidPtRemaining =
              Number(
                paidPtPkg?.sessionsRemaining ??
                  (typeof client.ptSessionsRemaining === 'number' ? client.ptSessionsRemaining : 0)
              ) || 0;

            const hasSessions = (remaining !== null && remaining > 0) || freePtRemaining > 0;
            const isLowBalance = remaining !== null && remaining <= 2 && freePtRemaining === 0;
            const cleanPhone = (client.phone || '').replace(/[^0-9]/g, '');

            return (
              <Card key={client.id} className="hover:shadow-sm transition-shadow">
                <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center font-bold text-primary text-sm">
                      {client.name.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold">{client.name}</p>
                        {paidPtRemaining > 0 ? (
                          <Badge variant="outline" className="text-[10px] font-bold border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                            Paid PT: {paidPtRemaining} left
                          </Badge>
                        ) : freePtRemaining > 0 ? (
                          <Badge variant="outline" className="text-[10px] font-bold border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400">
                            Free PT: {freePtRemaining} left
                          </Badge>
                        ) : isInzan ? (
                          <Badge variant="outline" className="text-[10px] font-bold border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400">
                            No Active PT Package • Awaiting Payment
                          </Badge>
                        ) : null}
                        {client.latestInBody && (
                          <Badge
                            variant="outline"
                            className="text-[10px] font-bold border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300"
                          >
                            InBody: {client.latestInBody.weight}kg
                            {client.latestInBody.bodyFat !== undefined ? ` · ${client.latestInBody.bodyFat}% BF` : ''}
                            {client.latestInBody.inbodyScore !== undefined ? ` · Score ${client.latestInBody.inbodyScore}` : ''}
                          </Badge>
                        )}
                        {client.latestInBody?.visceralFatLevel !== undefined && client.latestInBody.visceralFatLevel >= 10 && (
                          <Badge
                            variant="outline"
                            className="text-[10px] font-bold border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                          >
                            VF Alert: {client.latestInBody.visceralFatLevel}
                          </Badge>
                        )}
                        {isLowBalance && (
                          <Badge
                            variant="outline"
                            className={`text-[10px] font-bold px-2 py-0 ${
                              sessionsCount <= 0
                                ? 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400'
                                : 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            Renewal Due • {sessionsCount} left
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                        <Phone className="h-3 w-3" />
                        <span>{client.phone}</span>
                        {client.memberId && <span className="font-mono text-xs">· {client.memberId}</span>}
                        {cleanPhone && (
                          <a
                            href={`https://wa.me/${cleanPhone}`}
                            target="whatsapp_crm"
                            onClick={(e) => {
                              e.preventDefault();
                              openWhatsAppChat({ phone: cleanPhone });
                            }}
                            className="ml-1 inline-flex items-center gap-1 text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline"
                          >
                            <MessageSquare className="h-3 w-3" /> WhatsApp
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="flex flex-col items-end gap-1 mr-2">
                      <Badge variant="outline" className={`text-xs ${statusColor[client.status] || ''}`}>{client.status}</Badge>
                      {(client.ptSessionsRemaining !== undefined || client.sessionsRemaining !== undefined) && (
                        <span className="text-xs text-muted-foreground">
                          {client.ptSessionsRemaining ?? client.sessionsRemaining} sessions left
                        </span>
                      )}
                    </div>
                    {onStartFloor && (
                      <Button
                        size="sm"
                        className="gap-1 bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs shadow-xs"
                        onClick={() => onStartFloor(client)}
                      >
                        <Flame className="h-3.5 w-3.5 fill-current" /> Workout
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1 border-primary/20 hover:border-primary/40 text-primary"
                      onClick={() => {
                        setSelectedPerformanceClient(client);
                        setPerformanceTab('history');
                        fetchPerformanceHistory(client.id);
                      }}
                    >
                      <Activity className="h-3.5 w-3.5" /> Stats
                    </Button>
                    {hasSessions && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1 border-destructive text-destructive hover:bg-destructive hover:text-destructive-foreground transition-all"
                        onClick={() => { setSelectedClient(client); setDeductionNotes(''); }}
                      >
                        <Minus className="h-3.5 w-3.5" /> Deduct
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Manual Deduction Confirmation Modal */}
      <Dialog open={selectedClient !== null} onOpenChange={open => { if (!open) setSelectedClient(null); }}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              Manual PT Session Deduction
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to deduct 1 PT session from <strong>{selectedClient?.name}</strong>?
            </DialogDescription>
          </DialogHeader>

          {deductionSuccess ? (
            <div className="flex flex-col items-center gap-3 py-6 text-center">
              <CheckCircle2 className="h-12 w-12 text-green-500" />
              <p className="font-semibold text-lg">Deduction Successful!</p>
              <p className="text-xs text-muted-foreground">The client's session count has been updated.</p>
            </div>
          ) : (
            <div className="space-y-4 py-2">
              <div className="p-3 bg-muted/50 border rounded-lg text-sm space-y-1">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Current Sessions:</span>
                  <strong className="font-mono">{selectedClient?.sessionsRemaining}</strong>
                </div>
                <div className="flex justify-between text-destructive">
                  <span>After Deduction:</span>
                  <strong className="font-mono">
                    {typeof selectedClient?.sessionsRemaining === 'number' 
                      ? selectedClient.sessionsRemaining - 1 
                      : parseInt(String(selectedClient?.sessionsRemaining || '0'), 10) - 1}
                  </strong>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="deduction-notes">Session Notes (Optional)</Label>
                <Textarea
                  id="deduction-notes"
                  placeholder="e.g. Attended Sparring class, Boxing training..."
                  value={deductionNotes}
                  onChange={e => setDeductionNotes(e.target.value)}
                  rows={3}
                />
              </div>

              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => setSelectedClient(null)} disabled={isDeducting}>
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  onClick={handleDeductSession}
                  disabled={isDeducting}
                  className="gap-1 font-bold"
                >
                  {isDeducting ? 'Deducting...' : 'Deduct 1 Session'}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Performance Dialog */}
      <Dialog open={selectedPerformanceClient !== null} onOpenChange={open => { if (!open) { setSelectedPerformanceClient(null); setLogPrs([]); } }}>
        <DialogContent className={performanceTab === 'inbody' ? 'sm:max-w-[780px] max-h-[88vh] overflow-y-auto' : 'sm:max-w-[500px]'}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Activity className="h-5 w-5 text-primary" />
              Fitness Progress: {selectedPerformanceClient?.name}
            </DialogTitle>
            <DialogDescription>
              Log workout weights, PRs, macro notes, and inspect live Visbody-M60 / InBody scans.
            </DialogDescription>
          </DialogHeader>

          {selectedPerformanceClient && (() => {
            const brief = buildAthleteQuickBrief(selectedPerformanceClient, performanceHistory);
            return (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-2 p-2.5 rounded-xl border bg-muted/25 text-xs">
                <div>
                  <div className="text-[9px] font-black uppercase tracking-wider text-sky-500">Latest InBody / Visbody</div>
                  {brief.latestInBody ? (
                    <div className="font-bold tabular-nums mt-0.5">
                      {brief.latestInBody.weightKg ?? '--'}kg · SMM {brief.latestInBody.muscleMassKg ?? '--'} · {brief.latestInBody.bodyFatPct ?? '--'}%
                    </div>
                  ) : (
                    <div className="text-muted-foreground text-[11px] mt-0.5">No scan recorded</div>
                  )}
                </div>
                <div>
                  <div className="text-[9px] font-black uppercase tracking-wider text-amber-500">Last Workout Brief</div>
                  {brief.latestWorkout ? (
                    <div className="font-bold mt-0.5 truncate">
                      {brief.latestWorkout.date} · {brief.latestWorkout.coachName}
                      {brief.latestWorkout.exercises[0]
                        ? ` (${brief.latestWorkout.exercises[0].bestWeightKg}kg×${brief.latestWorkout.exercises[0].bestReps})`
                        : ''}
                    </div>
                  ) : (
                    <div className="text-muted-foreground text-[11px] mt-0.5">No logged workout yet</div>
                  )}
                </div>
                <div>
                  <div className="text-[9px] font-black uppercase tracking-wider text-emerald-500">PT Remaining &amp; Expiry</div>
                  <div className="font-bold tabular-nums mt-0.5">
                    <span className="text-emerald-500 font-black">{brief.ptSummary.sessionsRemaining}</span> left
                    {brief.ptSummary.expiryDate ? ` · Exp ${brief.ptSummary.expiryDate}` : ''}
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="flex border-b border-border mt-2">
            <button
              className={`px-4 py-2 text-sm font-semibold border-b-2 transition-colors ${performanceTab === 'history' ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
              onClick={() => setPerformanceTab('history')}
            >
              History
            </button>
            <button
              className={`px-4 py-2 text-sm font-semibold border-b-2 transition-colors ${performanceTab === 'log' ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
              onClick={() => { setPerformanceTab('log'); setLogPrs([]); }}
            >
              Log New Stats
            </button>
            <button
              className={`px-4 py-2 text-sm font-semibold border-b-2 transition-colors ${performanceTab === 'inbody' ? 'border-cyan-500 text-cyan-600 dark:text-cyan-300' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
              onClick={() => setPerformanceTab('inbody')}
            >
              InBody / Visbody
            </button>
          </div>

          {performanceTab === 'inbody' && selectedPerformanceClient ? (
            <div className="py-3">
              <MemberInBodyPanel
                client={selectedPerformanceClient}
                currentUser={currentUser}
                compact
                allowSync={isFitnessManagerOrAdmin}
                allowEdit
                allowUnlink={false}
              />
            </div>
          ) : performanceTab === 'history' ? (
            <div className="max-h-[350px] overflow-y-auto pr-1 py-4 space-y-3 scroll-touch">
              {loadingHistory ? (
                <div className="flex justify-center py-8"><div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" /></div>
              ) : performanceHistory.length === 0 ? (
                <p className="text-center text-xs text-muted-foreground italic py-8">No performance logs recorded yet.</p>
              ) : (
                <>
                  {(() => {
                    const weightChartData = [...performanceHistory]
                      .filter(log => log.weight !== null && log.weight !== undefined && !isNaN(parseFloat(log.weight)))
                      .map(log => ({
                        date: format(parseISO(log.date), 'dd MMM'),
                        weight: parseFloat(log.weight)
                      }))
                      .reverse();

                    const strokeColor = theme === 'dark' ? '#f4f4f5' : '#09090b';
                    const gridColor = theme === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
                    const textColor = theme === 'dark' ? '#a1a1aa' : '#71717a';

                    if (weightChartData.length === 0) return null;

                    return (
                      <div className="p-3 border rounded-xl bg-card/40 mb-3">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 mb-3 flex items-center gap-1.5">
                          <TrendingUp className="h-3.5 w-3.5" /> Weight Trend (kg)
                        </p>
                        <div className="h-32 w-full -ml-6">
                          <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={weightChartData}>
                              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                              <XAxis dataKey="date" stroke={textColor} fontSize={9} tickLine={false} axisLine={false} />
                              <YAxis stroke={textColor} fontSize={9} tickLine={false} axisLine={false} domain={['auto', 'auto']} />
                              <Tooltip
                                contentStyle={{
                                  backgroundColor: theme === 'dark' ? '#18181b' : '#ffffff',
                                  borderColor: theme === 'dark' ? '#27272a' : '#e4e4e7',
                                  color: theme === 'dark' ? '#ffffff' : '#000000',
                                  borderRadius: '8px',
                                  fontSize: '10px'
                                }}
                              />
                              <Line
                                type="monotone"
                                dataKey="weight"
                                stroke={strokeColor}
                                strokeWidth={2}
                                dot={{ stroke: strokeColor, strokeWidth: 1.5, r: 2.5, fill: theme === 'dark' ? '#09090b' : '#ffffff' }}
                                activeDot={{ r: 4, strokeWidth: 0, fill: strokeColor }}
                              />
                            </LineChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    );
                  })()}
                  {performanceHistory.map(log => (
                    <Card key={log.id} className="border bg-card/50">
                      <CardContent className="p-3.5 space-y-2.5">
                      <div className="flex justify-between items-center text-xs text-muted-foreground">
                        <span className="font-semibold">By Coach {log.coachName}</span>
                        <span className="font-mono">{format(parseISO(log.date), 'dd MMM yyyy, h:mm a')}</span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        {log.weight && (
                          <div className="bg-muted/40 p-2 rounded-lg">
                            <span className="text-[10px] text-muted-foreground block uppercase font-bold">Weight</span>
                            <strong className="text-sm font-bold">{log.weight} kg</strong>
                          </div>
                        )}
                      </div>

                      {log.workoutNotes && (
                        <div className="text-xs">
                          <span className="text-[10px] text-muted-foreground block uppercase font-bold">Workout Notes</span>
                          <p className="mt-0.5 text-muted-foreground leading-relaxed">{log.workoutNotes}</p>
                        </div>
                      )}

                      {log.nutritionNotes && (
                        <div className="text-xs border-t pt-2 mt-1">
                          <span className="text-[10px] text-muted-foreground block uppercase font-bold">Nutrition / Diet Notes</span>
                          <p className="mt-0.5 text-muted-foreground leading-relaxed">{log.nutritionNotes}</p>
                        </div>
                      )}

                      {log.prs && log.prs.length > 0 && (
                        <div className="text-xs border-t pt-2 mt-1">
                          <span className="text-[10px] text-muted-foreground block uppercase font-bold">Personal Records (PRs)</span>
                          <div className="flex flex-wrap gap-1.5 mt-1.5">
                            {log.prs.map((pr: any, i: number) => (
                              <Badge key={i} variant="outline" className="bg-primary/5 text-primary border-primary/20 text-[10px]">
                                {pr.exercise}: {pr.weight} kg x {pr.reps} reps
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                ))}
                </>
              )}
            </div>
          ) : (
            <div className="max-h-[350px] overflow-y-auto pr-1 py-4 space-y-4 scroll-touch">
              <div className="space-y-1.5">
                <Label htmlFor="weight-input">Current Weight (kg)</Label>
                <Input
                  id="weight-input"
                  type="number"
                  placeholder="e.g. 78.5"
                  value={logWeight}
                  onChange={e => setLogWeight(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="workout-input">Workout / Performance Notes</Label>
                <Textarea
                  id="workout-input"
                  placeholder="e.g. Great energy today, Sparring form improved, increased power..."
                  value={logWorkoutNotes}
                  onChange={e => setLogWorkoutNotes(e.target.value)}
                  rows={2}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="nutrition-input">Nutrition / Diet Notes</Label>
                <Textarea
                  id="nutrition-input"
                  placeholder="e.g. Increase daily protein intake to 150g, stay hydrated..."
                  value={logNutrition}
                  onChange={e => setLogNutrition(e.target.value)}
                  rows={2}
                />
              </div>

              <div className="space-y-2 border-t pt-3">
                <div className="flex justify-between items-center">
                  <Label className="text-xs uppercase tracking-wider font-bold">Personal Records (PRs)</Label>
                  <Button
                    size="sm"
                    variant="outline"
                    type="button"
                    className="h-7 text-xs"
                    onClick={() => setLogPrs(prev => [...prev, { exercise: '', weight: '', reps: '' }])}
                  >
                    + Add Exercise
                  </Button>
                </div>

                {logPrs.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground italic">No PRs added for this entry.</p>
                ) : (
                  <div className="space-y-2">
                    {logPrs.map((pr, idx) => (
                      <div key={idx} className="flex gap-2 items-center">
                        <Input
                          placeholder="e.g. Bench Press"
                          value={pr.exercise}
                          onChange={e => {
                            const copy = [...logPrs];
                            copy[idx]!.exercise = e.target.value;
                            setLogPrs(copy);
                          }}
                          className="flex-1 h-8 text-xs"
                        />
                        <Input
                          placeholder="wt"
                          type="number"
                          value={pr.weight}
                          onChange={e => {
                            const copy = [...logPrs];
                            copy[idx]!.weight = e.target.value;
                            setLogPrs(copy);
                          }}
                          className="w-16 h-8 text-xs"
                        />
                        <Input
                          placeholder="reps"
                          type="number"
                          value={pr.reps}
                          onChange={e => {
                            const copy = [...logPrs];
                            copy[idx]!.reps = e.target.value;
                            setLogPrs(copy);
                          }}
                          className="w-14 h-8 text-xs"
                        />
                        <Button
                          size="icon"
                          variant="ghost"
                          className="text-destructive hover:bg-destructive/10 h-8 w-8 shrink-0"
                          onClick={() => setLogPrs(prev => prev.filter((_, i) => i !== idx))}
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <DialogFooter className="gap-2 border-t pt-3">
                <Button variant="outline" onClick={() => setSelectedPerformanceClient(null)} disabled={isSavingPerformance}>
                  Cancel
                </Button>
                <Button
                  onClick={handleSavePerformance}
                  disabled={isSavingPerformance}
                  className="font-bold"
                >
                  {isSavingPerformance ? 'Saving...' : 'Save Entry'}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

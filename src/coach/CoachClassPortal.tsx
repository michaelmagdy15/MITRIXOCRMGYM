import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../firebase';
import { collection, query, where, onSnapshot, getDocs, doc, updateDoc } from 'firebase/firestore';
import { ClassSchedule } from '../types/class';
import { Client } from '../types';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Users, CheckCircle, XCircle, Search, Calendar } from 'lucide-react';
import { safeFormatDate, safeIsSameDay, toValidDate } from '../utils/dateUtils';
import { Input } from '@/components/ui/input';
import { isFitnessManagerUser, isStudioManagerUser } from '../utils/permissions';
import { ClassManager } from '../components/ClassManager';
import InstructorPortal from './InstructorPortal';

export default function CoachClassPortal() {
  const { currentUser } = useAuth();
  const isFitnessManager = Boolean(
    currentUser?.isFitnessManager ||
      currentUser?.role === 'fitness_manager' ||
      isFitnessManagerUser(currentUser) ||
      isStudioManagerUser(currentUser)
  );
  const [viewMode, setViewMode] = useState<'manage' | 'my_classes'>(
    isFitnessManager ? 'manage' : 'my_classes'
  );
  const [classes, setClasses] = useState<ClassSchedule[]>([]);
  const [selectedClass, setSelectedClass] = useState<ClassSchedule | null>(null);
  const [loading, setLoading] = useState(true);
  
  // Client mapping for names
  const [clientMap, setClientMap] = useState<Record<string, Client>>({});

  useEffect(() => {
    if (isFitnessManager) {
      setViewMode('manage');
    }
  }, [isFitnessManager]);

  useEffect(() => {
    if (!currentUser) return;
    
    const thirtyDaysAgoStr = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    // Fetch recent & upcoming classes (30d window) and filter by coach ID or Name
    const classesQ = query(collection(db, 'classSchedules'), where('date', '>=', thirtyDaysAgoStr));
    const unsub = onSnapshot(classesQ, (snap) => {
      const records = snap.docs.map(d => ({ ...d.data(), id: d.id } as ClassSchedule));
      
      const now = new Date();
      now.setHours(0,0,0,0);
      
      const currentUserName = (currentUser.name || '').trim().toLowerCase();
      const currentCoachId = currentUser.coachId || '';
      
      const myClasses = records.filter(c => {
        const matchesId = Boolean(
          (c.instructorId && c.instructorId === currentUser.id) ||
          (currentCoachId && c.instructorId === currentCoachId)
        );
        const matchesName = Boolean(
          currentUserName && (
            (c.instructorName && c.instructorName.trim().toLowerCase() === currentUserName) ||
            (c.coachName && c.coachName.trim().toLowerCase() === currentUserName)
          )
        );
        return matchesId || matchesName;
      });

      const upcoming = myClasses.filter(c => {
        const d = toValidDate(c.startTime);
        if (!d) return false;
        d.setHours(0,0,0,0);
        return d.getTime() >= now.getTime();
      });
      
      upcoming.sort((a, b) => (toValidDate(a.startTime)?.getTime() || 0) - (toValidDate(b.startTime)?.getTime() || 0));
      setClasses(upcoming);
      setLoading(false);
    }, (err) => {
      console.error('[CoachClassPortal] Error loading classes:', err);
      setLoading(false);
    });
    
    return () => unsub();
  }, [currentUser?.id, currentUser?.coachId, currentUser?.name]);

  useEffect(() => {
    // Only Fitness Managers need client lookup map here; regular coaches/instructors use scoped InstructorPortal
    if (!isFitnessManager) return;
    const fetchClients = async () => {
      try {
        const q = query(collection(db, 'clients'), where('status', '!=', 'Lead'));
        const snap = await getDocs(q);
        const map: Record<string, Client> = {};
        snap.docs.forEach(doc => {
          const c = { ...doc.data(), id: doc.id } as Client;
          map[doc.id] = c;
          if (c.memberId) {
            map[c.memberId] = c;
            map[`#${c.memberId}`] = c;
          }
          if (c.portalUserId) map[c.portalUserId] = c;
          if (c.phone) {
            map[c.phone.replace(/\D/g, '')] = c;
            map[c.phone.replace(/\D/g, '').slice(-10)] = c;
          }
        });
        setClientMap(map);
      } catch (err) {
        console.error('Error pre-fetching clients for coach portal:', err);
      }
    };
    fetchClients();
  }, []);

  if (isFitnessManager && viewMode === 'manage') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b">
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="default"
              onClick={() => setViewMode('manage')}
              className="gap-1.5 text-xs font-bold h-8"
            >
              <Calendar className="h-3.5 w-3.5" />
              All Group Classes &amp; Schedule Manager
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setViewMode('my_classes')}
              className="gap-1.5 text-xs font-bold h-8"
            >
              <Users className="h-3.5 w-3.5" />
              My Assigned Classes ({classes.length})
            </Button>
          </div>
        </div>
        <ClassManager />
      </div>
    );
  }

  if (!isFitnessManager) {
    return <InstructorPortal standalone={false} />;
  }

  if (loading) {
    return <div className="flex items-center justify-center h-48"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" /></div>;
  }

  if (selectedClass) {
    return (
      <ClassRosterView 
        classData={selectedClass} 
        clientMap={clientMap} 
        onBack={() => setSelectedClass(null)} 
      />
    );
  }

  return (
    <div className="space-y-4">
      {isFitnessManager && (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b">
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setViewMode('manage')}
              className="gap-1.5 text-xs font-bold h-8"
            >
              <Calendar className="h-3.5 w-3.5" />
              All Group Classes &amp; Schedule Manager
            </Button>
            <Button
              size="sm"
              variant="default"
              onClick={() => setViewMode('my_classes')}
              className="gap-1.5 text-xs font-bold h-8"
            >
              <Users className="h-3.5 w-3.5" />
              My Assigned Classes ({classes.length})
            </Button>
          </div>
        </div>
      )}

      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Users className="h-6 w-6 text-primary" /> My Classes
          </h2>
          <p className="text-sm text-muted-foreground mt-1">Manage your upcoming class rosters and attendance.</p>
        </div>
      </div>

      {classes.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-3">
            <Users className="h-12 w-12 opacity-20" />
            <p>You have no upcoming classes assigned.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {classes.map(c => {
            const isToday = safeIsSameDay(c.startTime, new Date());
            return (
              <Card 
                key={c.id} 
                className={`hover:shadow-md transition-shadow cursor-pointer ${isToday ? 'border-primary/50' : ''}`}
                onClick={() => setSelectedClass(c)}
              >
                <CardContent className="p-4 flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-lg flex items-center gap-2">
                      {c.name}
                      {isToday && <Badge variant="secondary" className="bg-primary/10 text-primary hover:bg-primary/20">Today</Badge>}
                    </h3>
                    <p className="text-sm text-muted-foreground mt-1">
                      {safeFormatDate(c.startTime, 'EEEE, MMM d • h:mm a')}
                    </p>
                    <div className="flex items-center gap-3 mt-2">
                      <Badge variant="outline" className="text-xs">Capacity: {c.capacity}</Badge>
                      <Badge variant={c.status === 'active' ? 'default' : 'secondary'} className="text-[10px] uppercase">
                        {c.status}
                      </Badge>
                    </div>
                  </div>
                  <div className="text-primary">
                    <Users className="h-5 w-5" />
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ClassRosterView({ classData, clientMap, onBack }: { classData: ClassSchedule, clientMap: Record<string, Client>, onBack: () => void }) {
  const [searchTerm, setSearchTerm] = useState('');
  const [updating, setUpdating] = useState<string | null>(null);

  const attendees = classData.attendees || [];
  const waitlist = classData.waitlist || [];
  const checkedIn = classData.checkedIn || [];
  const noShows = classData.noShows || [];

  const handleStatusUpdate = async (memberId: string, action: 'checkin' | 'noshow' | 'uncheckin') => {
    setUpdating(memberId);
    try {
      const classRef = doc(db, 'classSchedules', classData.id);
      
      if (action === 'checkin') {
        const newCheckedIn = [...checkedIn, memberId];
        const newNoShows = noShows.filter(id => id !== memberId);
        await updateDoc(classRef, { checkedIn: newCheckedIn, noShows: newNoShows });
      } else if (action === 'noshow') {
        const newNoShows = [...noShows, memberId];
        const newCheckedIn = checkedIn.filter(id => id !== memberId);
        await updateDoc(classRef, { noShows: newNoShows, checkedIn: newCheckedIn });
      } else if (action === 'uncheckin') {
        const newCheckedIn = checkedIn.filter(id => id !== memberId);
        const newNoShows = noShows.filter(id => id !== memberId);
        await updateDoc(classRef, { checkedIn: newCheckedIn, noShows: newNoShows });
      }
    } catch (e) {
      console.error('Failed to update status:', e);
      alert('Failed to update status');
    } finally {
      setUpdating(null);
    }
  };

  const allMembers = [...attendees.map(id => ({ id, status: 'booked' })), ...waitlist.map(id => ({ id, status: 'waitlist' }))];

  const filteredMembers = allMembers.filter(m => {
    const client = clientMap[m.id] || Object.values(clientMap).find(c => c.id === m.id || c.memberId === m.id);
    const clientName = client?.name?.toLowerCase() || '';
    const phone = client?.phone || '';
    return clientName.includes(searchTerm.toLowerCase()) || phone.includes(searchTerm);
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 mb-2">
        <Button variant="outline" size="sm" onClick={onBack}>← Back to Classes</Button>
      </div>

      <Card className="bg-primary/5 border-primary/20">
        <CardContent className="p-4">
          <h2 className="text-xl font-bold">{classData.name}</h2>
          <p className="text-sm text-muted-foreground mt-1">
            {safeFormatDate(classData.startTime, 'EEEE, MMMM d, yyyy • h:mm a')}
          </p>
          <div className="flex gap-2 mt-3">
            <Badge variant="secondary">{attendees.length} / {classData.capacity} Booked</Badge>
            {waitlist.length > 0 && <Badge variant="destructive">{waitlist.length} Waitlisted</Badge>}
          </div>
        </CardContent>
      </Card>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input 
          placeholder="Search roster..." 
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="pl-9"
        />
      </div>

      <div className="space-y-3">
        <h3 className="font-semibold text-sm text-muted-foreground uppercase tracking-wider">Roster</h3>
        {filteredMembers.length === 0 ? (
          <p className="text-sm text-muted-foreground italic">No members found.</p>
        ) : (
          filteredMembers.map(member => {
            const client = clientMap[member.id] || Object.values(clientMap).find(c => c.id === member.id || c.memberId === member.id);
            const isCheckedIn = checkedIn.includes(member.id);
            const isNoShow = noShows.includes(member.id);
            const isWaitlisted = member.status === 'waitlist';

            return (
              <Card key={member.id} className={isCheckedIn ? 'border-zinc-400/60 bg-zinc-100/50 dark:bg-zinc-800/50' : isNoShow ? 'border-zinc-300/40 bg-zinc-50/50 dark:bg-zinc-900/40 opacity-75' : 'border-zinc-200 dark:border-zinc-800'}>
                <CardContent className="p-3 flex items-center justify-between">
                  <div>
                    <p className="font-semibold text-foreground">{client?.name || 'Unknown Member'}</p>
                    <div className="flex items-center gap-2 mt-1">
                      {isWaitlisted ? (
                        <Badge variant="secondary" className="text-xs bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200 border border-zinc-300 dark:border-zinc-700">Waitlisted (#{waitlist.indexOf(member.id) + 1})</Badge>
                      ) : isCheckedIn ? (
                        <Badge className="text-xs bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 font-bold"><CheckCircle className="h-3 w-3 mr-1" /> Checked In</Badge>
                      ) : isNoShow ? (
                        <Badge variant="outline" className="text-xs text-zinc-500 border-zinc-300 dark:border-zinc-700 line-through">No Show</Badge>
                      ) : (
                        <Badge variant="outline" className="text-xs text-foreground border-zinc-300 dark:border-zinc-700">Booked</Badge>
                      )}
                    </div>
                  </div>
                  
                  {!isWaitlisted && (
                    <div className="flex gap-2">
                      {isCheckedIn || isNoShow ? (
                        <Button 
                          size="sm" 
                          variant="ghost" 
                          className="h-8 text-muted-foreground hover:text-foreground"
                          disabled={updating === member.id}
                          onClick={() => handleStatusUpdate(member.id, 'uncheckin')}
                        >
                          Undo Status
                        </Button>
                      ) : (
                        <>
                          <Button 
                            size="sm" 
                            variant="default" 
                            className="h-8 bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200 font-semibold"
                            disabled={updating === member.id}
                            onClick={() => handleStatusUpdate(member.id, 'checkin')}
                          >
                            <CheckCircle className="h-4 w-4 mr-1" /> Check In
                          </Button>
                          <Button 
                            size="sm" 
                            variant="outline" 
                            className="h-8 text-zinc-500 border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                            disabled={updating === member.id}
                            onClick={() => handleStatusUpdate(member.id, 'noshow')}
                          >
                            <XCircle className="h-4 w-4 mr-1" /> No Show
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })
        )}
      </div>
    </div>
  );
}

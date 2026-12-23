import React, { useMemo, useState } from 'react';
import { useAppContext } from './context';
import { useAuth } from './contexts/AuthContext';

import { useLanguage } from './contexts/LanguageContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Plus, Calendar as CalendarIcon, CheckCircle2, Circle, Clock, AlertCircle, Trash2, Edit, Star, MessageSquare, ShieldCheck, CalendarDays } from 'lucide-react';
import { format, parseISO, isBefore, isToday } from 'date-fns';
import { safeFormatDate, toValidDate } from './utils/dateUtils';
import { Task, TaskStatus, TaskPriority, TaskFeedbackEntry } from './types';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { isGeneralManagerOrCEO } from './utils/permissions';
import { INZAN_DEPARTMENTS } from './utils/inzanOrg';
import { getTenantId } from './firebase';
import { toast } from 'sonner';

function resolveQuadrant(isUrgent: boolean, isImportant: boolean): {
  quadrant: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  eisenhower: 'do_now' | 'schedule' | 'delegate' | 'eliminate';
  label: string;
  priority: TaskPriority;
} {
  if (isUrgent && isImportant) {
    return { quadrant: 'Q1', eisenhower: 'do_now', label: '[ Q1 · DO NOW ]', priority: 'High' };
  }
  if (!isUrgent && isImportant) {
    return { quadrant: 'Q2', eisenhower: 'schedule', label: '[ Q2 · SCHEDULE ]', priority: 'Medium' };
  }
  if (isUrgent && !isImportant) {
    return { quadrant: 'Q3', eisenhower: 'delegate', label: '[ Q3 · DELEGATE ]', priority: 'Medium' };
  }
  return { quadrant: 'Q4', eisenhower: 'eliminate', label: '[ Q4 · ELIMINATE ]', priority: 'Low' };
}

export default function Tasks() {
  const { t } = useLanguage();
  const { users, clients, tasks, addTask, updateTask, deleteTask, setActiveTab } = useAppContext();
  const { currentUser } = useAuth();
  const isInzan = getTenantId() === 'inzanathletics';
  const isExecOrGm = isGeneralManagerOrCEO(currentUser);

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [addClientSearch, setAddClientSearch] = useState('');
  const [editClientSearch, setEditClientSearch] = useState('');
  
  const [newTask, setNewTask] = useState<Partial<Task>>({
    title: '',
    description: '',
    dueDate: format(new Date(), 'yyyy-MM-dd'),
    status: 'Pending',
    priority: 'Medium',
    assignedTo: currentUser?.id || '',
    clientId: 'none',
    isUrgent: false,
    isImportant: true,
    isTop3Daily: false,
  });

  const [viewFilter, setViewFilter] = useState<'all' | 'top3' | 'delegations'>('all');
  const [feedbackTask, setFeedbackTask] = useState<Task | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState('');

  const staffUsers = useMemo(() => users.filter((u) => u.role !== 'client'), [users]);

  const filteredAddClients = useMemo(() => {
    const q = addClientSearch.trim().toLowerCase();
    const matches = q
      ? clients.filter((c) => `${c.name} ${c.email || ''} ${c.phone || ''}`.toLowerCase().includes(q))
      : clients;
    const slice = matches.slice(0, 25);
    if (newTask.clientId && newTask.clientId !== 'none' && !slice.some((c) => c.id === newTask.clientId)) {
      const sel = clients.find((c) => c.id === newTask.clientId);
      if (sel) return [sel, ...slice];
    }
    return slice;
  }, [clients, addClientSearch, newTask.clientId]);

  const filteredEditClients = useMemo(() => {
    const q = editClientSearch.trim().toLowerCase();
    const matches = q
      ? clients.filter((c) => `${c.name} ${c.email || ''} ${c.phone || ''}`.toLowerCase().includes(q))
      : clients;
    const slice = matches.slice(0, 25);
    if (editingTask?.clientId && editingTask.clientId !== 'none' && !slice.some((c) => c.id === editingTask.clientId)) {
      const sel = clients.find((c) => c.id === editingTask.clientId);
      if (sel) return [sel, ...slice];
    }
    return slice;
  }, [clients, editClientSearch, editingTask?.clientId]);

  const handleAddTask = async () => {
    if (!newTask.title || !newTask.dueDate || !newTask.assignedTo) return;
    const eq = resolveQuadrant(Boolean(newTask.isUrgent), newTask.isImportant !== false);

    await addTask({
      title: newTask.title,
      description: newTask.description,
      dueDate: newTask.dueDate,
      status: newTask.status as TaskStatus,
      priority: eq.priority,
      assignedTo: newTask.assignedTo,
      clientId: newTask.clientId === 'none' ? undefined : newTask.clientId,
      isUrgent: Boolean(newTask.isUrgent),
      isImportant: newTask.isImportant !== false,
      quadrant: eq.quadrant,
      eisenhowerQuadrant: eq.eisenhower,
      isTop3Daily: Boolean(newTask.isTop3Daily),
      delegatedBy: newTask.assignedTo !== currentUser?.id ? currentUser?.id : undefined,
      delegatedByName: newTask.assignedTo !== currentUser?.id ? currentUser?.name : undefined,
      delegationStatus: newTask.assignedTo !== currentUser?.id ? 'assigned' : undefined,
    } as any);
    
    setIsAddOpen(false);
    setNewTask({
      title: '',
      description: '',
      dueDate: format(new Date(), 'yyyy-MM-dd'),
      status: 'Pending',
      priority: 'Medium',
      assignedTo: currentUser?.id || '',
      clientId: 'none',
      isUrgent: false,
      isImportant: true,
      isTop3Daily: false,
    });
  };

  const handleEditTask = async () => {
    if (!editingTask || !editingTask.title || !editingTask.dueDate || !editingTask.assignedTo) return;
    const eq = resolveQuadrant(Boolean(editingTask.isUrgent), editingTask.isImportant !== false);

    await updateTask(editingTask.id, {
      title: editingTask.title,
      description: editingTask.description,
      dueDate: editingTask.dueDate,
      status: editingTask.status,
      priority: eq.priority,
      assignedTo: editingTask.assignedTo,
      clientId: editingTask.clientId === 'none' ? undefined : editingTask.clientId,
      isUrgent: Boolean(editingTask.isUrgent),
      isImportant: editingTask.isImportant !== false,
      quadrant: eq.quadrant,
      eisenhowerQuadrant: eq.eisenhower,
      isTop3Daily: Boolean(editingTask.isTop3Daily),
    } as any);
    
    setIsEditOpen(false);
    setEditingTask(null);
  };

  const handleDelegationAction = async (
    action: TaskFeedbackEntry['action']
  ) => {
    if (!feedbackTask || !currentUser) return;
    const entry: TaskFeedbackEntry = {
      id: `fb_${Date.now()}`,
      authorId: currentUser.id,
      authorName: currentUser.name || currentUser.email || 'Team',
      message:
        feedbackMessage.trim() ||
        (action === 'submit'
          ? 'Submitted deliverable for review.'
          : action === 'request_revision'
            ? 'Revision requested — please refine and resubmit.'
            : 'Mastery approved. Task owned & complete.'),
      action,
      createdAt: new Date().toISOString(),
    };
    const nextThread = [...(feedbackTask.feedbackThread || []), entry];
    const nextDelegationStatus =
      action === 'submit'
        ? 'submitted_for_review'
        : action === 'request_revision'
          ? 'revision_requested'
          : action === 'approve_mastery'
            ? 'mastered'
            : feedbackTask.delegationStatus;

    await updateTask(feedbackTask.id, {
      feedbackThread: nextThread,
      delegationStatus: nextDelegationStatus,
      status: action === 'approve_mastery' ? 'Completed' : action === 'request_revision' ? 'In Progress' : feedbackTask.status,
    } as any);
    setFeedbackMessage('');
    setFeedbackTask((prev) =>
      prev ? { ...prev, feedbackThread: nextThread, delegationStatus: nextDelegationStatus } : null
    );
    toast.success(
      action === 'approve_mastery'
        ? 'Delegated task marked Mastered!'
        : action === 'request_revision'
          ? 'Revision feedback sent to assignee.'
          : 'Update posted to delegation loop.'
    );
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'High': return 'text-red-500 bg-red-500/10 border-red-500/20';
      case 'Medium': return 'text-amber-500 bg-amber-500/10 border-amber-500/20';
      case 'Low': return 'text-green-500 bg-green-500/10 border-green-500/20';
      default: return 'text-muted-foreground bg-muted border-muted';
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'Completed': return <CheckCircle2 className="h-5 w-5 text-green-500" />;
      case 'In Progress': return <Clock className="h-5 w-5 text-amber-500" />;
      default: return <Circle className="h-5 w-5 text-muted-foreground" />;
    }
  };

  // Returns true when the current user is only an assignee (not the creator and not a manager+)
  const isAssigneeOnly = (task: Task): boolean => {
    if (!currentUser) return true;
    const role = currentUser.role;
    if (role === 'manager' || role === 'admin' || role === 'super_admin' || role === 'crm_admin') return false;
    if (task.createdBy === currentUser.id) return false;
    return task.assignedTo === currentUser.id;
  };

  const todayStr = format(new Date(), 'yyyy-MM-dd');
  const sevenDaysAgoStr = format(new Date(Date.now() - 6 * 86400000), 'yyyy-MM-dd');
  const monthPrefix = todayStr.slice(0, 7);
  const completedStrategic = tasks.filter(
    (tk) => tk.status === 'Completed' && (tk.isTop3Daily || tk.isImportant !== false)
  );
  const myTop3Today = tasks.filter(
    (tk) => tk.isTop3Daily && String(tk.dueDate || '').slice(0, 10) === todayStr && (isExecOrGm || tk.assignedTo === currentUser?.id)
  );
  const top3DayDone = completedStrategic.filter(
    (tk) => String((tk as any).completedAt || tk.dueDate || '').slice(0, 10) === todayStr
  ).length;
  const top3WeekCount = completedStrategic.filter((tk) => {
    const d = String((tk as any).completedAt || tk.dueDate || '').slice(0, 10);
    return d >= sevenDaysAgoStr && d <= todayStr;
  }).length;
  const top3MonthCount = completedStrategic.filter((tk) =>
    String((tk as any).completedAt || tk.dueDate || '').startsWith(monthPrefix)
  ).length;
  const unassignedDepts = useMemo(() => {
    if (!isInzan) return [];
    return INZAN_DEPARTMENTS.filter((dept) => {
      if (dept === 'Executive' || dept === 'Legal') return false;
      return !users.some(
        (u) =>
          u.role !== 'client' &&
          u.status !== 'nonworking' &&
          u.department === dept &&
          (String(u.jobTitle || '').toLowerCase().includes('manager') ||
            String(u.jobTitle || '').toLowerCase().includes('head'))
      );
    });
  }, [isInzan, users]);

  const sortedTasks = [...tasks]
    .filter((tk) => {
      if (viewFilter === 'top3') return tk.isTop3Daily === true;
      if (viewFilter === 'delegations') return Boolean(tk.delegatedBy) || tk.assignedTo !== tk.createdBy;
      return true;
    })
    .sort((a, b) => {
      if (a.status === 'Completed' && b.status !== 'Completed') return 1;
      if (a.status !== 'Completed' && b.status === 'Completed') return -1;
      if (a.isTop3Daily && !b.isTop3Daily) return -1;
      if (!a.isTop3Daily && b.isTop3Daily) return 1;
      return (toValidDate(a.dueDate)?.getTime() || 0) - (toValidDate(b.dueDate)?.getTime() || 0);
    });

  return (
    <div className="space-y-6">
      <div className={isInzan ? 'rounded-2xl border border-border/80 bg-card p-5 sm:p-6 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4' : 'flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3'}>
        <div className="space-y-1">
          {isInzan && (
            <p className="inzan-eyebrow text-muted-foreground">[ INZAN ATHLETICS · TASKS ]</p>
          )}
          <h2 className={isInzan ? 'inzan-display text-xl sm:text-2xl text-foreground' : 'text-2xl font-bold tracking-tight'}>{t('tasks.title')}</h2>
          <p className="text-muted-foreground text-sm">{t('tasks.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isInzan && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setActiveTab('inzan-ops')}
              className="gap-1.5"
            >
              <CalendarDays className="h-4 w-4" />
              Weekly Visual Planner
            </Button>
          )}
        <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
          <DialogTrigger render={
            <Button>
              <Plus className="mr-2 h-4 w-4" />
              {t('tasks.add_task')}
            </Button>
          } />
          <DialogContent className="w-[95vw] sm:max-w-xl md:max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-8">
            <DialogHeader>
              <DialogTitle>{t('tasks.add_task')}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label>{t('tasks.task_title')}</Label>
                <Input 
                  value={newTask.title} 
                  onChange={e => setNewTask({...newTask, title: e.target.value})} 
                  placeholder={t('tasks.task_title')}
                />
              </div>
              <div className="space-y-2">
                <Label>{t('tasks.task_description')}</Label>
                <Input 
                  value={newTask.description} 
                  onChange={e => setNewTask({...newTask, description: e.target.value})} 
                  placeholder={t('tasks.task_description')}
                />
              </div>
              <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    [ EISENHOWER MATRIX · AUTO-PRIORITY ]
                  </span>
                  <Badge variant="outline" className="text-[10px] font-mono">
                    {resolveQuadrant(Boolean(newTask.isUrgent), newTask.isImportant !== false).label}
                  </Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2">
                    <span className="text-xs font-semibold">Urgent?</span>
                    <Switch checked={Boolean(newTask.isUrgent)} onCheckedChange={(v) => setNewTask({ ...newTask, isUrgent: v })} />
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2">
                    <span className="text-xs font-semibold">Important?</span>
                    <Switch checked={newTask.isImportant !== false} onCheckedChange={(v) => setNewTask({ ...newTask, isImportant: v })} />
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2">
                    <span className="text-xs font-semibold">Top-3 Pin</span>
                    <Switch checked={Boolean(newTask.isTop3Daily)} onCheckedChange={(v) => setNewTask({ ...newTask, isTop3Daily: v })} />
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>{t('tasks.due_date')}</Label>
                  <Input 
                    type="date" 
                    value={newTask.dueDate} 
                    onChange={e => setNewTask({...newTask, dueDate: e.target.value})} 
                  />
                </div>
                <div className="space-y-2">
                  <Label>Auto-Assigned Priority</Label>
                  <Input
                    readOnly
                    value={resolveQuadrant(Boolean(newTask.isUrgent), newTask.isImportant !== false).priority}
                    className="bg-muted/40 font-semibold"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>{t('tasks.assign_to')}</Label>
                  <Select value={newTask.assignedTo} onValueChange={v => v && setNewTask({...newTask, assignedTo: v})}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {staffUsers.map(u => (
                        <SelectItem key={u.id} value={u.id}>{u.name || u.email || 'Unknown User'}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>{t('tasks.related_client')}</Label>
                  <Input
                    value={addClientSearch}
                    onChange={(e) => setAddClientSearch(e.target.value)}
                    placeholder="Search member by name, phone, email..."
                    className="h-8 text-xs"
                  />
                  <Select value={newTask.clientId || 'none'} onValueChange={v => v && setNewTask({...newTask, clientId: v})}>
                    <SelectTrigger><SelectValue placeholder={t('tasks.client')} /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t('leads.tabs.unassigned')}</SelectItem>
                      {filteredAddClients.map(c => (
                        <SelectItem key={c.id} value={c.id}>{c.name}{c.phone ? ` (${c.phone})` : ''}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Button className="w-full" onClick={handleAddTask} disabled={!newTask.title || !newTask.dueDate}>
                {t('tasks.create_task')}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        </div>
      </div>

      {/* Proactive Top-3 High-Impact Focus Strip + Delegation Filters */}
      <Card className="border-border bg-card">
        <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Star className="h-4 w-4 text-amber-500 fill-amber-500" />
              <span className="inzan-eyebrow text-xs font-bold text-foreground">
                [ TOP-3 DAILY HIGH-IMPACT CADENCE ]
              </span>
              <Badge variant="outline" className="text-[10px] font-mono">
                Today [{Math.min(3, top3DayDone)}/3 done · {Math.min(3, myTop3Today.length)} pinned] · Week [{top3WeekCount}/15] · Month [{top3MonthCount}/60]
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Pin and close 3 high-impact strategic deliverables per day (15/week · 60/month) so reactive floor fires never derail growth projects.
            </p>
            {isInzan && isExecOrGm && unassignedDepts.length > 0 && (
              <p className="text-[11px] font-semibold text-amber-500">
                [ACTING GM OVERSIGHT · KHALED / BIZO]: {unassignedDepts.join(', ')}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant={viewFilter === 'all' ? 'default' : 'outline'} onClick={() => setViewFilter('all')} className="h-8 text-xs">
              All Tasks [{tasks.length}]
            </Button>
            <Button size="sm" variant={viewFilter === 'top3' ? 'default' : 'outline'} onClick={() => setViewFilter('top3')} className="h-8 text-xs gap-1">
              <Star className="h-3 w-3" /> Top-3 Focus
            </Button>
            <Button size="sm" variant={viewFilter === 'delegations' ? 'default' : 'outline'} onClick={() => setViewFilter('delegations')} className="h-8 text-xs gap-1">
              <ShieldCheck className="h-3 w-3" /> {isExecOrGm ? 'Team Delegations' : 'Delegated'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4">
        {sortedTasks.length === 0 ? (
          <div className="text-center py-12 border rounded-lg bg-muted/20">
            <CheckCircle2 className="mx-auto h-12 w-12 text-muted-foreground/50 mb-4" />
            <h3 className="text-lg font-medium">{t('tasks.no_tasks')}</h3>
            <p className="text-muted-foreground">{t('tasks.caught_up')}</p>
          </div>
        ) : (
          sortedTasks.map(task => {
            const due = toValidDate(task.dueDate);
            const isOverdue = due ? (task.status !== 'Completed' && isBefore(due, new Date()) && !isToday(due)) : false;
            const assignedUser = users.find(u => u.id === task.assignedTo);
            const relatedClient = clients.find(c => c.id === task.clientId);

            return (
              <Card key={task.id} className={`transition-all ${task.status === 'Completed' ? 'opacity-60 bg-muted/50' : ''}`}>
                <CardContent className="p-4 sm:p-6 flex items-start gap-4">
                  <button 
                    onClick={() => updateTask(task.id, { status: task.status === 'Completed' ? 'Pending' : 'Completed' })}
                    className="mt-1 flex-shrink-0 hover:scale-110 transition-transform"
                  >
                    {getStatusIcon(task.status)}
                  </button>
                  
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div>
                        <h4 className={`font-medium text-base ${task.status === 'Completed' ? 'line-through text-muted-foreground' : ''}`}>
                          {task.title}
                        </h4>
                        {task.description && (
                          <p className="text-sm text-muted-foreground mt-1">{task.description}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0 flex-wrap">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          title={task.isTop3Daily ? 'Unpin from Top-3 Daily' : 'Pin to Top-3 Daily High-Impact'}
                          onClick={() => updateTask(task.id, { isTop3Daily: !task.isTop3Daily } as any)}
                        >
                          <Star className={`h-4 w-4 ${task.isTop3Daily ? 'text-amber-500 fill-amber-500' : 'text-muted-foreground'}`} />
                        </Button>
                        {task.delegationStatus && (
                          <Badge variant="outline" className="text-[10px] uppercase tracking-wider border-blue-500/30 text-blue-400">
                            [{task.delegationStatus.replace(/_/g, ' ')}]
                          </Badge>
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-[11px] gap-1"
                          onClick={() => {
                            setFeedbackTask(task);
                            setFeedbackMessage('');
                          }}
                        >
                          <MessageSquare className="h-3 w-3" />
                          Loop [{task.feedbackThread?.length || 0}]
                        </Button>
                        {task.quadrant && (
                          <Badge variant="outline" className="text-[11px] bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/30">
                            {task.quadrant}
                          </Badge>
                        )}
                        {task.department && (
                          <Badge variant="outline" className="text-[11px]">
                            {task.department}
                          </Badge>
                        )}
                        <Badge variant="outline" className={getPriorityColor(task.priority)}>
                          {task.priority}
                        </Badge>
                        <div className="flex gap-1">
                          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => {
                            setEditingTask(task);
                            setIsEditOpen(true);
                          }}>
                            <Edit className="h-4 w-4" />
                          </Button>
                          {!isAssigneeOnly(task) && (
                            <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive" onClick={() => deleteTask(task.id)}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                    
                    <div className="flex flex-wrap items-center gap-4 mt-4 text-xs text-muted-foreground">
                      <div className={`flex items-center gap-1 ${isOverdue ? 'text-destructive font-medium' : ''}`}>
                        <CalendarIcon className="h-3.5 w-3.5" />
                        {safeFormatDate(task.dueDate, 'MMM d, yyyy')}
                        {isOverdue && <AlertCircle className="h-3.5 w-3.5 ml-1" />}
                      </div>
                      
                      {assignedUser && (
                        <div className="flex items-center gap-1">
                          <span className="font-medium">{t('tasks.assignee')}:</span> {assignedUser.name}
                        </div>
                      )}
                      
                      {relatedClient && (
                        <div className="flex items-center gap-1">
                          <span className="font-medium">{t('tasks.client')}:</span> {relatedClient.name}
                        </div>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })
        )}
      </div>

      <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
        <DialogContent className="w-[95vw] sm:max-w-xl md:max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-8">
          <DialogHeader>
            <DialogTitle>{editingTask && isAssigneeOnly(editingTask) ? t('tasks.update_task_status') : t('tasks.edit_task')}</DialogTitle>
          </DialogHeader>
          {editingTask && (
            <div className="space-y-4 py-4">
              {isAssigneeOnly(editingTask) ? (
                /* Assignees can only change status */
                <>
                  <p className="text-sm text-muted-foreground border rounded-md p-3 bg-muted/30">
                    <strong>{editingTask.title}</strong>
                    {editingTask.description && <span className="block mt-1">{editingTask.description}</span>}
                  </p>
                  <div className="space-y-2">
                    <Label>{t('tasks.status')}</Label>
                    <Select value={editingTask.status} onValueChange={(v) => v && setEditingTask({...editingTask, status: v as TaskStatus})}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Pending">Pending</SelectItem>
                        <SelectItem value="In Progress">In Progress</SelectItem>
                        <SelectItem value="Completed">Completed</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </>
              ) : (
                /* Creators / managers get full edit */
                <>
                  <div className="space-y-2">
                    <Label>{t('tasks.task_title')}</Label>
                    <Input
                       value={editingTask.title}
                       onChange={e => setEditingTask({...editingTask, title: e.target.value})}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>{t('tasks.task_description')}</Label>
                    <Input
                      value={editingTask.description || ''}
                      onChange={e => setEditingTask({...editingTask, description: e.target.value})}
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>{t('tasks.due_date')}</Label>
                      <Input
                        type="date"
                        value={editingTask.dueDate}
                        onChange={e => setEditingTask({...editingTask, dueDate: e.target.value})}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>{t('tasks.status')}</Label>
                      <Select value={editingTask.status} onValueChange={(v) => v && setEditingTask({...editingTask, status: v as TaskStatus})}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Pending">Pending</SelectItem>
                          <SelectItem value="In Progress">In Progress</SelectItem>
                          <SelectItem value="Completed">Completed</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                        [ EISENHOWER MATRIX · AUTO-PRIORITY ]
                      </span>
                      <Badge variant="outline" className="text-[10px] font-mono">
                        {resolveQuadrant(Boolean(editingTask.isUrgent), editingTask.isImportant !== false).label}
                      </Badge>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2">
                        <span className="text-xs font-semibold">Urgent?</span>
                        <Switch checked={Boolean(editingTask.isUrgent)} onCheckedChange={(v) => setEditingTask({ ...editingTask, isUrgent: v })} />
                      </div>
                      <div className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2">
                        <span className="text-xs font-semibold">Important?</span>
                        <Switch checked={editingTask.isImportant !== false} onCheckedChange={(v) => setEditingTask({ ...editingTask, isImportant: v })} />
                      </div>
                      <div className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2">
                        <span className="text-xs font-semibold">Top-3 Pin</span>
                        <Switch checked={Boolean(editingTask.isTop3Daily)} onCheckedChange={(v) => setEditingTask({ ...editingTask, isTop3Daily: v })} />
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Auto-Assigned Priority</Label>
                      <Input
                        readOnly
                        value={resolveQuadrant(Boolean(editingTask.isUrgent), editingTask.isImportant !== false).priority}
                        className="bg-muted/40 font-semibold"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>{t('tasks.assign_to')}</Label>
                      <Select value={editingTask.assignedTo} onValueChange={v => v && setEditingTask({...editingTask, assignedTo: v})}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {staffUsers.map(u => (
                            <SelectItem key={u.id} value={u.id}>{u.name || u.email || 'Unknown User'}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label>{t('tasks.related_client')}</Label>
                    <Input
                      value={editClientSearch}
                      onChange={(e) => setEditClientSearch(e.target.value)}
                      placeholder="Search member by name, phone, email..."
                      className="h-8 text-xs"
                    />
                    <Select value={editingTask.clientId || 'none'} onValueChange={v => v && setEditingTask({...editingTask, clientId: v})}>
                      <SelectTrigger><SelectValue placeholder={t('tasks.client')} /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">{t('leads.tabs.unassigned')}</SelectItem>
                        {filteredEditClients.map(c => (
                          <SelectItem key={c.id} value={c.id}>{c.name}{c.phone ? ` (${c.phone})` : ''}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </>
              )}
              <Button className="w-full" onClick={handleEditTask} disabled={!editingTask.title || !editingTask.dueDate}>
                {t('tasks.save_changes')}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delegation & Revision Feedback Loop Dialog ("Second Line of Defense") */}
      <Dialog open={feedbackTask !== null} onOpenChange={(o) => !o && setFeedbackTask(null)}>
        <DialogContent className="sm:max-w-lg border-border bg-card">
          <DialogHeader>
            <DialogTitle className="text-base font-bold flex items-center justify-between gap-2">
              <span className="truncate">{feedbackTask?.title}</span>
              {feedbackTask?.delegationStatus && (
                <Badge variant="outline" className="text-[10px] uppercase">
                  [{feedbackTask.delegationStatus.replace(/_/g, ' ')}]
                </Badge>
              )}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="max-h-56 overflow-y-auto space-y-2 border border-border rounded-xl p-3 bg-muted/15">
              {(!feedbackTask?.feedbackThread || feedbackTask.feedbackThread.length === 0) ? (
                <p className="text-xs text-muted-foreground text-center py-4">
                  No revision feedback yet. Submit deliverable notes or coach feedback below to build mastery.
                </p>
              ) : (
                feedbackTask.feedbackThread.map((entry) => (
                  <div key={entry.id} className="rounded-lg border border-border bg-card p-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-foreground">{entry.authorName}</span>
                      <Badge variant="outline" className="text-[9px] uppercase">
                        {entry.action.replace(/_/g, ' ')}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground">{entry.message}</p>
                  </div>
                ))
              )}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Revision / Submission Note</Label>
              <Input
                value={feedbackMessage}
                onChange={(e) => setFeedbackMessage(e.target.value)}
                placeholder="Write coaching feedback, revision request, or completion summary..."
              />
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button type="button" size="sm" variant="outline" onClick={() => handleDelegationAction('comment')}>
                Post Comment
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => handleDelegationAction('submit')}>
                Submit for Review
              </Button>
              {!isAssigneeOnly(feedbackTask!) && (
                <>
                  <Button type="button" size="sm" variant="outline" className="border-amber-500/40 text-amber-400" onClick={() => handleDelegationAction('request_revision')}>
                    Request Revision
                  </Button>
                  <Button type="button" size="sm" onClick={() => handleDelegationAction('approve_mastery')}>
                    Approve Mastery ✓
                  </Button>
                </>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

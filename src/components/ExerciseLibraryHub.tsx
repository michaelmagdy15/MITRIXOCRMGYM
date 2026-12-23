import React, { useState, useMemo, useEffect } from 'react';
import {
  FULL_EXERCISE_CATALOG,
  ExerciseCatalogItem,
  ExerciseCategory,
  ExerciseEquipment,
} from '../data/exerciseLibraryData';
import {
  POPULAR_WORKOUT_TEMPLATES,
  PROGRAM_CATEGORIES,
  ProgramCategory,
} from '../data/workoutTemplatesData';
import { db, getTenantId } from '../firebase';
import { AddCustomExerciseDialog } from './AddCustomExerciseDialog';
import {
  collection,
  query,
  onSnapshot,
  addDoc,
  deleteDoc,
  doc,
  updateDoc,
  where,
  getDocs,
} from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { useAppContext } from '../context';
import { Client } from '../types';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Dumbbell,
  Search,
  Sparkles,
  Plus,
  Trash2,
  Send,
  CheckCircle2,
  BookOpen,
  Layers,
  Calendar,
  User,
  Info,
  X,
  Flame,
  Filter,
  TrendingUp,
  MessageSquare,
  Edit,
  Shield,
  Lock,
  EyeOff,
  Unlock,
  MapPin,
  Timer,
  ClipboardList,
} from 'lucide-react';
import { toast } from 'sonner';
import GymFloorPlan2D from './GymFloorPlan2D';
import {
  getGuardedWorkoutSections,
  enableNativeScreenPrivacy,
  disableNativeScreenPrivacy,
} from '../utils/workoutGuard';
import AthletePerformanceDashboard from '../member/components/AthletePerformanceDashboard';
import { WorkoutTimerSuite } from '../member/components/WorkoutTimerSuite';
import { FreeForAllWorkoutLogger } from '../member/components/FreeForAllWorkoutLogger';
import type { WorkoutTimerLogDraft } from '../member/contexts/WorkoutTimerContext';
import { triggerHaptic } from '../utils/haptics';

const CATEGORIES: ('All' | ExerciseCategory)[] = [
  'All',
  'Calisthenics',
  'Chest',
  'Back',
  'Legs',
  'Shoulders',
  'Arms & Core',
  'Conditioning',
];

const EQUIPMENTS: ('All' | ExerciseEquipment)[] = [
  'All',
  'Bodyweight',
  'Barbell',
  'Dumbbell',
  'Cable',
  'Machine',
  'Kettlebell',
  'Bands & Rings',
];

interface TemplateExerciseItem {
  name: string;
  category: ExerciseCategory;
  equipment?: ExerciseEquipment;
  targetSets: number;
  targetReps: number;
  targetWeightKg: number;
  notes?: string;
  gifUrl?: string;
  instructions?: string[];
}

interface PeerReviewMessage {
  senderId: string;
  senderName: string;
  text: string;
  createdAt: string;
}

interface WorkoutTemplatePeerReview {
  status: 'open' | 'sent_back' | 'resolved';
  requestedById: string;
  requestedByName: string;
  reviewerId: string;
  reviewerName: string;
  messages: PeerReviewMessage[];
  updatedAt: string;
}

interface WorkoutTemplateDoc {
  id: string;
  name: string;
  description: string;
  category?: string;
  programCategory?: string;
  programSource?: string;
  difficulty?: string;
  createdById?: string;
  createdByName?: string;
  createdAt?: string;
  isSystem?: boolean;
  peerReview?: WorkoutTemplatePeerReview;
  items: TemplateExerciseItem[];
}

const CATALOG_BY_NAME = new Map<string, ExerciseCatalogItem>();
for (const ex of FULL_EXERCISE_CATALOG) {
  CATALOG_BY_NAME.set(ex.name.toLowerCase(), ex);
}

export type ExerciseHubSubView = 'library' | 'templates' | 'assigned' | 'stats' | 'floorplan' | 'timers' | 'freestyle';

interface ExerciseLibraryHubProps {
  mode?: 'staff' | 'member';
  memberClient?: Client | null;
  initialSubView?: ExerciseHubSubView;
  onStartFloorWithClient?: (client?: Client | null) => void;
}

export default function ExerciseLibraryHub({
  mode = 'staff',
  memberClient = null,
  initialSubView,
  onStartFloorWithClient,
}: ExerciseLibraryHubProps) {
  const { currentUser } = useAuth();
  const { clients } = useAppContext();
  const isInzan = getTenantId() === 'inzanathletics';

  const [activeSubView, setActiveSubView] = useState<ExerciseHubSubView>(initialSubView || 'library');
  const [pendingTimerDraft, setPendingTimerDraft] = useState<WorkoutTimerLogDraft | null>(null);
  const [workoutToLog, setWorkoutToLog] = useState<any | null>(null);

  useEffect(() => {
    if (initialSubView) {
      setActiveSubView(initialSubView);
    }
  }, [initialSubView]);
  const [mapFocusExercise, setMapFocusExercise] = useState<ExerciseCatalogItem | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'All' | ExerciseCategory>('All');
  const [selectedEquipment, setSelectedEquipment] = useState<'All' | ExerciseEquipment>('All');
  const [visibleCount, setVisibleCount] = useState(36);

  // Template filtering & search state (declared before all useEffects to prevent TDZ)
  const [templateSearch, setTemplateSearch] = useState('');
  const [selectedProgramCategory, setSelectedProgramCategory] = useState<ProgramCategory>('All');

  // Selected exercise for full detail modal
  const [detailExercise, setDetailExercise] = useState<ExerciseCatalogItem | null>(null);

  // Custom templates from Firestore
  const [customTemplates, setCustomTemplates] = useState<WorkoutTemplateDoc[]>([]);
  const [customExercises, setCustomExercises] = useState<ExerciseCatalogItem[]>([]);
  const [addCustomExOpen, setAddCustomExOpen] = useState(false);
  // Assigned workouts from Firestore
  const [assignedWorkouts, setAssignedWorkouts] = useState<any[]>([]);

  // Template / Assignment Draft Builder State
  const [builderOpen, setBuilderOpen] = useState(false);
  const [builderMode, setBuilderMode] = useState<'template' | 'assign'>('template');
  const [builderTitle, setBuilderTitle] = useState('');
  const [builderDescription, setBuilderDescription] = useState('');
  const [builderClientId, setBuilderClientId] = useState('');
  const [builderClientSearch, setBuilderClientSearch] = useState('');
  const [builderDate, setBuilderDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [builderExercises, setBuilderExercises] = useState<TemplateExerciseItem[]>([]);
  const [builderPickerSearch, setBuilderPickerSearch] = useState('');
  const [builderPickerCategory, setBuilderPickerCategory] = useState<'All' | ExerciseCategory>('All');
  const [builderWorkoutGuard, setBuilderWorkoutGuard] = useState<boolean>(isInzan);
  const [isSavingBuilder, setIsSavingBuilder] = useState(false);

  const guardUnlocksStorageKey = useMemo(
    () => `inzan_workout_guard_unlocks_${memberClient?.id || currentUser?.id || 'guest'}`,
    [memberClient?.id, currentUser?.id]
  );
  const [unlockedSectionsByWorkout, setUnlockedSectionsByWorkout] = useState<Record<string, number>>(() => {
    try {
      const key = `inzan_workout_guard_unlocks_${memberClient?.id || currentUser?.id || 'guest'}`;
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return {};
  });
  const [privacyShieldActive, setPrivacyShieldActive] = useState(false);

  // Quick staging tray when browsing the library in staff mode
  const [stagedItems, setStagedItems] = useState<TemplateExerciseItem[]>([]);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [staffColleagues, setStaffColleagues] = useState<{ id: string; name: string; roleLabel?: string }[]>([]);
  const [showPeerReviewsOnly, setShowPeerReviewsOnly] = useState(false);
  const [reviewModalTemplate, setReviewModalTemplate] = useState<WorkoutTemplateDoc | null>(null);
  const [selectedReviewerId, setSelectedReviewerId] = useState('');
  const [reviewMessageInput, setReviewMessageInput] = useState('');
  const [isSendingReview, setIsSendingReview] = useState(false);

  useEffect(() => {
    if (mode !== 'staff') return;
    Promise.all([getDocs(collection(db, 'coaches')), getDocs(collection(db, 'users'))])
      .then(([coachesSnap, usersSnap]) => {
        const map = new Map<string, { id: string; name: string; roleLabel?: string }>();
        coachesSnap.docs.forEach((d) => {
          const data = d.data() as any;
          if (data.status === 'Inactive' || data.active === false) return;
          const uid = data.userId || d.id;
          map.set(uid, { id: uid, name: data.name || 'Coach', roleLabel: data.jobTitle || data.specialty || 'Coach' });
        });
        usersSnap.docs.forEach((d) => {
          const data = d.data() as any;
          if (['coach', 'fitness_manager', 'studio_manager', 'admin', 'manager'].includes(String(data.role || ''))) {
            map.set(d.id, { id: d.id, name: data.name || 'Staff', roleLabel: data.jobTitle || data.role });
          }
        });
        setStaffColleagues(Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch(() => {});
  }, [mode]);

  useEffect(() => {
    setVisibleCount(36);
  }, [searchQuery, selectedCategory, selectedEquipment]);

  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'exerciseLibrary'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) }))
          .filter((d) => d && d.name)
          .map((d) => ({
            id: d.id,
            name: String(d.name),
            category: (d.category || 'Calisthenics') as ExerciseCategory,
            equipment: (d.equipment || 'Bodyweight') as ExerciseEquipment,
            bodyPart: String(d.bodyPart || d.category || 'full body'),
            target: String(d.target || d.category || 'general'),
            gifUrl: String(d.gifUrl || ''),
            instructions: Array.isArray(d.instructions) ? d.instructions : [],
            secondary: Array.isArray(d.secondary) ? d.secondary : [],
          })) as ExerciseCatalogItem[];
        setCustomExercises(list);
      },
      () => {}
    );
    return () => unsub();
  }, []);

    useEffect(() => {
    const q = query(collection(db, 'workoutTemplates'));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as any), id: d.id } as WorkoutTemplateDoc))
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        setCustomTemplates(list);
      },
      () => {}
    );
    return () => unsub();
  }, []);

  const localWorkoutsStorageKey = useMemo(
    () => `member_assigned_workouts_${memberClient?.id || currentUser?.id || 'guest'}`,
    [memberClient?.id, currentUser?.id]
  );

  const readLocalAssignedWorkouts = (): any[] => {
    try {
      const raw = localStorage.getItem(localWorkoutsStorageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const writeLocalAssignedWorkouts = (list: any[]) => {
    try {
      localStorage.setItem(localWorkoutsStorageKey, JSON.stringify(list));
    } catch {}
  };

  useEffect(() => {
    const localSaved = mode === 'member' ? readLocalAssignedWorkouts() : [];
    if (localSaved.length > 0) {
      setAssignedWorkouts(localSaved);
    }

    const q =
      mode === 'member' && memberClient?.id
        ? query(collection(db, 'assignedWorkouts'), where('clientId', '==', memberClient.id))
        : query(collection(db, 'assignedWorkouts'));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const remoteList = snap.docs.map((d) => ({ ...(d.data() as any), id: d.id }));
        const localCurrent = mode === 'member' ? readLocalAssignedWorkouts() : [];
        const mergedMap = new Map<string, any>();
        localCurrent.forEach((item) => {
          if (item?.id) mergedMap.set(item.id, item);
        });
        remoteList.forEach((item) => {
          if (item?.id) mergedMap.set(item.id, item);
        });
        const merged = Array.from(mergedMap.values()).sort((a, b) =>
          String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
        );
        setAssignedWorkouts(merged);
      },
      () => {
        if (mode === 'member') {
          setAssignedWorkouts(readLocalAssignedWorkouts());
        }
      }
    );
    return () => unsub();
  }, [mode, memberClient?.id, localWorkoutsStorageKey]);

  const hasActiveGuardedWorkout = useMemo(() => {
    if (mode !== 'member' || activeSubView !== 'assigned') return false;
    return assignedWorkouts.some(
      (w) => w.workoutGuardEnabled === true || (isInzan && w.workoutGuardEnabled !== false)
    );
  }, [mode, activeSubView, assignedWorkouts, isInzan]);

  useEffect(() => {
    if (!hasActiveGuardedWorkout) {
      setPrivacyShieldActive(false);
      disableNativeScreenPrivacy();
      return;
    }

    enableNativeScreenPrivacy();

    const triggerShield = () => setPrivacyShieldActive(true);
    const onKeyDown = (e: KeyboardEvent) => {
      const k = String(e.key || '').toLowerCase();
      if (
        e.key === 'PrintScreen' ||
        (e.metaKey && e.shiftKey && ['3', '4', '5', 's'].includes(k)) ||
        ((e.ctrlKey || e.metaKey) && ['p', 's'].includes(k))
      ) {
        e.preventDefault();
        triggerShield();
      }
    };
    const onVisibility = () => {
      if (document.hidden) triggerShield();
    };
    const onBlur = () => triggerShield();
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('contextmenu', onContextMenu);

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('contextmenu', onContextMenu);
      disableNativeScreenPrivacy();
    };
  }, [hasActiveGuardedWorkout]);

  const unlockNextWorkoutSection = (workoutId: string, nextCount: number) => {
    setUnlockedSectionsByWorkout((prev) => {
      const next = { ...prev, [workoutId]: nextCount };
      try {
        localStorage.setItem(guardUnlocksStorageKey, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const locateExerciseOnMap = (ex: ExerciseCatalogItem) => {
    setMapFocusExercise(ex);
    setDetailExercise(null);
    setActiveSubView('floorplan');
  };

  const categoryCounts = useMemo(() => {
    const mergedCatalog = [...customExercises, ...FULL_EXERCISE_CATALOG];
    const counts: Record<string, number> = { All: mergedCatalog.length };
    for (const c of CATEGORIES) {
      if (c !== 'All') counts[c] = 0;
    }
    for (const ex of mergedCatalog) {
      counts[ex.category] = (counts[ex.category] || 0) + 1;
    }
    return counts;
  }, [customExercises]);

  const filteredExercises = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...customExercises, ...FULL_EXERCISE_CATALOG].filter((ex) => {
      if (selectedCategory !== 'All' && ex.category !== selectedCategory) return false;
      if (selectedEquipment !== 'All' && ex.equipment !== selectedEquipment) return false;
      if (!q) return true;
      return (
        ex.name.toLowerCase().includes(q) ||
        ex.category.toLowerCase().includes(q) ||
        ex.equipment.toLowerCase().includes(q) ||
        (ex.target && ex.target.toLowerCase().includes(q)) ||
        (ex.secondary && ex.secondary.some((s) => s.toLowerCase().includes(q)))
      );
    });
  }, [customExercises, searchQuery, selectedCategory, selectedEquipment]);

  const visibleExercises = useMemo(
    () => filteredExercises.slice(0, visibleCount),
    [filteredExercises, visibleCount]
  );

  const allTemplates = useMemo(() => {
    const byId = new Map<string, WorkoutTemplateDoc>();
    for (const tpl of POPULAR_WORKOUT_TEMPLATES) {
      byId.set(tpl.id, {
        ...tpl,
        isSystem: true,
        items: (tpl.items || []).map((item) => {
          const meta = CATALOG_BY_NAME.get(item.name.toLowerCase());
          return {
            ...item,
            gifUrl: item.gifUrl || meta?.gifUrl,
            instructions: item.instructions || meta?.instructions,
          };
        }),
      });
    }
    for (const custom of customTemplates) {
      const rawItems: TemplateExerciseItem[] = Array.isArray(custom.items)
        ? custom.items
        : Array.isArray((custom as any).exercises)
          ? (custom as any).exercises
          : [];
      if (rawItems.length === 0) continue;
      byId.set(custom.id, {
        ...custom,
        items: rawItems.map((item) => {
          const meta = CATALOG_BY_NAME.get((item.name || '').toLowerCase());
          return {
            ...item,
            targetSets: Number(item.targetSets ?? (item as any).sets ?? 3),
            targetReps: Number(item.targetReps ?? parseInt(String((item as any).reps || '10'), 10) ?? 10),
            targetWeightKg: Number(item.targetWeightKg ?? 0),
            gifUrl: item.gifUrl || meta?.gifUrl,
            instructions: item.instructions || meta?.instructions,
          };
        }),
      });
    }
    return Array.from(byId.values());
  }, [customTemplates]);

  const programCategoryCounts = useMemo(() => {
    const counts: Record<string, number> = { All: allTemplates.length };
    for (const cat of PROGRAM_CATEGORIES) {
      if (cat !== 'All') counts[cat] = 0;
    }
    for (const tpl of allTemplates) {
      const cat = tpl.programCategory || tpl.category || 'Trending Splits';
      counts[cat] = (counts[cat] || 0) + 1;
    }
    return counts;
  }, [allTemplates]);

  const activePeerReviewsCount = useMemo(
    () =>
      allTemplates.filter(
        (tpl) => tpl.peerReview && tpl.peerReview.status !== 'resolved'
      ).length,
    [allTemplates]
  );

  const filteredTemplates = useMemo(() => {
    const q = templateSearch.trim().toLowerCase();
    return allTemplates.filter((tpl) => {
      if (showPeerReviewsOnly && !tpl.peerReview) return false;
      const cat = tpl.programCategory || tpl.category || 'Trending Splits';
      if (selectedProgramCategory !== 'All' && cat !== selectedProgramCategory) return false;
      if (!q) return true;
      return (
        tpl.name.toLowerCase().includes(q) ||
        (tpl.description || '').toLowerCase().includes(q) ||
        (tpl.programSource || '').toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q) ||
        tpl.items.some((i) => i.name.toLowerCase().includes(q))
      );
    });
  }, [allTemplates, selectedProgramCategory, templateSearch, showPeerReviewsOnly]);

  const filteredClients = useMemo(() => {
    const active = (clients || []).filter((c) => c.status !== 'Lead');
    const q = builderClientSearch.trim().toLowerCase();
    if (!q) return active.slice(0, 60);
    return active
      .filter(
        (c) =>
          (c.name || '').toLowerCase().includes(q) ||
          (c.memberId || '').toLowerCase().includes(q) ||
          (c.phone || '').toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [clients, builderClientSearch]);

  const builderCatalogMatches = useMemo(() => {
    const q = builderPickerSearch.trim().toLowerCase();
    return [...customExercises, ...FULL_EXERCISE_CATALOG].filter((ex) => {
      if (builderPickerCategory !== 'All' && ex.category !== builderPickerCategory) return false;
      if (!q) return true;
      return (
        ex.name.toLowerCase().includes(q) ||
        (ex.target && ex.target.toLowerCase().includes(q)) ||
        ex.equipment.toLowerCase().includes(q)
      );
    }).slice(0, 40);
  }, [customExercises, builderPickerSearch, builderPickerCategory]);

  const handleToggleStageExercise = (ex: ExerciseCatalogItem) => {
    setStagedItems((prev) => {
      const exists = prev.some((i) => i.name === ex.name);
      if (exists) {
        return prev.filter((i) => i.name !== ex.name);
      }
      return [
        ...prev,
        {
          name: ex.name,
          category: ex.category,
          equipment: ex.equipment,
          targetSets: 3,
          targetReps: 10,
          targetWeightKg: 0,
          notes: '',
          gifUrl: ex.gifUrl,
          instructions: ex.instructions,
        },
      ];
    });
  };

  const openBuilderFromStaged = (targetMode: 'template' | 'assign') => {
    setBuilderMode(targetMode);
    setBuilderTitle(targetMode === 'template' ? 'Custom Coach Template' : 'Assigned Coach Workout');
    setBuilderDescription('');
    setBuilderExercises([...stagedItems]);
    setBuilderOpen(true);
  };

  const openAssignFromTemplate = (tpl: WorkoutTemplateDoc) => {
    setBuilderMode('assign');
    setBuilderTitle(tpl.name);
    setBuilderDescription(tpl.description || '');
    setBuilderExercises(
      tpl.items.map((i) => {
        const meta = CATALOG_BY_NAME.get(i.name.toLowerCase());
        return {
          ...i,
          gifUrl: i.gifUrl || meta?.gifUrl,
          instructions: i.instructions || meta?.instructions,
        };
      })
    );
    setBuilderOpen(true);
  };

  const openNewTemplateModal = () => {
    setEditingTemplateId(null);
    setBuilderMode('template');
    setBuilderTitle('');
    setBuilderDescription('');
    setBuilderExercises(stagedItems.length > 0 ? [...stagedItems] : []);
    setBuilderOpen(true);
  };

  const openEditTemplateModal = (tpl: WorkoutTemplateDoc) => {
    setEditingTemplateId(tpl.id);
    setBuilderMode('template');
    setBuilderTitle(tpl.name);
    setBuilderDescription(tpl.description || '');
    setBuilderExercises(tpl.items.map((i) => ({ ...i })));
    setBuilderOpen(true);
  };

  const handleOpenPeerReview = (tpl: WorkoutTemplateDoc) => {
    setReviewModalTemplate(tpl);
    setSelectedReviewerId(
      tpl.peerReview?.reviewerId ||
      staffColleagues.find((c) => c.id !== currentUser?.id)?.id ||
      ''
    );
    setReviewMessageInput('');
  };

  const handleSubmitPeerReview = async (nextStatus: 'open' | 'sent_back' | 'resolved') => {
    if (!reviewModalTemplate || !currentUser) return;
    const existing = reviewModalTemplate.peerReview;
    const chosenId = selectedReviewerId || existing?.reviewerId || '';
    const reviewerObj = staffColleagues.find((c) => c.id === chosenId);
    const reviewerName = reviewerObj?.name || existing?.reviewerName || 'Colleague';

    if (!existing && !chosenId) {
      toast.error('Please pick a colleague to review this template.');
      return;
    }

    const msgText = reviewMessageInput.trim();
    if (nextStatus !== 'resolved' && !msgText) {
      toast.error('Enter a review note or message for your colleague.');
      return;
    }

    setIsSendingReview(true);
    try {
      const nowIso = new Date().toISOString();
      const newMessages: PeerReviewMessage[] = [
        ...(existing?.messages || []),
        ...(msgText
          ? [{
              senderId: currentUser.id,
              senderName: currentUser.name || 'Coach',
              text: msgText,
              createdAt: nowIso,
            }]
          : []),
      ];

      const updatedReview: WorkoutTemplatePeerReview = {
        status: nextStatus,
        requestedById: existing?.requestedById || currentUser.id,
        requestedByName: existing?.requestedByName || currentUser.name || 'Coach',
        reviewerId: chosenId || existing?.reviewerId || '',
        reviewerName,
        messages: newMessages,
        updatedAt: nowIso,
      };

      await updateDoc(doc(db, 'workoutTemplates', reviewModalTemplate.id), {
        peerReview: updatedReview,
        updatedAt: nowIso,
      });

      const notifyRecipientId =
        currentUser.id === updatedReview.reviewerId
          ? updatedReview.requestedById
          : updatedReview.reviewerId;
      if (notifyRecipientId) {
        await addDoc(collection(db, 'notifications'), {
          type: 'workout_peer_review',
          title:
            nextStatus === 'resolved'
              ? `Workout Review Resolved: ${reviewModalTemplate.name}`
              : nextStatus === 'sent_back'
              ? `Workout Sent Back: ${reviewModalTemplate.name}`
              : `Workout Review Request: ${reviewModalTemplate.name}`,
          body: msgText || `${currentUser.name || 'Coach'} updated "${reviewModalTemplate.name}".`,
          recipientUid: notifyRecipientId,
          recipientId: notifyRecipientId,
          coachName: currentUser.id === updatedReview.reviewerId ? updatedReview.requestedByName : updatedReview.reviewerName,
          read: false,
          createdAt: nowIso,
        }).catch(() => {});
      }

      setReviewModalTemplate({ ...reviewModalTemplate, peerReview: updatedReview });
      setReviewMessageInput('');
      toast.success(
        nextStatus === 'resolved'
          ? 'Peer review marked resolved!'
          : nextStatus === 'sent_back'
          ? 'Sent back with your notes & edits!'
          : `Sent to ${reviewerName} for review!`
      );
    } catch (err) {
      console.error('Error updating peer review:', err);
      toast.error('Failed to send review update.');
    } finally {
      setIsSendingReview(false);
    }
  };

  const handleSaveBuilder = async () => {
    if (!builderTitle.trim()) {
      toast.error('Please enter a workout / template title');
      return;
    }
    if (builderExercises.length === 0) {
      toast.error('Please add at least one exercise');
      return;
    }

    setIsSavingBuilder(true);
    try {
      const sanitizedItems = builderExercises.map((item) => {
        const meta = CATALOG_BY_NAME.get(item.name.toLowerCase());
        return {
          name: item.name,
          category: item.category,
          equipment: item.equipment || meta?.equipment || 'Bodyweight',
          targetSets: Number(item.targetSets) || 3,
          targetReps: Number(item.targetReps) || 10,
          targetWeightKg: Number(item.targetWeightKg) || 0,
          notes: item.notes || '',
          gifUrl: item.gifUrl || meta?.gifUrl || '',
          instructions: item.instructions || meta?.instructions || [],
        };
      });

      if (builderMode === 'template') {
        if (editingTemplateId) {
          await updateDoc(doc(db, 'workoutTemplates', editingTemplateId), {
            name: builderTitle.trim(),
            description: builderDescription.trim() || `${sanitizedItems.length} exercises`,
            items: sanitizedItems,
            updatedAt: new Date().toISOString(),
          });
          toast.success(`Updated workout template "${builderTitle.trim()}"!`);
        } else {
          await addDoc(collection(db, 'workoutTemplates'), {
            name: builderTitle.trim(),
            description: builderDescription.trim() || `${sanitizedItems.length} exercises`,
            items: sanitizedItems,
            createdById: currentUser?.id || '',
            createdByName: currentUser?.name || 'Coach',
            createdAt: new Date().toISOString(),
          });
          toast.success(`Saved workout template "${builderTitle.trim()}"!`);
        }
        setEditingTemplateId(null);
        setStagedItems([]);
        setBuilderOpen(false);
        setActiveSubView('templates');
      } else {
        const targetClient = (clients || []).find((c) => c.id === builderClientId);
        if (!targetClient) {
          toast.error('Please select a client to assign this workout to');
          setIsSavingBuilder(false);
          return;
        }
        await addDoc(collection(db, 'assignedWorkouts'), {
          clientId: targetClient.id,
          clientName: targetClient.name || 'Member',
          coachId: currentUser?.id || '',
          coachName: currentUser?.name || 'Coach',
          title: builderTitle.trim(),
          scheduledDate: builderDate,
          coachNotes: builderDescription.trim(),
          exercises: sanitizedItems,
          workoutGuardEnabled: builderWorkoutGuard,
          status: 'Assigned',
          createdAt: new Date().toISOString(),
        });

        await addDoc(collection(db, 'notifications'), {
          recipientId: targetClient.id,
          clientId: targetClient.id,
          title: `New Workout Assigned: ${builderTitle.trim()}`,
          body: `${currentUser?.name || 'Your Coach'} assigned "${builderTitle.trim()}" (${sanitizedItems.length} exercises) for ${builderDate}.`,
          type: 'workout_assigned',
          read: false,
          createdAt: new Date().toISOString(),
        });

        toast.success(`Assigned "${builderTitle.trim()}" to ${targetClient.name}!`);
        setStagedItems([]);
        setBuilderOpen(false);
        setActiveSubView('assigned');
      }
    } catch (err: any) {
      toast.error('Failed to save: ' + (err?.message || 'Unknown error'));
    } finally {
      setIsSavingBuilder(false);
    }
  };

  const handleMarkAssignedDone = async (w: any) => {
    const completedAt = new Date().toISOString();
    try {
      await updateDoc(doc(db, 'assignedWorkouts', w.id), {
        status: 'Completed',
        completedAt,
      });
    } catch {
      // Fallback: update local storage & state so member completion always succeeds
    }
    setAssignedWorkouts((prev) => {
      const next = prev.map((item) =>
        item.id === w.id ? { ...item, status: 'Completed', completedAt } : item
      );
      if (mode === 'member') writeLocalAssignedWorkouts(next);
      return next;
    });
    toast.success(`Completed "${w.title}"!`);
  };

  const catalogCountLabel = (customExercises.length + FULL_EXERCISE_CATALOG.length).toLocaleString();
  const hasActiveLibraryFilters = Boolean(searchQuery.trim()) || selectedCategory !== 'All' || selectedEquipment !== 'All';

  return (
    <div className={mode === 'member' ? 'space-y-4 pb-24 sm:pb-6' : 'space-y-5'}>
      {/* Top Hero Header */}
      <div className={getTenantId().toLowerCase().includes('inzan') ? 'rounded-2xl border border-border/80 bg-card p-5 sm:p-6' : 'rounded-2xl border bg-gradient-to-br from-card via-card to-primary/5 p-4 sm:p-5 shadow-sm'}>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            {getTenantId().toLowerCase().includes('inzan') ? (
              <>
                <p className="inzan-eyebrow text-muted-foreground">[ INZAN ATHLETICS · WORKOUT LIBRARY ]</p>
                <h2 className="inzan-display text-xl sm:text-2xl text-foreground leading-tight">
                  Workout Library
                </h2>
                <p className="text-xs font-mono text-muted-foreground uppercase tracking-wider">
                  {catalogCountLabel} Animated GIF Exercises · {allTemplates.length} Programs
                </p>
              </>
            ) : (
              <div className="flex items-center gap-2.5 flex-wrap">
                <div className="h-9 w-9 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0">
                  <Dumbbell className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-lg sm:text-2xl font-black tracking-tight text-foreground leading-tight">
                    Exercise Library &amp; Workout Hub
                  </h2>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-primary mt-0.5">
                    {catalogCountLabel} Animated GIF Exercises • {allTemplates.length} Programs
                  </p>
                </div>
              </div>
            )}
            <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
              {mode === 'member'
                ? `View your coach-assigned workouts and browse ${catalogCountLabel} gym & calisthenics exercises with animated GIF demonstrations.`
                : 'Full ExerciseDB + Calisthenics & Gymnastics library with animated GIF demos, custom coach workout templates, and 1-click client workout assignment.'}
            </p>
          </div>

          {/* Sub-view Switcher + Actions */}
          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2">
            <div className="grid grid-cols-2 sm:inline-flex gap-1.5 sm:gap-1 p-1.5 rounded-2xl bg-muted/60 border border-border/60 w-full sm:w-auto">
              <button
                type="button"
                data-compact="true"
                onClick={() => setActiveSubView('library')}
                className={`h-10 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center sm:justify-start gap-1.5 whitespace-nowrap ${
                  activeSubView === 'library'
                    ? 'bg-background text-foreground shadow-xs border border-border/60'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5 shrink-0" />
                <span>GIF Library</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground font-semibold">
                  {FULL_EXERCISE_CATALOG.length}
                </span>
              </button>
              <button
                type="button"
                data-compact="true"
                onClick={() => setActiveSubView('templates')}
                className={`h-10 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center sm:justify-start gap-1.5 whitespace-nowrap ${
                  activeSubView === 'templates'
                    ? 'bg-background text-foreground shadow-xs border border-border/60'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Layers className="h-3.5 w-3.5 shrink-0" />
                <span>Templates</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground font-semibold">
                  {allTemplates.length}
                </span>
              </button>
              <button
                type="button"
                data-compact="true"
                onClick={() => setActiveSubView('assigned')}
                className={`h-10 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center sm:justify-start gap-1.5 whitespace-nowrap ${
                  activeSubView === 'assigned'
                    ? 'bg-background text-foreground shadow-xs border border-border/60'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Calendar className="h-3.5 w-3.5 shrink-0" />
                <span>{mode === 'member' ? 'My Workouts' : 'Assigned'}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground font-semibold">
                  {assignedWorkouts.length}
                </span>
              </button>
              {mode === 'member' && memberClient && (
                <button
                  type="button"
                  data-compact="true"
                  onClick={() => setActiveSubView('stats')}
                  className={`h-10 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center sm:justify-start gap-1.5 whitespace-nowrap ${
                    activeSubView === 'stats'
                      ? 'bg-background text-primary shadow-xs border border-border/60'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <TrendingUp className="h-3.5 w-3.5 shrink-0" />
                  <span>1RM & Stats</span>
                </button>
              )}
              {isInzan && (
                <button
                  type="button"
                  data-compact="true"
                  onClick={() => {
                    triggerHaptic('selection');
                    setActiveSubView('floorplan');
                  }}
                  className={`h-10 px-2.5 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold transition-colors flex items-center justify-center sm:justify-start gap-1.5 whitespace-nowrap ${
                    activeSubView === 'floorplan'
                      ? 'bg-background text-emerald-500 shadow-xs border border-border/60'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <MapPin className="h-3.5 w-3.5 shrink-0" />
                  <span>2D Gym Map</span>
                </button>
              )}
              <button
                type="button"
                data-compact="true"
                onClick={() => {
                  triggerHaptic('selection');
                  setActiveSubView('timers');
                }}
                className={`h-10 px-2.5 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold transition-colors flex items-center justify-center sm:justify-start gap-1.5 whitespace-nowrap ${
                  activeSubView === 'timers'
                    ? 'bg-background text-primary shadow-xs border border-border/60'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Timer className="h-3.5 w-3.5 shrink-0" />
                <span>EMOM / AMRAP</span>
              </button>
              <button
                type="button"
                data-compact="true"
                onClick={() => {
                  triggerHaptic('selection');
                  setActiveSubView('freestyle');
                }}
                className={`h-10 px-2.5 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold transition-colors flex items-center justify-center sm:justify-start gap-1.5 whitespace-nowrap ${
                  activeSubView === 'freestyle'
                    ? 'bg-background text-emerald-500 shadow-xs border border-border/60'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <ClipboardList className="h-3.5 w-3.5 shrink-0" />
                <span>Custom Log</span>
              </button>
            </div>

            {mode === 'staff' && (
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={openNewTemplateModal}
                  className="h-9 rounded-xl font-bold text-xs gap-1.5"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>New Template</span>
                </Button>
                {mode === 'staff' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setAddCustomExOpen(true)}
                    className="h-9 rounded-xl border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/10 text-xs font-bold gap-1.5"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Exercise</span>
                  </Button>
                )}
                <Button
                  size="sm"
                  onClick={() => {
                    setBuilderMode('assign');
                    setBuilderTitle('');
                    setBuilderDescription('');
                    setBuilderExercises(stagedItems.length > 0 ? [...stagedItems] : []);
                    setBuilderOpen(true);
                  }}
                  className="h-9 rounded-xl font-bold text-xs gap-1.5"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Assign Workout</span>
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* Staged exercises floating bar for quick template/assignment building */}
        {mode === 'staff' && stagedItems.length > 0 && (
          <div className="mt-4 pt-3 border-t flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <Badge className="bg-primary text-primary-foreground font-extrabold text-xs">
                {stagedItems.length} Exercise{stagedItems.length > 1 ? 's' : ''} Selected
              </Badge>
              <span className="text-xs text-muted-foreground truncate max-w-md">
                {stagedItems.map((i) => i.name).join(', ')}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setStagedItems([])}
                className="h-8 text-xs text-muted-foreground"
              >
                Clear
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => openBuilderFromStaged('template')}
                className="h-8 text-xs font-bold rounded-lg gap-1"
              >
                <Layers className="h-3.5 w-3.5" /> Save as Template
              </Button>
              <Button
                size="sm"
                onClick={() => openBuilderFromStaged('assign')}
                className="h-8 text-xs font-bold rounded-lg gap-1"
              >
                <Send className="h-3.5 w-3.5" /> Assign to Client
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* SUBVIEW 1: EXERCISE GIF LIBRARY */}
      {activeSubView === 'library' && (
        <div className="space-y-4">
          {/* Search + Category + Equipment Filters */}
          <div className="rounded-2xl border bg-card p-3.5 sm:p-4 space-y-3 shadow-xs">
            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search ${catalogCountLabel} exercises, muscles, or skills...`}
                className="pl-10 pr-10 h-11 rounded-xl bg-background"
              />
              {searchQuery && (
                <button
                  type="button"
                  data-compact="true"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-full text-muted-foreground hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                  <Filter className="h-3 w-3" /> Equipment
                </span>
                {selectedEquipment !== 'All' && (
                  <button
                    type="button"
                    data-compact="true"
                    onClick={() => setSelectedEquipment('All')}
                    className="text-[11px] font-semibold text-primary hover:underline"
                  >
                    Reset
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar scroll-touch py-0.5">
                {EQUIPMENTS.map((eq) => (
                  <button
                    key={eq}
                    type="button"
                    data-compact="true"
                    onClick={() => setSelectedEquipment(eq)}
                    className={`shrink-0 h-9 px-3.5 rounded-full text-xs font-bold whitespace-nowrap border transition-all ${
                      selectedEquipment === eq
                        ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                        : 'bg-muted/40 text-muted-foreground border-border/60 hover:text-foreground'
                    }`}
                  >
                    {eq}
                  </button>
                ))}
              </div>
            </div>

            {/* Category Pills */}
            <div className="space-y-2">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Muscle & Skill
                </span>
                {selectedCategory !== 'All' && (
                  <button
                    type="button"
                    data-compact="true"
                    onClick={() => setSelectedCategory('All')}
                    className="text-[11px] font-semibold text-primary hover:underline"
                  >
                    Reset
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar scroll-touch py-0.5">
                {CATEGORIES.map((cat) => {
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      data-compact="true"
                      onClick={() => setSelectedCategory(cat)}
                      className={`shrink-0 h-9 px-3.5 rounded-full text-xs font-extrabold whitespace-nowrap transition-all flex items-center gap-1.5 border ${
                        active
                          ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                          : 'bg-background hover:bg-muted text-muted-foreground hover:text-foreground border-border/70'
                      }`}
                    >
                      {cat === 'Calisthenics' && <Flame className="h-3.5 w-3.5 text-amber-500 shrink-0" />}
                      <span>{cat}</span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                          active ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {categoryCounts[cat] || 0}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Results Count */}
          <div className="flex items-center justify-between gap-2 px-1">
            <p className="text-xs font-semibold text-muted-foreground">
              Showing <span className="text-foreground font-bold">{visibleExercises.length}</span> of{' '}
              <span className="text-foreground font-bold">{filteredExercises.length.toLocaleString()}</span> matching exercises
            </p>
            {hasActiveLibraryFilters && (
              <button
                type="button"
                data-compact="true"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedCategory('All');
                  setSelectedEquipment('All');
                }}
                className="text-xs font-bold text-primary hover:underline shrink-0"
              >
                Clear filters
              </button>
            )}
          </div>

          {/* Responsive Visual GIF Grid (1 col mobile -> 2 col sm -> 3 col lg -> 4 col xl) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {visibleExercises.map((ex) => {
              const isStaged = stagedItems.some((i) => i.name === ex.name);
              return (
                <div
                  key={ex.id}
                  className={`group rounded-2xl border bg-card overflow-hidden flex flex-col justify-between transition-all hover:shadow-md ${
                    isStaged ? 'ring-2 ring-primary border-primary' : 'border-border/80'
                  }`}
                >
                  <div>
                    {/* Studio Animated GIF Preview Stage */}
                    <div
                      data-gif-stage="true"
                      onClick={() => setDetailExercise(ex)}
                      className="relative h-48 sm:h-44 mx-3 mt-3 rounded-xl bg-white flex items-center justify-center overflow-hidden cursor-pointer ring-1 ring-border/40"
                    >
                      {ex.gifUrl ? (
                        <img
                          src={ex.gifUrl}
                          alt={ex.name}
                          loading="lazy"
                          className="h-full w-full object-contain p-2 transition-transform duration-300 group-hover:scale-105"
                        />
                      ) : (
                        <Dumbbell className="h-10 w-10 text-zinc-300" />
                      )}
                      <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                        <span
                          className="px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide backdrop-blur-xs shadow-xs"
                          style={{ backgroundColor: 'rgba(19, 19, 21, 0.86)', color: '#f4f4f5' }}
                        >
                          {ex.category}
                        </span>
                      </div>
                      <div className="absolute top-2.5 right-2.5">
                        <span
                          className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold border shadow-xs"
                          style={{ backgroundColor: 'rgba(244, 244, 245, 0.92)', color: '#18181b', borderColor: 'rgba(24, 24, 27, 0.14)' }}
                        >
                          {ex.equipment}
                        </span>
                      </div>
                      <div
                        className="absolute bottom-2.5 right-2.5 rounded-full px-2.5 py-1 text-[10px] font-bold flex items-center gap-1 shadow-xs"
                        style={{ backgroundColor: 'rgba(19, 19, 21, 0.84)', color: '#f4f4f5' }}
                      >
                        <Info className="h-3 w-3" /> Steps & Form
                      </div>
                    </div>

                    {/* Exercise Info */}
                    <div className="px-3.5 pt-3 pb-2 space-y-2">
                      <h3
                        onClick={() => setDetailExercise(ex)}
                        className="font-bold text-[15px] text-foreground leading-snug cursor-pointer hover:text-primary line-clamp-2"
                      >
                        {ex.name}
                      </h3>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {ex.target && (
                          <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-md bg-primary/10 text-primary">
                            Target: {ex.target}
                          </span>
                        )}
                        {ex.secondary?.slice(0, 2).map((sec) => (
                          <span
                            key={sec}
                            className="text-[10px] font-medium capitalize px-2 py-0.5 rounded-md bg-muted text-muted-foreground"
                          >
                            {sec}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Card Footer Actions */}
                  <div className="px-3.5 pb-3.5 pt-1.5 flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setDetailExercise(ex)}
                      className="flex-1 h-10 text-xs font-bold rounded-xl"
                    >
                      View Demo & Steps
                    </Button>
                    {isInzan && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => locateExerciseOnMap(ex)}
                        title="Locate machine on 2D Gym Floor Map"
                        className="h-10 px-2.5 text-xs font-bold rounded-xl gap-1 shrink-0 border-emerald-500/35 text-emerald-600 dark:text-emerald-300 hover:bg-emerald-500/10"
                      >
                        <MapPin className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Map</span>
                      </Button>
                    )}
                    {mode === 'staff' && (
                      <Button
                        type="button"
                        variant={isStaged ? 'default' : 'secondary'}
                        size="sm"
                        onClick={() => handleToggleStageExercise(ex)}
                        className="flex-1 h-10 text-xs font-bold rounded-xl gap-1"
                      >
                        {isStaged ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5" /> Selected
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" /> Select
                          </>
                        )}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Load More Pagination */}
          {visibleCount < filteredExercises.length && (
            <div className="flex justify-center pt-4">
              <Button
                variant="outline"
                onClick={() => setVisibleCount((prev) => prev + 48)}
                className="rounded-xl font-bold px-8 h-11"
              >
                Load More Exercises ({filteredExercises.length - visibleCount} remaining)
              </Button>
            </div>
          )}
        </div>
      )}

      {/* SUBVIEW 2: WORKOUT TEMPLATES */}
      {activeSubView === 'templates' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-foreground">
                Popular & Trending Open-Source Workout Templates ({allTemplates.length})
              </h3>
              <p className="text-xs text-muted-foreground">
                Curated from r/Fitness (Reddit PPL, GZCLP, nSuns, 5/3/1), r/bodyweightfitness (RR, Planche, Front Lever, Rings), PHUL, PHAT, Arnold Split, HYROX, CrossFit WODs & Strong Curves.
              </p>
            </div>
            {mode === 'staff' && (
              <Button onClick={openNewTemplateModal} size="sm" className="rounded-xl font-bold gap-1.5 shrink-0">
                <Plus className="h-4 w-4" /> Create Custom Template
              </Button>
            )}
          </div>

          {/* Template Search + Program Category Filter Pills */}
          <div className="rounded-2xl border bg-card p-3.5 sm:p-4 space-y-3 shadow-xs">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                value={templateSearch}
                onChange={(e) => setTemplateSearch(e.target.value)}
                placeholder="Search 78+ templates: Reddit PPL, GZCLP, nSuns, Arnold, PHUL, PHAT, Calisthenics RR, Planche, HYROX, Murph, Strong Curves..."
                className="pl-9 pr-9 h-10 rounded-xl text-sm"
              />
              {templateSearch && (
                <button
                  type="button"
                  onClick={() => setTemplateSearch('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar scroll-touch py-0.5">
              {mode === 'staff' && (
                <button
                  type="button"
                  data-compact="true"
                  onClick={() => setShowPeerReviewsOnly((v) => !v)}
                  className={`shrink-0 h-9 px-3.5 rounded-full text-xs font-extrabold whitespace-nowrap transition-all flex items-center gap-1.5 border ${
                    showPeerReviewsOnly
                      ? 'bg-amber-500 text-zinc-950 border-amber-500 shadow-sm'
                      : 'bg-background hover:bg-muted text-amber-600 dark:text-amber-400 border-amber-500/40'
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>Peer Reviews</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-black/15">
                    {activePeerReviewsCount}
                  </span>
                </button>
              )}
              {PROGRAM_CATEGORIES.map((cat) => {
                const active = selectedProgramCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    data-compact="true"
                    onClick={() => setSelectedProgramCategory(cat)}
                    className={`shrink-0 h-9 px-3.5 rounded-full text-xs font-extrabold whitespace-nowrap transition-all flex items-center gap-1.5 border ${
                      active
                        ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                        : 'bg-background hover:bg-muted text-muted-foreground hover:text-foreground border-border/70'
                    }`}
                  >
                    <span>{cat}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                        active ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-muted text-muted-foreground'
                      }`}
                    >
                      {programCategoryCounts[cat] || 0}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between px-1">
            <p className="text-xs font-semibold text-muted-foreground">
              Showing <span className="text-foreground font-bold">{filteredTemplates.length}</span> of{' '}
              <span className="text-foreground font-bold">{allTemplates.length}</span> workout templates
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredTemplates.map((tpl) => {
              const catLabel = tpl.programCategory || tpl.category || 'Trending Splits';
              return (
                <Card key={tpl.id} className="rounded-2xl flex flex-col justify-between border-border/80 hover:shadow-md transition-all">
                  <CardHeader className="pb-2">
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                      <Badge className="bg-primary/10 text-primary hover:bg-primary/15 border-0 text-[10px] font-extrabold">
                        {catLabel}
                      </Badge>
                      {tpl.difficulty && (
                        <Badge variant="outline" className="text-[10px] font-semibold">
                          {tpl.difficulty}
                        </Badge>
                      )}
                      {tpl.peerReview && (
                        <Badge
                          className={`text-[10px] font-bold ${
                            tpl.peerReview.status === 'resolved'
                              ? 'bg-emerald-500/15 text-emerald-600 border-emerald-500/30'
                              : 'bg-amber-500/15 text-amber-600 border-amber-500/30'
                          }`}
                        >
                          {tpl.peerReview.status === 'resolved'
                            ? 'Review Resolved'
                            : tpl.peerReview.status === 'sent_back'
                            ? `Sent Back (${tpl.peerReview.reviewerName})`
                            : `In Review (${tpl.peerReview.reviewerName})`}
                        </Badge>
                      )}
                      {tpl.programSource && (
                        <span className="text-[10px] font-medium text-muted-foreground truncate">
                          • {tpl.programSource}
                        </span>
                      )}
                    </div>
                    <CardTitle className="text-base font-bold leading-snug">{tpl.name}</CardTitle>
                    <CardDescription className="text-xs mt-1 line-clamp-3">{tpl.description}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                      {tpl.items.map((item, idx) => {
                        const meta = CATALOG_BY_NAME.get(item.name.toLowerCase());
                        const gif = item.gifUrl || meta?.gifUrl;
                        return (
                          <div
                            key={`${item.name}_${idx}`}
                            onClick={() => {
                              if (meta) setDetailExercise(meta);
                            }}
                            className="flex items-center justify-between gap-2 p-2 rounded-xl bg-muted/50 hover:bg-muted text-xs cursor-pointer transition-colors"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {gif && (
                                <img
                                  data-gif-stage="true"
                                  src={gif}
                                  alt={item.name}
                                  loading="lazy"
                                  className="h-9 w-9 rounded-lg object-contain bg-white border shrink-0"
                                />
                              )}
                              <div className="min-w-0">
                                <p className="font-semibold truncate text-foreground">{item.name}</p>
                                {item.notes && (
                                  <p className="text-[10px] text-muted-foreground truncate">{item.notes}</p>
                                )}
                              </div>
                            </div>
                            <span className="font-mono text-[11px] font-bold text-primary shrink-0">
                              {item.targetSets}×{(item as any).reps || item.targetReps}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex items-center gap-2 pt-2">
                      {mode === 'staff' ? (
                        <>
                          <Button
                            size="sm"
                            onClick={() => openAssignFromTemplate(tpl)}
                            className="flex-1 h-9 rounded-xl text-xs font-bold gap-1.5"
                          >
                            <Send className="h-3.5 w-3.5" /> Assign
                          </Button>
                          {!tpl.isSystem && !(tpl.id || '').startsWith('builtin_') && (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleOpenPeerReview(tpl)}
                                className="h-9 px-2.5 rounded-xl text-xs font-bold gap-1 border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10"
                                title="Send to a colleague for peer review & feedback"
                              >
                                <MessageSquare className="h-3.5 w-3.5" />
                                <span>{tpl.peerReview ? 'Thread' : 'Review'}</span>
                              </Button>
                              <Button
                                size="icon"
                                variant="ghost"
                                onClick={() => openEditTemplateModal(tpl)}
                                className="h-9 w-9 rounded-xl"
                                title="Edit template exercises"
                              >
                                <Edit className="h-4 w-4" />
                              </Button>
                            </>
                          )}
                          {!tpl.isSystem && !(tpl.id || '').startsWith('builtin_') && (
                            <Button
                              size="icon"
                              variant="ghost"
                              onClick={async () => {
                                try {
                                  await deleteDoc(doc(db, 'workoutTemplates', tpl.id));
                                  toast.success('Template deleted');
                                } catch {
                                  toast.error('Failed to delete template');
                                }
                              }}
                              className="h-9 w-9 rounded-xl text-destructive hover:bg-destructive/10"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </>
                      ) : (
                        <Button
                          size="sm"
                          onClick={async () => {
                            const targetClientId =
                              memberClient?.id ||
                              currentUser?.clientDocId ||
                              currentUser?.clientRecordId ||
                              currentUser?.id ||
                              'guest';
                            const targetClientName =
                              memberClient?.name || currentUser?.name || 'Member';
                            const nowIso = new Date().toISOString();
                            const workoutPayload = {
                              title: String(tpl.name || 'Workout Plan'),
                              description: String(tpl.description || ''),
                              clientId: targetClientId,
                              clientName: targetClientName,
                              coachId: currentUser?.id || targetClientId,
                              coachName: String(tpl.programSource || 'Self-Selected Template'),
                              scheduledDate: nowIso.slice(0, 10),
                              status: 'Assigned',
                              assignedById: currentUser?.id || targetClientId,
                              assignedByName: String(tpl.programSource || 'Self-Selected Template'),
                              createdAt: nowIso,
                              exercises: (tpl.items || []).map((i) => ({
                                name: String(i.name || 'Exercise'),
                                category: String(i.category || 'Strength'),
                                equipment: String(i.equipment || 'Bodyweight'),
                                targetSets: Number(i.targetSets) || 3,
                                targetReps: Number(i.targetReps) || parseInt(String((i as any).reps || '10'), 10) || 10,
                                targetWeightKg: Number(i.targetWeightKg) || 0,
                                notes: String(i.notes || (i as any).scheme || ''),
                                gifUrl: String(i.gifUrl || ''),
                                completed: false,
                              })),
                            };

                            let savedId = `local_workout_${Date.now()}`;
                            try {
                              const docRef = await addDoc(collection(db, 'assignedWorkouts'), workoutPayload);
                              savedId = docRef.id;
                            } catch (err) {
                              console.warn('[ExerciseLibraryHub] Firestore write fallback to local storage:', err);
                            }

                            const fullRecord = { ...workoutPayload, id: savedId };
                            setAssignedWorkouts((prev) => {
                              const next = [fullRecord, ...prev.filter((w) => w.id !== savedId)];
                              writeLocalAssignedWorkouts(next);
                              return next;
                            });
                            toast.success(`Added "${tpl.name}" to My Workouts!`);
                            setActiveSubView('assigned');
                          }}
                          className="flex-1 h-9 rounded-xl text-xs font-bold gap-1.5"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add to My Workouts
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {/* SUBVIEW 3: ASSIGNED WORKOUTS */}
      {activeSubView === 'assigned' && (
        <div className="space-y-4">
          {assignedWorkouts.length === 0 ? (
            <Card className="rounded-2xl p-8 text-center">
              <Dumbbell className="h-10 w-10 text-muted-foreground/40 mx-auto mb-2" />
              <p className="text-sm font-bold text-foreground">No Assigned Workouts Yet</p>
              <p className="text-xs text-muted-foreground mt-1">
                {mode === 'member'
                  ? 'When your coach assigns you a workout plan, it will appear right here with animated GIF demos.'
                  : 'Use the "Assign Workout" button or select any template to assign a workout to a client.'}
              </p>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {assignedWorkouts.map((w) => {
                const guardActive =
                  mode === 'member' &&
                  (w.workoutGuardEnabled === true || (isInzan && w.workoutGuardEnabled !== false));
                const guardedView = getGuardedWorkoutSections(
                  w.exercises || [],
                  unlockedSectionsByWorkout[w.id] || 1,
                  guardActive
                );
                const nextLockedSection = guardedView.lockedSections[0] || null;
                const staffGuardOn =
                  w.workoutGuardEnabled === true || (isInzan && w.workoutGuardEnabled !== false);

                return (
                  <Card
                    key={w.id}
                    className={`rounded-2xl relative overflow-hidden ${
                      guardActive ? 'select-none print:hidden' : ''
                    }`}
                  >
                    {guardActive && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center opacity-[0.045] -rotate-12 select-none"
                      >
                        <span className="text-lg sm:text-xl font-black tracking-widest uppercase text-foreground whitespace-nowrap">
                          {memberClient?.name || currentUser?.name || 'INZAN MEMBER'} • ID{' '}
                          {memberClient?.memberId || memberClient?.id || 'PROTECTED'} • PROTECTED
                        </span>
                      </div>
                    )}

                    {guardActive && privacyShieldActive && (
                      <div className="absolute inset-0 z-20 backdrop-blur-md bg-background/95 flex flex-col items-center justify-center p-6 text-center space-y-3">
                        <div className="h-12 w-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500">
                          <EyeOff className="h-6 w-6" />
                        </div>
                        <p className="text-sm font-black text-foreground">
                          Workout Guard Active — Screen capture &amp; background preview hidden
                        </p>
                        <p className="text-xs text-muted-foreground max-w-xs">
                          Tap below when you are back in the app to resume your section-by-section workout plan.
                        </p>
                        <Button
                          size="sm"
                          onClick={() => setPrivacyShieldActive(false)}
                          className="h-9 rounded-xl text-xs font-bold gap-1.5"
                        >
                          <Unlock className="h-3.5 w-3.5" /> Resume Workout
                        </Button>
                      </div>
                    )}

                    <CardHeader className="pb-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <CardTitle className="text-base font-bold">{w.title}</CardTitle>
                            {(guardActive || (mode === 'staff' && staffGuardOn)) && (
                              <Badge
                                variant="outline"
                                className="text-[10px] border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 gap-1"
                              >
                                <Shield className="h-3 w-3" /> Workout Guard
                              </Badge>
                            )}
                          </div>
                          <CardDescription className="text-xs">
                            {mode === 'member'
                              ? `Assigned by Coach ${w.coachName || 'Trainer'} • ${w.scheduledDate || ''}`
                              : `Client: ${w.clientName} • Coach: ${w.coachName || 'Trainer'} • ${w.scheduledDate || ''}`}
                          </CardDescription>
                        </div>
                        <Badge
                          variant={w.status === 'Completed' ? 'default' : 'outline'}
                          className={w.status === 'Completed' ? 'bg-emerald-600 text-white' : ''}
                        >
                          {w.status || 'Assigned'}
                        </Badge>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {w.coachNotes && (
                        <p className="text-xs text-muted-foreground bg-muted/40 p-2.5 rounded-xl italic">
                          "{w.coachNotes}"
                        </p>
                      )}

                      {guardActive && guardedView.totalSections > 1 && (
                        <div className="flex items-center justify-between text-[11px] px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-semibold">
                          <span className="flex items-center gap-1.5">
                            <Shield className="h-3.5 w-3.5" />
                            Progressive Section Lock ({guardedView.unlockedCount}/{guardedView.totalSections} unlocked)
                          </span>
                          <span>Finish section to unlock next</span>
                        </div>
                      )}

                      <div className="space-y-3">
                        {guardedView.visibleSections.map((sec) => (
                          <div key={`sec_open_${sec.index}`} className="space-y-2">
                            {guardedView.totalSections > 1 && (
                              <div className="flex items-center justify-between">
                                <span className="text-[11px] font-extrabold uppercase tracking-wider text-primary">
                                  {sec.title}
                                </span>
                                <span className="text-[10px] text-muted-foreground">
                                  {sec.exercises.length} exercise{sec.exercises.length === 1 ? '' : 's'}
                                </span>
                              </div>
                            )}
                            {sec.exercises.map((ex: any, i: number) => {
                              const meta = CATALOG_BY_NAME.get(String(ex.name || '').toLowerCase());
                              const gif = ex.gifUrl || meta?.gifUrl;
                              return (
                                <div
                                  key={`${ex.name}_${sec.index}_${i}`}
                                  onClick={() => meta && setDetailExercise(meta)}
                                  className="flex items-center justify-between gap-3 p-2.5 rounded-xl border bg-background/60 hover:bg-muted/40 cursor-pointer transition-colors"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    {gif && (
                                      <img
                                        data-gif-stage="true"
                                        src={gif}
                                        alt={ex.name}
                                        draggable={false}
                                        className="h-11 w-11 rounded-lg object-contain bg-white border p-0.5 shrink-0"
                                      />
                                    )}
                                    <div className="min-w-0">
                                      <p className="text-xs font-bold text-foreground truncate">{ex.name}</p>
                                      <p className="text-[11px] text-muted-foreground">
                                        {ex.targetSets} sets × {ex.targetReps} reps
                                        {ex.targetWeightKg ? ` @ ${ex.targetWeightKg}kg` : ''}
                                      </p>
                                    </div>
                                  </div>
                                  <Badge variant="outline" className="text-[10px] shrink-0">
                                    Demo GIF
                                  </Badge>
                                </div>
                              );
                            })}
                          </div>
                        ))}

                        {guardActive && nextLockedSection && (
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() =>
                              unlockNextWorkoutSection(w.id, guardedView.unlockedCount + 1)
                            }
                            className="w-full h-9 rounded-xl text-xs font-bold gap-1.5 border border-primary/30"
                          >
                            <Unlock className="h-3.5 w-3.5 text-primary" />
                            Complete Current Section &amp; Unlock {nextLockedSection.title}
                          </Button>
                        )}

                        {guardActive &&
                          guardedView.lockedSections.map((sec) => (
                            <div
                              key={`sec_locked_${sec.index}`}
                              className="p-3 rounded-xl border border-dashed border-muted-foreground/30 bg-muted/30 flex items-center justify-between gap-3 opacity-80"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="h-8 w-8 rounded-lg bg-muted flex items-center justify-center shrink-0">
                                  <Lock className="h-4 w-4 text-muted-foreground" />
                                </div>
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-foreground truncate">
                                    {sec.title} Hidden ({sec.exercises.length} exercise
                                    {sec.exercises.length === 1 ? '' : 's'})
                                  </p>
                                  <p className="text-[11px] text-muted-foreground truncate">
                                    Finish current section to unlock
                                  </p>
                                </div>
                              </div>
                              <Badge variant="outline" className="text-[10px] shrink-0">
                                Locked
                              </Badge>
                            </div>
                          ))}
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-2 flex-wrap">
                        {mode === 'member' && memberClient && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setWorkoutToLog(w);
                              setActiveSubView('stats');
                            }}
                            className="h-9 rounded-xl text-xs font-bold gap-1.5 border-primary/40 text-primary hover:bg-primary/10"
                          >
                            <Plus className="h-3.5 w-3.5" /> Log Weights & Reps
                          </Button>
                        )}
                        {w.status !== 'Completed' && (
                          <Button
                            size="sm"
                            onClick={() => handleMarkAssignedDone(w)}
                            className="h-9 rounded-xl text-xs font-bold gap-1.5"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Mark Completed
                          </Button>
                        )}
                        {mode === 'staff' && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={async () => {
                                const nextGuard = !staffGuardOn;
                                await updateDoc(doc(db, 'assignedWorkouts', w.id), {
                                  workoutGuardEnabled: nextGuard,
                                });
                                toast.success(
                                  `Workout Guard turned ${nextGuard ? 'ON' : 'OFF'} for ${w.title}`
                                );
                              }}
                              className="h-9 rounded-xl text-xs font-bold gap-1.5"
                            >
                              <Shield className="h-3.5 w-3.5" />
                              {staffGuardOn ? 'Guard: ON' : 'Guard: OFF'}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={async () => {
                                await deleteDoc(doc(db, 'assignedWorkouts', w.id));
                                toast.success('Removed assigned workout');
                              }}
                              className="h-9 rounded-xl text-xs text-destructive hover:bg-destructive/10"
                            >
                              <Trash2 className="h-3.5 w-3.5 mr-1" /> Remove
                            </Button>
                          </>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUBVIEW 4: ATHLETE PERFORMANCE & STRENGTH STATS (MEMBER PORTAL) */}
      {activeSubView === 'stats' && mode === 'member' && memberClient && (
        <AthletePerformanceDashboard
          client={memberClient}
          assignedWorkouts={assignedWorkouts}
          initialLogWorkout={workoutToLog}
          onCloseInitialLog={() => setWorkoutToLog(null)}
        />
      )}

      {/* SUBVIEW 5: 2D BIDIRECTIONAL INTERACTIVE GYM FLOOR PLAN (INZAN ONLY) */}
      {isInzan && activeSubView === 'floorplan' && (
        <GymFloorPlan2D
          mode={mode}
          highlightedExercise={mapFocusExercise}
          onClearHighlight={() => setMapFocusExercise(null)}
          onSelectExercise={(ex) => setDetailExercise(ex)}
          onAddExerciseToStage={mode === 'staff' ? handleToggleStageExercise : undefined}
        />
      )}

      {/* SUBVIEW 6: EMOM / AMRAP / TABATA / FOR TIME WORKOUT TIMERS */}
      {activeSubView === 'timers' && (
        <WorkoutTimerSuite
          onLogWorkout={(draft) => {
            setPendingTimerDraft(draft);
            setActiveSubView('freestyle');
          }}
        />
      )}

      {/* SUBVIEW 7: FREE-FOR-ALL CUSTOM WORKOUT BUILDER & PROGRESS LOGGER */}
      {activeSubView === 'freestyle' && (
        <FreeForAllWorkoutLogger
          client={memberClient}
          initialDraft={pendingTimerDraft}
          onConsumeDraft={() => setPendingTimerDraft(null)}
        />
      )}

      {/* EXERCISE GIF & FORM DETAIL MODAL */}
      <Dialog open={!!detailExercise} onOpenChange={(open) => !open && setDetailExercise(null)}>
        <DialogContent className="!w-[95vw] !max-w-[1100px] max-h-[92dvh] overflow-y-auto">
          {detailExercise && (
            <>
              <DialogHeader>
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge>{detailExercise.category}</Badge>
                  <Badge variant="outline">{detailExercise.equipment}</Badge>
                  {detailExercise.target && (
                    <Badge variant="secondary" className="uppercase text-[10px]">
                      Target: {detailExercise.target}
                    </Badge>
                  )}
                </div>
                <DialogTitle className="text-xl font-black pt-1">{detailExercise.name}</DialogTitle>
              </DialogHeader>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
                {detailExercise.gifUrl && (
                  <div
                    data-gif-stage="true"
                    className="md:col-span-5 rounded-2xl border bg-white p-4 flex items-center justify-center h-72 sm:h-80 overflow-hidden"
                  >
                    <img
                      src={detailExercise.gifUrl}
                      alt={detailExercise.name}
                      className="h-full w-auto object-contain"
                    />
                  </div>
                )}

                <div className={`${detailExercise.gifUrl ? 'md:col-span-7' : 'md:col-span-12'} space-y-4`}>
                  {detailExercise.secondary && detailExercise.secondary.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold text-muted-foreground">Secondary Muscles:</span>
                      {detailExercise.secondary.map((s) => (
                        <Badge key={s} variant="outline" className="text-xs capitalize">
                          {s}
                        </Badge>
                      ))}
                    </div>
                  )}

                  {detailExercise.instructions && detailExercise.instructions.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                        Step-by-Step Coaching Instructions
                      </h4>
                      <ol className="space-y-2 text-xs sm:text-sm text-foreground list-decimal list-inside bg-muted/40 p-4 rounded-xl">
                        {detailExercise.instructions.map((step, idx) => (
                          <li key={idx} className="leading-relaxed">
                            {step}
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </div>
              </div>

              <DialogFooter className="gap-2">
                {isInzan && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => locateExerciseOnMap(detailExercise)}
                    className="rounded-xl font-bold gap-1.5 border-emerald-500/40 text-emerald-600 dark:text-emerald-300"
                  >
                    <MapPin className="h-4 w-4" /> Find on 2D Map
                  </Button>
                )}
                {mode === 'staff' && (
                  <Button
                    type="button"
                    onClick={() => {
                      handleToggleStageExercise(detailExercise);
                      setDetailExercise(null);
                    }}
                    className="rounded-xl font-bold gap-1.5"
                  >
                    <Plus className="h-4 w-4" />
                    {stagedItems.some((i) => i.name === detailExercise.name)
                      ? 'Remove from Selection'
                      : 'Select for Template / Client'}
                  </Button>
                )}
                <Button type="button" variant="outline" onClick={() => setDetailExercise(null)} className="rounded-xl">
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* TEMPLATE / ASSIGN WORKOUT BUILDER MODAL — FULL SCREEN WORKBENCH */}
      <Dialog open={builderOpen} onOpenChange={setBuilderOpen}>
        <DialogContent className="!w-[96vw] !max-w-[1440px] max-h-[92dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-xl font-black">
              {builderMode === 'template' ? 'Create Coach Workout Template' : 'Assign Workout to Client'}
            </DialogTitle>
            <DialogDescription className="text-xs sm:text-sm">
              {builderMode === 'template'
                ? 'Build a reusable workout template from the 1,492-exercise animated GIF library.'
                : 'Select a client, customize sets/reps/weights, and send this workout directly to their Member Portal.'}
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: Client Picker, Metadata & Exercise Catalog Picker */}
            <div className="lg:col-span-6 space-y-4">
              {builderMode === 'assign' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-2xl bg-muted/40 border">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold flex items-center gap-1">
                      <User className="h-3.5 w-3.5 text-primary" /> Select Client
                    </label>
                    <Input
                      value={builderClientSearch}
                      onChange={(e) => setBuilderClientSearch(e.target.value)}
                      placeholder="Filter client by name or ID..."
                      className="h-9 text-xs mb-1.5"
                    />
                    <select
                      value={builderClientId}
                      onChange={(e) => setBuilderClientId(e.target.value)}
                      className="w-full h-10 rounded-xl border bg-background px-3 text-xs font-semibold"
                    >
                      <option value="">-- Choose Member --</option>
                      {filteredClients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.memberId ? `(#${c.memberId})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold flex items-center gap-1">
                      <Calendar className="h-3.5 w-3.5 text-primary" /> Scheduled Date
                    </label>
                    <Input
                      type="date"
                      value={builderDate}
                      onChange={(e) => setBuilderDate(e.target.value)}
                      className="h-10 text-xs"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold">Workout / Template Title</label>
                  <Input
                    value={builderTitle}
                    onChange={(e) => setBuilderTitle(e.target.value)}
                    placeholder="e.g. Calisthenics Upper Skill Day"
                    className="h-10"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold">Coach Notes / Description</label>
                  <Input
                    value={builderDescription}
                    onChange={(e) => setBuilderDescription(e.target.value)}
                    placeholder="Optional focus cues or rest times..."
                    className="h-10"
                  />
                </div>
              </div>

              {builderMode === 'assign' && (
                <label className="flex items-center gap-2.5 p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={builderWorkoutGuard}
                    onChange={(e) => setBuilderWorkoutGuard(e.target.checked)}
                    className="h-4 w-4 rounded"
                  />
                  <Shield className="h-4 w-4 text-emerald-500 shrink-0" />
                  <span>
                    Workout Guard (Block screenshots &amp; reveal section-by-section)
                  </span>
                </label>
              )}

              {/* Exercise Picker */}
              <div className="rounded-2xl border p-4 space-y-3 bg-muted/20">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                    Add Exercises from GIF Catalog
                  </label>
                  <span className="text-[11px] text-muted-foreground">{FULL_EXERCISE_CATALOG.length} exercises</span>
                </div>
                <Input
                  value={builderPickerSearch}
                  onChange={(e) => setBuilderPickerSearch(e.target.value)}
                  placeholder="Search 1,492 exercises to add..."
                  className="h-9 text-xs"
                />
                <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setBuilderPickerCategory(cat)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap border ${
                        builderPickerCategory === cat
                          ? 'bg-primary text-primary-foreground border-primary'
                          : 'bg-background text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
                <div className="max-h-72 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2 pr-1">
                  {builderCatalogMatches.map((ex) => (
                    <button
                      key={ex.id}
                      type="button"
                      onClick={() =>
                        setBuilderExercises((prev) => [
                          ...prev,
                          {
                            name: ex.name,
                            category: ex.category,
                            equipment: ex.equipment,
                            targetSets: 3,
                            targetReps: 10,
                            targetWeightKg: 0,
                            gifUrl: ex.gifUrl,
                            instructions: ex.instructions,
                          },
                        ])
                      }
                      className="flex items-center justify-between gap-2 p-2 rounded-xl border bg-background hover:bg-muted text-left text-xs transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {ex.gifUrl && (
                          <img src={ex.gifUrl} alt={ex.name} className="h-9 w-9 rounded-lg object-contain bg-white border shrink-0" />
                        )}
                        <div className="min-w-0">
                          <p className="font-semibold truncate">{ex.name}</p>
                          <p className="text-[10px] text-muted-foreground">{ex.category} • {ex.equipment}</p>
                        </div>
                      </div>
                      <Plus className="h-4 w-4 text-primary shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Right Column: Selected Exercises List */}
            <div className="lg:col-span-6 space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-sm font-black">
                  Workout Exercises ({builderExercises.length})
                </label>
                {builderExercises.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setBuilderExercises([])}
                    className="h-7 text-xs text-muted-foreground"
                  >
                    Clear All
                  </Button>
                )}
              </div>
              {builderExercises.length === 0 ? (
                <div className="text-xs text-muted-foreground py-16 text-center border rounded-2xl bg-muted/10">
                  Click any exercise on the left to add it to this workout.
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[58dvh] overflow-y-auto pr-1">
                  {builderExercises.map((item, idx) => (
                    <div
                      key={`${item.name}_${idx}`}
                      className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 p-3 rounded-2xl border bg-card text-xs shadow-2xs"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        {item.gifUrl && (
                          <img src={item.gifUrl} alt={item.name} className="h-11 w-11 rounded-xl object-contain bg-white border shrink-0" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-sm truncate">{item.name}</p>
                          {item.notes && (
                            <p className="text-[11px] text-muted-foreground truncate">{item.notes}</p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="flex items-center gap-1">
                          <Input
                            type="number"
                            value={item.targetSets}
                            onChange={(e) =>
                              setBuilderExercises((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, targetSets: Number(e.target.value) } : it))
                              )
                            }
                            className="w-16 h-9 text-xs font-bold text-center"
                            title="Sets"
                          />
                          <span className="text-[11px] text-muted-foreground font-medium">sets</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <Input
                            type="number"
                            value={item.targetReps}
                            onChange={(e) =>
                              setBuilderExercises((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, targetReps: Number(e.target.value) } : it))
                              )
                            }
                            className="w-16 h-9 text-xs font-bold text-center"
                            title="Reps"
                          />
                          <span className="text-[11px] text-muted-foreground font-medium">reps</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <Input
                            type="number"
                            value={item.targetWeightKg}
                            onChange={(e) =>
                              setBuilderExercises((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, targetWeightKg: Number(e.target.value) } : it))
                              )
                            }
                            className="w-18 h-9 text-xs font-bold text-center"
                            title="Weight (kg)"
                          />
                          <span className="text-[11px] text-muted-foreground font-medium">kg</span>
                        </div>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          onClick={() => setBuilderExercises((prev) => prev.filter((_, i) => i !== idx))}
                          className="h-9 w-9 text-destructive hover:bg-destructive/10 rounded-xl"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setBuilderOpen(false)} className="rounded-xl">
              Cancel
            </Button>
            <Button type="button" onClick={handleSaveBuilder} disabled={isSavingBuilder} className="rounded-xl font-bold gap-1.5">
              {builderMode === 'template' ? (
                <>
                  <Sparkles className="h-4 w-4" />
                  {isSavingBuilder ? 'Saving...' : 'Save Workout Template'}
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" />
                  {isSavingBuilder ? 'Assigning...' : 'Assign Workout to Client'}
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Open Peer-to-Peer Workout Review Dialog */}
      <Dialog open={!!reviewModalTemplate} onOpenChange={(open) => { if (!open) setReviewModalTemplate(null); }}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MessageSquare className="h-5 w-5 text-amber-500" />
              Peer Workout Review: {reviewModalTemplate?.name}
            </DialogTitle>
            <DialogDescription>
              Collaborate freely with any colleague. Templates stay usable without blocking gates.
            </DialogDescription>
          </DialogHeader>

          {reviewModalTemplate && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/40 p-3">
                <div className="text-xs">
                  <span className="text-muted-foreground">Author: </span>
                  <span className="font-bold">{reviewModalTemplate.createdByName || 'Coach'}</span>
                  {reviewModalTemplate.peerReview && (
                    <>
                      <span className="text-muted-foreground"> &rarr; Reviewer: </span>
                      <span className="font-bold">{reviewModalTemplate.peerReview.reviewerName}</span>
                    </>
                  )}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const tpl = reviewModalTemplate;
                    setReviewModalTemplate(null);
                    openEditTemplateModal(tpl);
                  }}
                  className="h-7 text-xs font-bold gap-1"
                >
                  <Edit className="h-3 w-3" /> Edit Exercises ({reviewModalTemplate.items.length})
                </Button>
              </div>

              {!reviewModalTemplate.peerReview && (
                <div className="space-y-1.5">
                  <label className="text-xs font-bold">Choose Colleague Reviewer</label>
                  <select
                    value={selectedReviewerId}
                    onChange={(e) => setSelectedReviewerId(e.target.value)}
                    className="w-full h-9 rounded-lg border bg-background px-3 text-xs font-medium"
                  >
                    <option value="">Select coach or manager...</option>
                    {staffColleagues.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}{c.roleLabel ? ` (${c.roleLabel})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="max-h-56 overflow-y-auto space-y-2 rounded-xl border p-3 bg-muted/20">
                {(!reviewModalTemplate.peerReview || reviewModalTemplate.peerReview.messages.length === 0) ? (
                  <p className="text-xs text-muted-foreground text-center py-4">
                    No review messages yet. Write a quick note below to send to your colleague.
                  </p>
                ) : (
                  reviewModalTemplate.peerReview.messages.map((m, idx) => (
                    <div
                      key={idx}
                      className={`p-2.5 rounded-xl text-xs ${
                        m.senderId === currentUser?.id
                          ? 'bg-primary text-primary-foreground ml-6'
                          : 'bg-card border mr-6'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] opacity-80 mb-0.5">
                        <span className="font-bold">{m.senderName}</span>
                        <span>{new Date(m.createdAt).toLocaleString()}</span>
                      </div>
                      <p className="leading-relaxed">{m.text}</p>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-2">
                <Input
                  value={reviewMessageInput}
                  onChange={(e) => setReviewMessageInput(e.target.value)}
                  placeholder="Write feedback, suggested tweaks, or confirmation..."
                  className="text-xs h-10"
                />
              </div>
            </div>
          )}

          <DialogFooter className="flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setReviewModalTemplate(null)}>
              Close
            </Button>
            {reviewModalTemplate?.peerReview ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={isSendingReview}
                  onClick={() => handleSubmitPeerReview('sent_back')}
                  className="text-xs font-bold"
                >
                  Send Back with Note
                </Button>
                <Button
                  type="button"
                  disabled={isSendingReview}
                  onClick={() => handleSubmitPeerReview('resolved')}
                  className="text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  Mark Resolved
                </Button>
              </>
            ) : (
              <Button
                type="button"
                disabled={isSendingReview}
                onClick={() => handleSubmitPeerReview('open')}
                className="text-xs font-bold gap-1.5"
              >
                <Send className="h-3.5 w-3.5" />
                {isSendingReview ? 'Sending...' : 'Send for Review'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AddCustomExerciseDialog
        open={addCustomExOpen}
        onOpenChange={setAddCustomExOpen}
        currentUserId={currentUser?.id}
        currentUserName={currentUser?.name || 'Coach'}
        onCreated={(item) => {
          setCustomExercises((prev) => [item, ...prev.filter((x) => x.id !== item.id)]);
          setStagedItems((prev) =>
            prev.some((i) => i.name === item.name)
              ? prev
              : [...prev, { name: item.name, category: item.category, sets: 3, reps: '10', restSec: 60 }]
          );
        }}
      />
    </div>
  );
}

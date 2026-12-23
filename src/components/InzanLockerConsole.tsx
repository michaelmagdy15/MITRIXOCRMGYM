import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { db } from '../firebase';
import { useClientsSlice } from '../context';
import { collection, onSnapshot, doc, updateDoc, setDoc } from 'firebase/firestore';
import { Client } from '../types';
import { rankClientsForPicker } from '../utils/memberSearch';
import {
  InzanHardwareLocker,
  InzanLockerGroup,
  InzanLockerController,
  InzanLockerReader,
  InzanLockerOverviewResponse,
  InzanFrontdeskLogsResponse,
  fetchInzanLockerOverview,
  fetchInzanFrontdeskLogs,
  getInzanRoomUnlockQrImageUrl,
  sendInzanLockerCommand,
  assignInzanLockerToMember,
  assignInzanLockerCardless,
  scanInzanRfid,
  checkInzanRfidTag,
  unassignInzanLocker,
  unassignInzanRfidCard,
  reissueInzanLockerPin,
  extendInzanLockerUserExpiry,
  fetchInzanLockerUserLogs,
  bulkUnlockInzanLockers,
  resetAllInzanLockerRelays,
  runInzanGroupBulkOperation,
  saveInzanLockerGroup,
  deleteInzanLockerGroup,
  sendInzanControllerRelayCommand,
  updateInzanController,
  syncInzanControllerGroup,
  renameInzanControllerChannels,
  saveInzanReader,
  deleteInzanReader,
  saveInzanLockerSettings,
  memberExtendLocker,
  convertRfidUid,
  isHardwareLockerOnline,
  formatLockerTimeRemaining,
} from '../utils/inzanLockerClient';
import {
  classifyLockerScanInput,
  findLockerByCode,
  findLockerByRfidUid,
} from '../utils/lockerSmartScan';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { QRCodeSVG } from 'qrcode.react';
import { toast } from 'sonner';
import {
  Lock,
  Unlock,
  Key,
  RefreshCw,
  Search,
  Wifi,
  WifiOff,
  Cpu,
  Radio,
  Layers,
  Activity,
  Settings,
  UserCheck,
  UserPlus,
  QrCode,
  Wrench,
  Clock,
  Plus,
  Trash2,
  Edit3,
  CheckCircle2,
  X,
  Zap,
  Printer,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  PowerOff,
  SlidersHorizontal,
  ArrowLeft,
  Copy,
} from 'lucide-react';

type SubTab = 'lockers' | 'quick-register' | 'controllers' | 'readers' | 'groups' | 'settings';
type GenderRoomTab = 'split' | 'male' | 'female';
type DeskView = 'quick' | 'assigned' | 'all';

export interface InzanLockerConsoleProps {
  isSimpleMode?: boolean;
  isActiveTab?: boolean;
  initialClientId?: string | null;
  onClearInitialClient?: () => void;
}

let cachedLockerOverviewSnapshot: InzanLockerOverviewResponse | null = null;
let cachedFrontdeskLogsSnapshot: InzanFrontdeskLogsResponse | null = null;

function isLockerFemale(locker: InzanHardwareLocker): boolean {
  const name = String(locker.name || locker.locker_id || '').trim();
  if (/^F\d/i.test(name)) return true;
  if (String(locker.gender || '').toLowerCase() === 'women') return true;
  if (String(locker.group?.slug || '').toLowerCase() === 'women') return true;
  if (String(locker.group?.name || '').toLowerCase() === 'women') return true;
  return false;
}

function isLockerMale(locker: InzanHardwareLocker): boolean {
  if (isLockerFemale(locker)) return false;
  const name = String(locker.name || locker.locker_id || '').trim();
  if (/^M\d/i.test(name)) return true;
  if (String(locker.gender || '').toLowerCase() === 'men') return true;
  if (String(locker.group?.slug || '').toLowerCase() === 'men') return true;
  if (String(locker.group?.name || '').toLowerCase() === 'men') return true;
  return true;
}

function naturalCompareLocker(a: InzanHardwareLocker, b: InzanHardwareLocker): number {
  const nameA = String(a.name || a.locker_id || '').trim();
  const nameB = String(b.name || b.locker_id || '').trim();
  return nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' });
}

function isLockerOccupied(l?: InzanHardwareLocker | null): boolean {
  if (!l || l.status === 'maintenance') return false;
  const st = String(l.status || '').trim().toLowerCase();
  return (
    st === 'occupied' ||
    st === 'in-use' ||
    st === 'assigned' ||
    Boolean(l.has_assignment) ||
    Boolean(l.user_id) ||
    Boolean(l.occupant) ||
    Boolean(l.crmClientName)
  );
}

interface LockerCardProps {
  locker: InzanHardwareLocker;
  isSelected: boolean;
  isFrontdeskMode: boolean;
  isBusyOpen: boolean;
  isBusyUnassign: boolean;
  matchedCrmClient?: Client;
  onSelect: (locker: InzanHardwareLocker, matchedClient?: Client, occupantDisplayName?: string | null) => void;
  onOpenCommand: (locker: InzanHardwareLocker) => void;
  onUnassign: (locker: InzanHardwareLocker) => void;
}

const LockerCard = React.memo(function LockerCard({
  locker,
  isSelected,
  isFrontdeskMode,
  isBusyOpen,
  isBusyUnassign,
  matchedCrmClient,
  onSelect,
  onOpenCommand,
  onUnassign,
}: LockerCardProps) {
  const online = isHardwareLockerOnline(locker);
  const isFemale = isLockerFemale(locker);
  const isMaint = locker.status === 'maintenance';
  const isOccupied = isLockerOccupied(locker);
  const timeRem = isOccupied ? formatLockerTimeRemaining(locker.occupant?.valid_until) : null;

  const occupantDisplayName =
    matchedCrmClient?.name ||
    locker.crmClientName ||
    (locker.occupant
      ? `${locker.occupant.first_name || ''} ${locker.occupant.last_name || ''}`.trim() || locker.occupant.username
      : null);
  const occupantMemberId = matchedCrmClient?.memberId ? `#${matchedCrmClient.memberId}` : null;

  return (
    <div
      onClick={() => onSelect(locker, matchedCrmClient, occupantDisplayName)}
      className={`inzan-virtual-row group cursor-pointer rounded-2xl border-2 p-4 transition-all flex flex-col justify-between gap-3 min-h-[140px] relative overflow-hidden ${
        isSelected ? 'ring-2 ring-foreground border-foreground ' : ''
      }${
        isMaint
          ? 'border-border/50 bg-muted/20 opacity-75 hover:opacity-100'
          : isOccupied
          ? 'border-foreground/30 bg-muted/35 dark:bg-zinc-900/90 shadow-xs hover:border-foreground/50'
          : 'border-border/70 bg-card hover:border-foreground/40 hover:bg-muted/20'
      }`}
    >
      {isOccupied && (
        <span className="absolute inset-x-0 top-0 h-[3px] bg-amber-500/80" aria-hidden="true" />
      )}
      {isMaint && (
        <span className="absolute inset-x-0 top-0 h-[3px] bg-rose-500/60" aria-hidden="true" />
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-1.5">
          <span className="font-mono text-2xl font-black tracking-tight tabular-nums text-foreground leading-none">
            {locker.name}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {locker.crmPin && (
              <span className="text-[11px] font-mono font-bold text-foreground/90 flex items-center gap-0.5 bg-muted px-1.5 py-0.5 rounded-md border border-border/60">
                <Key className="h-3 w-3 text-muted-foreground" /> {locker.crmPin}
              </span>
            )}
            <span
              className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                online ? 'bg-emerald-500' : 'bg-zinc-500/60'
              }`}
              title={online ? 'Online' : 'Offline'}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-1.5">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-muted-foreground">
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                isMaint
                  ? 'bg-rose-500'
                  : isOccupied
                  ? 'bg-amber-500'
                  : 'bg-emerald-500'
              }`}
            />
            {isMaint ? 'Maint.' : isOccupied ? 'Assigned' : 'Free'}
          </span>
          {timeRem && (
            <span
              className={`text-[11px] font-mono font-semibold tabular-nums ${
                timeRem.expired
                  ? 'text-rose-500'
                  : timeRem.approaching
                  ? 'text-amber-500'
                  : 'text-muted-foreground'
              }`}
            >
              {timeRem.expired ? 'Expired' : timeRem.text}
            </span>
          )}
        </div>

        {(isOccupied || occupantDisplayName) && (
          <div className="pt-1.5 border-t border-border/50">
            <p
              className="text-xs font-bold text-foreground truncate"
              title={occupantDisplayName || 'Assigned Member'}
            >
              {occupantDisplayName || 'Assigned Member'}
              {occupantMemberId && (
                <span className="ml-1 font-mono text-[11px] font-normal text-muted-foreground">
                  {occupantMemberId}
                </span>
              )}
            </p>
          </div>
        )}
      </div>

      <div
        className={`grid ${
          isOccupied || !isFrontdeskMode ? 'grid-cols-2' : 'grid-cols-1'
        } gap-1.5 pt-1`}
      >
        {(isOccupied || !isFrontdeskMode) && (
          <Button
            type="button"
            size="sm"
            variant={isOccupied ? 'default' : 'outline'}
            disabled={isBusyOpen}
            onClick={(e) => {
              e.stopPropagation();
              onOpenCommand(locker);
            }}
            className={`h-10 px-2.5 text-xs font-extrabold rounded-xl ${
              isOccupied
                ? 'bg-foreground text-background hover:opacity-90'
                : 'border-border/80 bg-transparent text-foreground hover:bg-muted'
            }`}
          >
            <Unlock className="h-3.5 w-3.5 mr-1" />
            {isBusyOpen ? '...' : 'Open'}
          </Button>
        )}

        {isOccupied ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isBusyUnassign}
            onClick={(e) => {
              e.stopPropagation();
              onUnassign(locker);
            }}
            className="h-10 px-2.5 text-xs font-extrabold rounded-xl border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500 hover:text-white hover:border-rose-500 transition-colors"
            title="Unassign / Release this locker in 1 click"
          >
            {isBusyUnassign ? '...' : 'Unassign'}
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={(e) => {
              e.stopPropagation();
              onSelect(locker, matchedCrmClient, occupantDisplayName);
            }}
            className="h-10 px-2.5 text-xs font-extrabold rounded-xl border-border/80 bg-transparent text-foreground hover:bg-foreground hover:text-background hover:border-foreground transition-colors"
          >
            <UserPlus className="h-3.5 w-3.5 mr-1" />
            Assign
          </Button>
        )}
      </div>
    </div>
  );
});

function InzanLockerConsole({
  isSimpleMode = false,
  isActiveTab = true,
  initialClientId = null,
  onClearInitialClient,
}: InzanLockerConsoleProps = {}) {
  // All useState hooks declared at top before any useEffect (AGENTS.md rule)
  const [subTab, setSubTab] = useState<SubTab>('lockers');
  const [deskView, setDeskView] = useState<DeskView>('quick');
  const [showSpareLockers, setShowSpareLockers] = useState<boolean>(false);
  const [genderRoomTab, setGenderRoomTab] = useState<GenderRoomTab>(isSimpleMode ? 'male' : 'split');
  const [showHardwareAdminTabs, setShowHardwareAdminTabs] = useState<boolean>(!isSimpleMode);
  const [showAllCards, setShowAllCards] = useState<boolean>(false);
  const [overview, setOverview] = useState<InzanLockerOverviewResponse | null>(() => cachedLockerOverviewSnapshot);
  const [firestoreLockers, setFirestoreLockers] = useState<InzanHardwareLocker[]>([]);
  const [loading, setLoading] = useState<boolean>(() => !cachedLockerOverviewSnapshot);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const { clients } = useClientsSlice();

  // Lockers tab filters & drawer
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'available' | 'occupied' | 'maintenance'>('all');
  const [onlineFilter, setOnlineFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [selectedLockerId, setSelectedLockerId] = useState<number | null>(null);
  const [drawerPin, setDrawerPin] = useState<string | null>(null);
  const [drawerMemberSearch, setDrawerMemberSearch] = useState('');
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [assignExpiryHours, setAssignExpiryHours] = useState<number>(3);
  const [userLogs, setUserLogs] = useState<any[]>([]);
  const [loadingLogs, setLoadingLogs] = useState<boolean>(false);

  // Quick Register tab state
  const [qrGroupId, setQrGroupId] = useState<number>(40);
  const [qrClientId, setQrClientId] = useState<string>('');
  const [qrClientSearch, setQrClientSearch] = useState<string>('');
  const [rfidInput, setRfidInput] = useState<string>('');
  const [unassignRfidInput, setUnassignRfidInput] = useState<string>('');
  const [unassignRfidResult, setUnassignRfidResult] = useState<{
    message: string;
    uid?: string | null;
    releasedLockerName?: string | null;
    alreadyFree?: boolean;
  } | null>(null);
  const unassignRfidInputRef = useRef<HTMLInputElement | null>(null);
  // Smart 1-Step Scan Bar state (auto-detects RFID wristband, locker code, or member lookup)
  const smartScanInputRef = useRef<HTMLInputElement | null>(null);
  const [smartScanValue, setSmartScanValue] = useState<string>('');
  const [smartScanClientId, setSmartScanClientId] = useState<string>('');
  const [smartScanMemberSearch, setSmartScanMemberSearch] = useState<string>('');
  const [scannedCardState, setScannedCardState] = useState<{
    rawUid: string;
    uid: string;
    checking: boolean;
    assignedLocker: InzanHardwareLocker | null;
    assignedLockerName: string | null;
    assignedLockerId: number | null;
    assignedToName: string | null;
    hardwareUserId: number | null;
    pin: string | null;
    validUntil: string | null;
    available: boolean;
    error?: string | null;
  } | null>(null);

  const [lastAllocation, setLastAllocation] = useState<{
    mode: 'rfid' | 'pin';
    lockerId?: number | null;
    lockerName: string;
    groupName: string;
    memberName: string;
    pin?: string | null;
    rfidTag?: string | null;
    expiresAt?: string | null;
    decision?: string;
  } | null>(null);
  const [showRoomQrModal, setShowRoomQrModal] = useState<boolean>(false);
  const rfidInputRef = useRef<HTMLInputElement | null>(null);

  // Controllers tab state
  const [editingController, setEditingController] = useState<InzanLockerController | null>(null);
  const [ctrlName, setCtrlName] = useState('');
  const [ctrlHostname, setCtrlHostname] = useState('');
  const [ctrlGroupId, setCtrlGroupId] = useState<string>('auto');
  const [renamingController, setRenamingController] = useState<InzanLockerController | null>(null);
  const [renamePrefix, setRenamePrefix] = useState('M');
  const [renameStartNum, setRenameStartNum] = useState(1);
  const [renameStartChan, setRenameStartChan] = useState(1);

  // Readers tab state
  const [editingReader, setEditingReader] = useState<Partial<InzanLockerReader> | null>(null);
  const [readerForm, setReaderForm] = useState({
    id: 0,
    reader_id: '',
    name: '',
    source: 'usb',
    controller_id: '' as string | number,
    group_id: '' as string | number,
    is_active: true,
    auto_assign: true,
    allow_global: true,
  });

  // Groups tab state
  const [editingGroup, setEditingGroup] = useState<InzanLockerGroup | null>(null);
  const [groupForm, setGroupForm] = useState({
    id: 0,
    name: '',
    description: '',
    color: '#3B82F6',
    locker_ids: [] as number[],
  });

  // Settings tab state
  const [mqttBrokerUrl, setMqttBrokerUrl] = useState('');
  const [mqttUsername, setMqttUsername] = useState('');
  const [mqttPassword, setMqttPassword] = useState('');
  const [expiryHoursSetting, setExpiryHoursSetting] = useState(3);
  const [timezoneSetting, setTimezoneSetting] = useState('Africa/Cairo');
  const [serverBaseUrl, setServerBaseUrl] = useState('https://inzan.tailaf3d90.ts.net');
  const [serverAdminUser, setServerAdminUser] = useState('admin');
  const [serverAdminPass, setServerAdminPass] = useState('');
  const [tick, setTick] = useState(0);
  const [frontdeskLogs, setFrontdeskLogs] = useState<InzanFrontdeskLogsResponse | null>(() => cachedFrontdeskLogsSnapshot);
  const [frontdeskLogsPeriod, setFrontdeskLogsPeriod] = useState<'1h' | '6h' | '24h' | '7d' | '30d' | '90d'>('24h');
  const [loadingFrontdeskLogs, setLoadingFrontdeskLogs] = useState(false);
  const [expandedStoryId, setExpandedStoryId] = useState<string | null>(null);
  const [roomQrImgFailed, setRoomQrImgFailed] = useState(false);

  // 1. Real-time Firestore listener on `lockers` collection (active only when tab is visible)
  useEffect(() => {
    if (!isActiveTab) return;
    const unsub = onSnapshot(
      collection(db, 'lockers'),
      (snap) => {
        const list: InzanHardwareLocker[] = [];
        snap.docs.forEach((d) => {
          const data = d.data();
          const name = String(data.number || data.name || data.locker_id || d.id).trim();
          if (/reader/i.test(name)) return;
          const hwId = Number(data.hardwareId || d.id);
          if (isNaN(hwId)) return;
          const isAssigned = data.status === 'Assigned' || data.hardwareStatus === 'occupied' || data.hardwareStatus === 'in-use';
          const isMaint = data.status === 'Maintenance' || data.hardwareStatus === 'maintenance';
          list.push({
            id: hwId,
            locker_id: String(data.locker_id || d.id),
            name,
            location: String(data.location || ''),
            status: isMaint ? 'maintenance' : isAssigned ? 'occupied' : 'available',
            ip_address: data.ipAddress || null,
            topic: null,
            num_locks: 1,
            controller_type: null,
            last_heartbeat: data.lastHeartbeat || null,
            uptime: null,
            is_online: data.isOnline ? 1 : 0,
            user_id: data.hardwareUserId ?? (isAssigned ? 1 : null),
            last_used: data.updatedAt || null,
            controller_id: data.controllerId ?? null,
            channel: data.channel ?? null,
            protocol: data.protocol || 'aywana',
            unique_id: null,
            state_topic: null,
            command_topic: null,
            relay_state: data.relayState || 'OFF',
            gender: data.gender || (/^F\d/i.test(name) ? 'women' : 'men'),
            gender_locked: 1,
            crmClientId: data.assignedTo || null,
            crmClientName: data.assignedToName || null,
            crmPin: data.code || null,
            occupant: data.expiresAt
              ? {
                  id: Number(data.hardwareUserId || 0),
                  username: data.assignedToName || '',
                  email: null,
                  role: 'guest',
                  first_name: data.assignedToName || '',
                  last_name: '',
                  phone: null,
                  is_active: 1,
                  gym_id: data.assignedTo || null,
                  rfid_tag: null,
                  locker_id: hwId,
                  valid_until: data.expiresAt || null,
                }
              : null,
            group: data.groupName
              ? {
                  id: Number(data.groupId || (/^F\d/i.test(name) ? 41 : 40)),
                  name: String(data.groupName),
                  description: '',
                  color: String(data.groupColor || (/^F\d/i.test(name) ? '#EC4899' : '#3B82F6')),
                  locker_ids: [],
                }
              : /^F\d/i.test(name)
              ? { id: 41, name: 'Women', description: "Women's Locker Room", color: '#EC4899', locker_ids: [] }
              : { id: 40, name: 'Men', description: "Men's Locker Room", color: '#3B82F6', locker_ids: [] },
          });
        });
        setFirestoreLockers(list.sort(naturalCompareLocker));
        setLoading(false);
      },
      (err) => {
        console.warn('[InzanLockerConsole] Firestore lockers listener error:', err);
      }
    );
    return () => unsub();
  }, [isActiveTab]);

  useEffect(() => {
    setShowHardwareAdminTabs(!isSimpleMode);
    if (isSimpleMode && !['lockers', 'quick-register'].includes(subTab)) {
      setSubTab('lockers');
    }
  }, [isSimpleMode, subTab]);

  useEffect(() => {
    setShowAllCards(false);
  }, [genderRoomTab, statusFilter, searchQuery]);

  // 2. Live Hardware Server Overview Polling (silent background updates only when visible)
  const loadOverview = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const data = await fetchInzanLockerOverview({ force: !silent });
      // Filter out any reader entries and sort naturally
      data.lockers = (data.lockers || [])
        .filter((l) => !/reader/i.test(String(l.name || l.locker_id || '')))
        .sort(naturalCompareLocker);
      cachedLockerOverviewSnapshot = data;
      setOverview(data);
      if (data.groups.length > 0 && !data.groups.some((g) => g.id === qrGroupId)) {
        setQrGroupId(data.groups[0]!.id);
      }
      setExpiryHoursSetting(Number(data.lockerExpiryHours || 3));
      if (data.serverUrl) setServerBaseUrl(data.serverUrl);
      if (data.serverUsername) setServerAdminUser(data.serverUsername);
      if (data.status?.config?.brokerUrl) setMqttBrokerUrl(String(data.status.config.brokerUrl));
      if (data.settings?.timezone) setTimezoneSetting(String(data.settings.timezone));
    } catch (err: any) {
      if (!silent) {
        console.warn('[InzanLockerConsole] Live overview fallback to Firestore:', err?.message);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [qrGroupId]);

  useEffect(() => {
    if (!isActiveTab) return;
    loadOverview(false);
    const interval = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        loadOverview(true);
      }
    }, 15000);
    return () => window.clearInterval(interval);
  }, [loadOverview, isActiveTab]);

  const loadFrontdeskLogs = useCallback(
    async (period: '1h' | '6h' | '24h' | '7d' | '30d' | '90d', silent = true) => {
      setLoadingFrontdeskLogs(true);
      try {
        const res = await fetchInzanFrontdeskLogs(period);
        cachedFrontdeskLogsSnapshot = res;
        setFrontdeskLogs(res);
      } catch (err: any) {
        if (!silent) {
          toast.error(err?.message || 'Failed to load locker system logs');
        }
      } finally {
        setLoadingFrontdeskLogs(false);
      }
    },
    []
  );

  useEffect(() => {
    loadFrontdeskLogs('24h', true);
  }, [loadFrontdeskLogs]);

  useEffect(() => {
    if (subTab === 'settings') {
      loadFrontdeskLogs(frontdeskLogsPeriod, true);
    }
  }, [subTab, frontdeskLogsPeriod, loadFrontdeskLogs]);

  useEffect(() => {
    if (showRoomQrModal) {
      setRoomQrImgFailed(false);
    }
  }, [showRoomQrModal]);

  // Map CRM clients by id, memberId, and normalized name for instant lookup (skip while tab hidden)
  const clientByIdMap = useMemo(() => {
    const map = new Map<string, Client>();
    if (!isActiveTab) return map;
    clients.forEach((c) => {
      map.set(c.id, c);
      if (c.memberId) map.set(String(c.memberId), c);
    });
    return map;
  }, [clients, isActiveTab]);

  const preselectedClient = useMemo(() => {
    if (!initialClientId) return null;
    return clientByIdMap.get(initialClientId) || clients.find((c) => c.id === initialClientId) || null;
  }, [initialClientId, clientByIdMap, clients]);

  useEffect(() => {
    if (!preselectedClient) return;
    const isFemale =
      String(preselectedClient.gender || '').toLowerCase().startsWith('f') ||
      String(preselectedClient.gender || '').toLowerCase() === 'women';
    setSubTab('lockers');
    setGenderRoomTab(isFemale ? 'female' : 'male');
    setQrGroupId(isFemale ? 41 : 40);
    setQrClientId(preselectedClient.id);
    setQrClientSearch(preselectedClient.name || '');
    setSelectedClientId(preselectedClient.id);
    setDrawerMemberSearch(preselectedClient.name || '');
  }, [preselectedClient]);

  // Merge live hardware lockers with Firestore CRM member assignments
  const activeLockers = useMemo(() => {
    const fsById = new Map<number, InzanHardwareLocker>();
    firestoreLockers.forEach((fl) => fsById.set(fl.id, fl));

    const baseList = overview?.lockers && overview.lockers.length > 0 ? overview.lockers : firestoreLockers;
    return baseList
      .filter((l) => !/reader/i.test(String(l.name || l.locker_id || '')))
      .map((l) => {
        const fsDoc = fsById.get(l.id);
        return {
          ...l,
          crmClientId: l.crmClientId || fsDoc?.crmClientId || null,
          crmClientName: l.crmClientName || fsDoc?.crmClientName || null,
          crmPin: l.crmPin || fsDoc?.crmPin || null,
          crmRfidTag: l.crmRfidTag || fsDoc?.crmRfidTag || null,
        };
      })
      .sort(naturalCompareLocker);
  }, [overview?.lockers, firestoreLockers]);

  const selectedLocker = useMemo(() => {
    if (!selectedLockerId) return null;
    return activeLockers.find((l) => l.id === selectedLockerId) || null;
  }, [selectedLockerId, activeLockers]);

  useEffect(() => {
    if (!selectedLocker?.occupant?.id) {
      setUserLogs([]);
      return;
    }
    setLoadingLogs(true);
    fetchInzanLockerUserLogs(selectedLocker.occupant.id)
      .then((res) => setUserLogs(res.logs || []))
      .catch(() => setUserLogs([]))
      .finally(() => setLoadingLogs(false));
  }, [selectedLocker?.occupant?.id]);

  const isFrontdeskMode =
    overview?.serverMode === 'frontdesk' ||
    (overview?.status as any)?.mode === 'frontdesk' ||
    serverAdminUser.trim().toLowerCase() === 'frontdesk';

  const deskLockers = useMemo(() => {
    if (showSpareLockers) return activeLockers;
    return activeLockers.filter((l) => !/spare|relay/i.test(String(l.name || l.locker_id || '')));
  }, [activeLockers, showSpareLockers]);

  const occupiedLockers = useMemo(
    () => deskLockers.filter((l) => isLockerOccupied(l)),
    [deskLockers]
  );

  const stats = useMemo(() => {
    const total = deskLockers.length;
    const maleLockers = deskLockers.filter(isLockerMale);
    const femaleLockers = deskLockers.filter(isLockerFemale);
    const online = deskLockers.filter((l) => isHardwareLockerOnline(l)).length;
    const occupied = deskLockers.filter((l) => isLockerOccupied(l)).length;
    const maintenance = deskLockers.filter((l) => l.status === 'maintenance').length;
    const available = Math.max(0, total - occupied - maintenance);
    return {
      total,
      maleTotal: maleLockers.length,
      femaleTotal: femaleLockers.length,
      maleAvailable: Math.max(0, maleLockers.filter((l) => !isLockerOccupied(l) && l.status !== 'maintenance').length),
      femaleAvailable: Math.max(0, femaleLockers.filter((l) => !isLockerOccupied(l) && l.status !== 'maintenance').length),
      online,
      occupied,
      available,
      maintenance,
      spareHiddenCount: Math.max(0, activeLockers.length - deskLockers.length),
    };
  }, [deskLockers, activeLockers.length]);

  useEffect(() => {
    if (!isActiveTab || stats.occupied === 0) return;
    const timer = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        setTick((t) => t + 1);
      }
    }, 30000);
    return () => window.clearInterval(timer);
  }, [isActiveTab, stats.occupied]);

  const areaCounts = useMemo(() => {
    const areas = overview?.areas || [];
    const menArea = areas.find(
      (a) => a.id === 40 || a.slug === 'men' || /\bmen\b|\bmale\b/i.test(String(a.name || ''))
    );
    const womenArea = areas.find(
      (a) => a.id === 41 || a.slug === 'women' || /women|female/i.test(String(a.name || ''))
    );
    const menAvailable = menArea ? menArea.available : null;
    const womenAvailable = womenArea ? womenArea.available : null;
    const totalAvailable =
      menAvailable !== null || womenAvailable !== null
        ? (menAvailable ?? 0) + (womenAvailable ?? 0)
        : null;
    return { menAvailable, womenAvailable, totalAvailable };
  }, [overview?.areas]);

  const ongoingHealthAlerts =
    (frontdeskLogs?.windowSummary?.counts?.ongoing || 0) > 0 || frontdeskLogs?.now?.state === 'degraded';

  const filteredLockers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return deskLockers.filter((l) => {
      const online = isHardwareLockerOnline(l);
      const isOccupied = isLockerOccupied(l);
      const isMaint = l.status === 'maintenance';
      if (deskView === 'all') {
        if (genderRoomTab === 'male' && !isLockerMale(l)) return false;
        if (genderRoomTab === 'female' && !isLockerFemale(l)) return false;
        if (statusFilter === 'available' && (isOccupied || isMaint)) return false;
        if (statusFilter === 'occupied' && !isOccupied) return false;
        if (statusFilter === 'maintenance' && !isMaint) return false;
      } else if (deskView === 'assigned') {
        if (!isOccupied) return false;
      }
      if (onlineFilter === 'online' && !online) return false;
      if (onlineFilter === 'offline' && online) return false;
      if (q) {
        const occName = l.occupant
          ? `${l.occupant.first_name || ''} ${l.occupant.last_name || ''} ${l.occupant.username || ''}`.toLowerCase()
          : '';
        const crmName = (l.crmClientName || '').toLowerCase();
        const rfid = (l.occupant?.rfid_tag || l.crmRfidTag || '').toLowerCase();
        const match =
          l.name.toLowerCase().includes(q) ||
          (l.locker_id || '').toLowerCase().includes(q) ||
          (l.location || '').toLowerCase().includes(q) ||
          occName.includes(q) ||
          crmName.includes(q) ||
          rfid.includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [deskLockers, deskView, genderRoomTab, searchQuery, statusFilter, onlineFilter]);

  const maleFilteredLockers = useMemo(() => filteredLockers.filter(isLockerMale), [filteredLockers]);
  const femaleFilteredLockers = useMemo(() => filteredLockers.filter(isLockerFemale), [filteredLockers]);

  const filteredDrawerClients = useMemo(() => {
    return rankClientsForPicker(clients, drawerMemberSearch, 30).map((m) => m.client);
  }, [clients, drawerMemberSearch]);

  const filteredQrClients = useMemo(() => {
    return rankClientsForPicker(clients, qrClientSearch, 25).map((m) => m.client);
  }, [clients, qrClientSearch]);

  const smartScanKind = useMemo(() => classifyLockerScanInput(smartScanValue), [smartScanValue]);

  const smartScanMatches = useMemo(() => {
    if (smartScanKind !== 'member_query') return [];
    if (smartScanValue.trim().length < 2) return [];
    return rankClientsForPicker(clients, smartScanValue, 5).map((m) => m.client);
  }, [clients, smartScanValue, smartScanKind]);

  const smartCardMemberMatches = useMemo(() => {
    if (!smartScanMemberSearch.trim()) return [];
    return rankClientsForPicker(clients, smartScanMemberSearch, 5).map((m) => m.client);
  }, [clients, smartScanMemberSearch]);

  // Auto-focus the unified Smart Scan input when landing on the main Lockers screen
  useEffect(() => {
    if (isActiveTab && subTab === 'lockers' && !selectedLockerId && !showRoomQrModal) {
      const t = window.setTimeout(() => {
        const activeTag = document.activeElement?.tagName?.toLowerCase();
        if (activeTag !== 'input' && activeTag !== 'textarea' && activeTag !== 'select') {
          smartScanInputRef.current?.focus();
        }
      }, 120);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [isActiveTab, subTab, selectedLockerId, showRoomQrModal]);

  // --- Handlers ---
  const handleSmartScanSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const raw = smartScanValue.trim();
    if (!raw) return;

    const kind = classifyLockerScanInput(raw);

    if (kind === 'locker_code') {
      const matched = findLockerByCode(activeLockers, raw);
      if (matched) {
        const targetRoom: GenderRoomTab = isLockerFemale(matched) ? 'female' : 'male';
        setGenderRoomTab(targetRoom);
        setStatusFilter('all');
        setSearchQuery('');
        setSmartScanValue('');
        handleCardSelect(
          matched,
          matched.crmClientId ? clientByIdMap.get(String(matched.crmClientId)) : undefined,
          matched.crmClientName || null
        );
        toast.info(`Opened Locker ${matched.name}`);
      } else {
        toast.error(`No locker found matching "${raw}"`);
      }
      return;
    }

    if (kind === 'rfid') {
      const localHit = findLockerByRfidUid(activeLockers, overview?.users || [], raw);
      const localLocker = localHit.locker;
      const localOccName = localLocker
        ? localLocker.crmClientName ||
          (localLocker.occupant
            ? `${localLocker.occupant.first_name || ''} ${localLocker.occupant.last_name || ''}`.trim() ||
              localLocker.occupant.username
            : null)
        : localHit.user
        ? `${localHit.user.first_name || ''} ${localHit.user.last_name || ''}`.trim() || localHit.user.username
        : null;

      setScannedCardState({
        rawUid: localHit.rawClean || raw,
        uid: localHit.convertedUid || convertRfidUid(raw),
        checking: true,
        assignedLocker: localLocker,
        assignedLockerName: localLocker?.name || null,
        assignedLockerId: localLocker?.id ?? null,
        assignedToName: localOccName,
        hardwareUserId: localHit.user?.id ?? localLocker?.occupant?.id ?? null,
        pin: localLocker?.crmPin || null,
        validUntil: localLocker?.occupant?.valid_until || localHit.user?.valid_until || null,
        available: !localLocker,
        error: null,
      });
      setLastAllocation(null);
      setSmartScanValue('');
      setSearchQuery('');

      try {
        const serverRes = await checkInzanRfidTag(localHit.rawClean || raw);
        const serverLocker = serverRes.assignedLocker?.id
          ? activeLockers.find((l) => l.id === serverRes.assignedLocker!.id) || null
          : null;
        const resolvedLocker = serverLocker || localLocker;
        const resolvedLockerId = serverRes.assignedLocker?.id ?? resolvedLocker?.id ?? null;
        const resolvedLockerName = serverRes.assignedLocker?.name || resolvedLocker?.name || null;
        const resolvedUserId = serverRes.hardwareUser?.id ?? resolvedLocker?.occupant?.id ?? localHit.user?.id ?? null;
        const resolvedName =
          serverRes.assignedLocker?.assignedToName ||
          resolvedLocker?.crmClientName ||
          (serverRes.hardwareUser
            ? `${serverRes.hardwareUser.first_name || ''} ${serverRes.hardwareUser.last_name || ''}`.trim() ||
              serverRes.hardwareUser.username
            : null) ||
          localOccName;
        const isFree = serverRes.available && !resolvedLockerId;

        setScannedCardState({
          rawUid: serverRes.rawUid || localHit.rawClean || raw,
          uid: serverRes.uid || localHit.convertedUid || convertRfidUid(raw),
          checking: false,
          assignedLocker: resolvedLocker,
          assignedLockerName: resolvedLockerName,
          assignedLockerId: resolvedLockerId,
          assignedToName: resolvedName,
          hardwareUserId: resolvedUserId,
          pin: resolvedLocker?.crmPin || null,
          validUntil: resolvedLocker?.occupant?.valid_until || serverRes.hardwareUser?.valid_until || null,
          available: isFree,
          error: null,
        });
      } catch (err: any) {
        setScannedCardState((prev) =>
          prev
            ? {
                ...prev,
                checking: false,
                error: err?.message ? `Live check unavailable — showing synced cache (${err.message})` : null,
              }
            : null
        );
      } finally {
        window.setTimeout(() => smartScanInputRef.current?.focus(), 60);
      }
      return;
    }

    // Member query: pressing Enter jumps straight to the top match's locker (or filters grid)
    if (smartScanMatches.length > 0) {
      const top = smartScanMatches[0]!;
      const existing = activeLockers.find(
        (l) => isLockerOccupied(l) && String(l.crmClientId || '') === String(top.id)
      );
      if (existing) {
        setGenderRoomTab(isLockerFemale(existing) ? 'female' : 'male');
        handleCardSelect(existing, top, top.name);
        toast.info(`${top.name} is assigned to Locker ${existing.name}`);
      }
    }
  };

  const handleDirectCardUnassign = async () => {
    if (!scannedCardState) return;
    setActionBusy('smart-card-unassign');
    try {
      const res = await unassignInzanRfidCard({
        uid: scannedCardState.rawUid,
        ...(scannedCardState.assignedLockerId ? { lockerId: scannedCardState.assignedLockerId } : {}),
        ...(scannedCardState.hardwareUserId ? { userId: scannedCardState.hardwareUserId } : {}),
      });
      toast.success(res.message || 'Card unassigned and locker released!');
      setScannedCardState(null);
      setDrawerPin(null);
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to unassign card');
    } finally {
      setActionBusy(null);
      window.setTimeout(() => smartScanInputRef.current?.focus(), 80);
    }
  };

  const handleDirectCardAssign = async (groupId: 40 | 41) => {
    if (!scannedCardState) return;
    const chosenClient = smartScanClientId ? clients.find((c) => c.id === smartScanClientId) : undefined;
    const groupName = groupId === 41 ? "Women's (F)" : "Men's (M)";
    setActionBusy(`smart-card-assign-${groupId}`);
    try {
      const res = await scanInzanRfid({
        uid: scannedCardState.uid,
        groupId,
        readerId: 'kiosk-frontdesk',
        source: 'usb',
        clientId: chosenClient?.id,
        clientName: chosenClient?.name,
      });
      setLastAllocation({
        mode: 'rfid',
        lockerId: res.locker?.id ?? null,
        lockerName: res.locker?.name || 'Assigned Locker',
        groupName,
        memberName: chosenClient?.name || res.user?.first_name || `Card ${scannedCardState.uid}`,
        pin: res.pin || null,
        rfidTag: scannedCardState.uid,
        expiresAt: res.valid_until || null,
        decision: res.decision,
      });
      toast.success(`Assigned Locker ${res.locker?.name || ''} to ${chosenClient?.name || `Card ${scannedCardState.uid}`}`);
      setScannedCardState(null);
      setSmartScanClientId('');
      setSmartScanMemberSearch('');
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to assign RFID card');
    } finally {
      setActionBusy(null);
      window.setTimeout(() => smartScanInputRef.current?.focus(), 80);
    }
  };

  const handleOneTapRoomPin = async (groupId: 40 | 41, client?: Client) => {
    const busyKey = client ? `one-tap-${client.id}-${groupId}` : `one-tap-walkin-${groupId}`;
    setActionBusy(busyKey);
    try {
      const res = await assignInzanLockerCardless({
        groupId,
        clientId: client?.id,
        clientName: client?.name,
        phone: client?.phone,
        email: client?.email,
      });
      const groupName = groupId === 41 ? "Women's (F)" : "Men's (M)";
      setLastAllocation({
        mode: 'pin',
        lockerId: res.locker?.id ?? null,
        lockerName: res.locker?.name || 'Locker',
        groupName,
        memberName: client?.name || `${res.user?.first_name || 'Walk-in'} ${res.user?.last_name || ''}`.trim(),
        pin: res.pin,
        expiresAt: res.expires_at,
      });
      setScannedCardState(null);
      setSmartScanValue('');
      setSearchQuery('');
      toast.success(`Locker ${res.locker?.name} assigned${res.pin ? ` · PIN ${res.pin}` : ''}`);
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Could not assign next free locker');
    } finally {
      setActionBusy(null);
      window.setTimeout(() => smartScanInputRef.current?.focus(), 80);
    }
  };
  const handleLockerCommand = async (locker: InzanHardwareLocker, command: 'openlock' | 'maintenance' | 'normal') => {
    setActionBusy(`cmd-${locker.id}-${command}`);
    try {
      const res = await sendInzanLockerCommand(locker.id, command);
      if (command === 'openlock' && res?.reissuedPin && res?.pin) {
        if (selectedLockerId === locker.id) {
          setDrawerPin(res.pin);
        }
        toast.success(`Locker ${locker.name} opened (Updated PIN: ${res.pin})`);
      } else {
        toast.success(
          command === 'openlock'
            ? `Locker ${locker.name} relay pulsed OPEN`
            : command === 'maintenance'
            ? `Locker ${locker.name} placed in maintenance`
            : `Locker ${locker.name} returned to normal service`
        );
      }
      if (command === 'maintenance' || command === 'normal') {
        await setDoc(
          doc(db, 'lockers', String(locker.id)),
          {
            status: command === 'maintenance' ? 'Maintenance' : 'Available',
            hardwareStatus: command === 'maintenance' ? 'maintenance' : 'available',
            outOfOrderSince: command === 'maintenance' ? new Date().toISOString() : null,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch(() => {});
      }
      await loadOverview(true);
    } catch (err: any) {
      // Fallback: update Firestore status + outOfOrderSince if maintenance/normal
      if (command === 'maintenance' || command === 'normal') {
        try {
          await setDoc(
            doc(db, 'lockers', String(locker.id)),
            {
              status: command === 'maintenance' ? 'Maintenance' : 'Available',
              hardwareStatus: command === 'maintenance' ? 'maintenance' : 'available',
              outOfOrderSince: command === 'maintenance' ? new Date().toISOString() : null,
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          );
          toast.success(`Updated Locker ${locker.name} status`);
          return;
        } catch {
          // ignore
        }
      }
      const msg = err?.message || `Failed to send ${command} to ${locker.name}`;
      if (/frontdesk mode|locker settings|admin credentials/i.test(msg)) {
        toast.error(msg, {
          action: {
            label: 'Locker Settings',
            onClick: () => setSubTab('settings'),
          },
        });
      } else {
        toast.error(msg);
      }
    } finally {
      setActionBusy(null);
    }
  };

  const handleAssignToMember = async () => {
    if (!selectedLocker) return;
    const chosenClient = clients.find((c) => c.id === selectedClientId);
    const memberDisplayName = chosenClient?.name || drawerMemberSearch.trim();
    if (!memberDisplayName) {
      toast.error('Please select a CRM member from the list or type a member name');
      return;
    }
    setActionBusy(`assign-${selectedLocker.id}`);
    try {
      if (isFrontdeskMode) {
        const targetGroupId =
          selectedLocker.group?.id ||
          overview?.groups?.find((g) => Array.isArray(g.locker_ids) && g.locker_ids.includes(selectedLocker.id))?.id ||
          (isLockerFemale(selectedLocker) ? 41 : 40);
        const res = await assignInzanLockerCardless({
          groupId: Number(targetGroupId),
          clientId: chosenClient?.id,
          clientName: memberDisplayName,
          phone: chosenClient?.phone,
          email: chosenClient?.email,
        });
        if (res.pin) setDrawerPin(res.pin);
        if (res.locker?.id && res.locker.id !== selectedLocker.id) {
          setSelectedLockerId(res.locker.id);
          toast.success(
            `Frontdesk mode assigned Locker ${res.locker.name} to ${memberDisplayName}${res.pin ? ` (PIN: ${res.pin})` : ''}`
          );
        } else {
          toast.success(
            `Assigned Locker ${res.locker?.name || selectedLocker.name} to ${memberDisplayName}${res.pin ? ` (PIN: ${res.pin})` : ''}`
          );
        }
        await loadOverview(true);
        return;
      }

      const nameParts = memberDisplayName.split(' ');
      const res = await assignInzanLockerToMember(selectedLocker.id, {
        clientId: chosenClient?.id,
        clientName: memberDisplayName,
        firstName: nameParts[0] || 'Member',
        lastName: nameParts.slice(1).join(' ') || '',
        email: chosenClient?.email,
        phone: chosenClient?.phone,
        groupId: selectedLocker.group?.id,
        expiryHours: assignExpiryHours,
      });
      if (res.pin) setDrawerPin(res.pin);
      if (res.locker?.id && res.locker.id !== selectedLocker.id) {
        setSelectedLockerId(res.locker.id);
        toast.success(
          `Frontdesk mode assigned Locker ${res.locker.name} to ${memberDisplayName}${res.pin ? ` (PIN: ${res.pin})` : ''}`
        );
      } else {
        toast.success(
          `Assigned Locker ${selectedLocker.name} to ${memberDisplayName}${res.pin ? ` (PIN: ${res.pin})` : ''}`
        );
      }
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to assign locker');
    } finally {
      setActionBusy(null);
    }
  };

  const handleReissuePin = async (locker: InzanHardwareLocker) => {
    setActionBusy(`pin-${locker.id}`);
    try {
      const res = await reissueInzanLockerPin(locker.id);
      setDrawerPin(res.pin);
      toast.success(`New 6-digit PIN generated for ${locker.name}: ${res.pin}`);
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to re-issue PIN');
    } finally {
      setActionBusy(null);
    }
  };

  const handleExtendExpiry = async (locker: InzanHardwareLocker, hours = 3) => {
    if (!locker.occupant?.id && !isLockerOccupied(locker)) return;
    setActionBusy(`ext-${locker.id}`);
    try {
      const baseMs = locker.occupant?.valid_until
        ? Math.max(Date.now(), new Date(locker.occupant.valid_until).getTime())
        : Date.now();
      const newExpiryDate = new Date(baseMs + hours * 3600 * 1000).toISOString();
      let extendedUntil: string | undefined;
      try {
        const res = await extendInzanLockerUserExpiry(locker.occupant?.id || 0, newExpiryDate, locker.id);
        extendedUntil = res?.valid_until;
      } catch (extErr: any) {
        if (!isFrontdeskMode) throw extErr;
        const memberRes = await memberExtendLocker({
          clientId: locker.crmClientId || 'staff',
          lockerId: locker.id,
        });
        extendedUntil = memberRes?.expires_at;
      }
      toast.success(
        `Extended ${locker.name} session${extendedUntil ? ` until ${new Date(extendedUntil).toLocaleTimeString()}` : ` by +${hours}h`}`
      );
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to extend session');
    } finally {
      setActionBusy(null);
    }
  };

  const handleUnassign = async (locker: InzanHardwareLocker) => {
    setActionBusy(`unassign-${locker.id}`);
    try {
      await unassignInzanLocker(locker.id, {
        clearRfid: Boolean(locker.occupant?.rfid_tag || locker.crmRfidTag),
        userId: locker.occupant?.id,
      });
      setDrawerPin(null);
      toast.success(`Locker ${locker.name} released and returned to available pool`);
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || `Failed to release locker ${locker.name}`);
    } finally {
      setActionBusy(null);
    }
  };

  const handleUnassignRfidCard = async (params: { uid?: string; lockerId?: number; userId?: number }) => {
    const rawUid = String(params.uid || '').trim();
    const converted = rawUid ? convertRfidUid(rawUid) : '';
    if (!converted && !params.lockerId && !params.userId) {
      toast.error('Scan or enter a valid RFID card UID to unassign');
      return;
    }
    const busyKey = params.lockerId ? `unreg-rfid-${params.lockerId}` : 'qr-rfid-unassign';
    setActionBusy(busyKey);
    try {
      const res = await unassignInzanRfidCard({
        ...(converted ? { uid: rawUid } : {}),
        ...(params.lockerId ? { lockerId: params.lockerId } : {}),
        ...(params.userId ? { userId: params.userId } : {}),
      });
      setUnassignRfidResult({
        message: res.message,
        uid: res.uid,
        releasedLockerName: res.releasedLockerName,
        alreadyFree: res.alreadyFree,
      });
      if (!params.lockerId) {
        setUnassignRfidInput('');
        unassignRfidInputRef.current?.focus();
      } else {
        setDrawerPin(null);
      }
      if (res.alreadyFree) {
        toast.info(res.message);
      } else {
        toast.success(res.message);
      }
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to unassign / unregister RFID card');
    } finally {
      setActionBusy(null);
    }
  };

  const handleBulkUnlockAll = async () => {
    if (!window.confirm('Unlock all online lockers right now?')) return;
    setActionBusy('bulk-unlock-all');
    try {
      const res = await bulkUnlockInzanLockers(true);
      toast.success(`Bulk unlock triggered (${res.results?.length || 0} lockers pulsed)`);
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Bulk unlock failed');
    } finally {
      setActionBusy(null);
    }
  };

  const FRONTDESK_RELAY_MSG =
    'Relay OFF requires Admin credentials + Local Bridge (http://192.168.10.31:3701) — Tailscale Frontdesk mode blocks /api/controllers. Open Heartbeat & Settings to switch to Admin, or power-cycle the controller board (e.g. Male1) for 5 seconds.';

  const handleBulkResetRelays = async (options?: { controllerId?: number; controllerName?: string }) => {
    if (isFrontdeskMode) {
      toast.warning(FRONTDESK_RELAY_MSG, { duration: 9000 });
      return;
    }
    const scopeLabel = options?.controllerId
      ? `all channels on controller ${options.controllerName || `#${options.controllerId}`}`
      : 'all online locker relays';
    if (!window.confirm(`Send Relay OFF to ${scopeLabel}? This clears any latch stuck in the unlock/ON state.`)) return;
    setActionBusy(options?.controllerId ? `reset-ctrl-${options.controllerId}` : 'bulk-reset-relays');
    try {
      const res = await resetAllInzanLockerRelays({
        ...(options?.controllerId ? { controllerId: options.controllerId } : {}),
        onlineOnly: true,
      });
      toast.success(
        `Reset ${res.resetCount} locker relay${res.resetCount === 1 ? '' : 's'} to OFF` +
          (res.failedCount ? ` (${res.failedCount} failed)` : '')
      );
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Relay reset failed');
    } finally {
      setActionBusy(null);
    }
  };

  const handleQuickRfidSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const converted = convertRfidUid(rfidInput);
    if (!converted) {
      toast.error('Scan or enter a valid RFID wristband UID');
      return;
    }
    const chosenClient = clients.find((c) => c.id === qrClientId);
    const groupObj = overview?.groups.find((g) => g.id === qrGroupId);
    setActionBusy('qr-rfid');
    try {
      const res = await scanInzanRfid({
        uid: converted,
        groupId: qrGroupId,
        readerId: 'kiosk-frontdesk',
        source: 'usb',
        clientId: chosenClient?.id,
        clientName: chosenClient?.name,
      });
      setLastAllocation({
        mode: 'rfid',
        lockerName: res.locker?.name || 'Assigned Locker',
        groupName: groupObj?.name || (qrGroupId === 41 ? 'Women' : 'Men'),
        memberName: chosenClient?.name || res.user?.first_name || `RFID ${converted}`,
        pin: res.pin || null,
        rfidTag: converted,
        expiresAt: res.valid_until || null,
        decision: res.decision,
      });
      setRfidInput('');
      toast.success(`RFID ${converted}: ${res.decision || 'Processed'} → ${res.locker?.name || 'Locker'}`);
      await loadOverview(true);
      rfidInputRef.current?.focus();
    } catch (err: any) {
      toast.error(err?.message || 'RFID scan allocation failed');
    } finally {
      setActionBusy(null);
    }
  };

  const handleQuickCardlessAssign = async () => {
    const chosenClient = clients.find((c) => c.id === qrClientId);
    const groupObj = overview?.groups.find((g) => g.id === qrGroupId);
    setActionBusy('qr-cardless');
    try {
      const res = await assignInzanLockerCardless({
        groupId: qrGroupId,
        clientId: chosenClient?.id,
        clientName: chosenClient?.name,
        phone: chosenClient?.phone,
        email: chosenClient?.email,
      });
      setLastAllocation({
        mode: 'pin',
        lockerName: res.locker?.name || 'Assigned Locker',
        groupName: groupObj?.name || (qrGroupId === 41 ? 'Women' : 'Men'),
        memberName: chosenClient?.name || `${res.user?.first_name || 'Guest'} ${res.user?.last_name || ''}`.trim(),
        pin: res.pin,
        expiresAt: res.expires_at,
      });
      toast.success(`Assigned Locker ${res.locker?.name} with PIN ${res.pin}`);
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Cardless PIN assignment failed');
    } finally {
      setActionBusy(null);
    }
  };

  const handleRelayAction = async (controllerId: number, channel: number, action: 'open' | 'on' | 'off') => {
    if (isFrontdeskMode) {
      toast.warning(FRONTDESK_RELAY_MSG, { duration: 9000 });
      return;
    }
    setActionBusy(`relay-${controllerId}-${channel}-${action}`);
    try {
      await sendInzanControllerRelayCommand(controllerId, channel, action);
      toast.success(`Controller #${controllerId} Ch ${channel}: ${action.toUpperCase()} sent`);
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Relay command failed');
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveController = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingController) return;
    setActionBusy(`save-ctrl-${editingController.id}`);
    try {
      await updateInzanController(editingController.id, {
        name: ctrlName,
        hostname: ctrlHostname,
        group_id: ctrlGroupId === 'auto' ? 'auto' : ctrlGroupId ? Number(ctrlGroupId) : null,
      });
      toast.success(`Updated controller ${ctrlName}`);
      setEditingController(null);
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update controller');
    } finally {
      setActionBusy(null);
    }
  };

  const handleSyncControllerGroup = async (ctrl: InzanLockerController) => {
    setActionBusy(`sync-ctrl-${ctrl.id}`);
    try {
      const res = await syncInzanControllerGroup(ctrl.id);
      toast.success(
        res.detected ? `Synced ${ctrl.name} to group ${res.detected.name}` : `Re-detected group for ${ctrl.name}`
      );
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Group sync failed');
    } finally {
      setActionBusy(null);
    }
  };

  const handleRenameChannels = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingController) return;
    setActionBusy(`rename-ctrl-${renamingController.id}`);
    try {
      await renameInzanControllerChannels(renamingController.id, {
        prefix: renamePrefix.trim(),
        startNumber: Number(renameStartNum),
        startChannel: Number(renameStartChan),
      });
      toast.success(`Renamed channels on ${renamingController.name}`);
      setRenamingController(null);
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Channel rename failed');
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveReaderForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionBusy('save-reader');
    try {
      await saveInzanReader({
        id: readerForm.id || undefined,
        reader_id: readerForm.reader_id.trim(),
        name: readerForm.name.trim() || null,
        source: readerForm.source,
        controller_id: readerForm.controller_id ? Number(readerForm.controller_id) : null,
        group_id: readerForm.group_id ? Number(readerForm.group_id) : null,
        is_active: readerForm.is_active,
        metadata: {
          auto_assign: readerForm.auto_assign,
          allow_global: readerForm.allow_global,
        },
      });
      toast.success(readerForm.id ? 'RFID Reader updated' : 'RFID Reader registered');
      setEditingReader(null);
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save reader');
    } finally {
      setActionBusy(null);
    }
  };

  const handleDeleteReader = async (reader: InzanLockerReader) => {
    if (!window.confirm(`Delete RFID reader "${reader.name || reader.reader_id}"?`)) return;
    setActionBusy(`del-reader-${reader.id}`);
    try {
      await deleteInzanReader(reader.id);
      toast.success('RFID reader deleted');
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete reader');
    } finally {
      setActionBusy(null);
    }
  };

  const handleGroupBulkOp = async (groupId: number, groupName: string, op: 'unlock' | 'maintenance' | 'normal') => {
    setActionBusy(`group-${groupId}-${op}`);
    try {
      await runInzanGroupBulkOperation(groupId, op);
      toast.success(`${groupName} Lockers: ${op.toUpperCase()} completed`);
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || `Group ${op} failed`);
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveGroupForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionBusy('save-group');
    try {
      await saveInzanLockerGroup({
        id: groupForm.id || undefined,
        name: groupForm.name.trim(),
        description: groupForm.description.trim(),
        color: groupForm.color,
        locker_ids: groupForm.locker_ids,
      });
      toast.success(groupForm.id ? 'Locker group updated' : 'Locker group created');
      setEditingGroup(null);
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save group');
    } finally {
      setActionBusy(null);
    }
  };

  const handleDeleteGroup = async (group: InzanLockerGroup) => {
    if (group.is_system) {
      toast.error('System groups (Men / Women) cannot be deleted');
      return;
    }
    if (!window.confirm(`Delete group "${group.name}"?`)) return;
    setActionBusy(`del-group-${group.id}`);
    try {
      await deleteInzanLockerGroup(group.id);
      toast.success('Group deleted');
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete group');
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionBusy('save-settings');
    try {
      const res = await saveInzanLockerSettings({
        mqttConfig: mqttBrokerUrl
          ? {
              brokerUrl: mqttBrokerUrl.trim(),
              username: mqttUsername.trim() || undefined,
              password: mqttPassword || undefined,
            }
          : undefined,
        systemSettings: {
          locker_expiry_hours: Number(expiryHoursSetting) || 3,
          timezone: timezoneSetting,
        },
        serverConfig: {
          baseUrl: serverBaseUrl.trim(),
          username: serverAdminUser.trim() || 'admin',
          ...(serverAdminPass ? { password: serverAdminPass } : {}),
        },
      });
      toast.success(res?.message || 'Smart Locker settings saved and synced');
      setServerAdminPass('');
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save settings');
    } finally {
      setActionBusy(null);
    }
  };

  const handleQuickAssignPreselected = async () => {
    if (!preselectedClient) return;
    const isFemale =
      String(preselectedClient.gender || '').toLowerCase().startsWith('f') ||
      String(preselectedClient.gender || '').toLowerCase() === 'women';
    const targetGroupId = isFemale ? 41 : 40;
    setActionBusy(`quick-preselect-${preselectedClient.id}`);
    try {
      const res = await assignInzanLockerCardless({
        groupId: targetGroupId,
        clientId: preselectedClient.id,
        clientName: preselectedClient.name,
        phone: preselectedClient.phone,
        email: preselectedClient.email,
      });
      toast.success(
        `Assigned Locker ${res.locker?.name || 'Lock'} to ${preselectedClient.name}${res.pin ? ` (PIN: ${res.pin})` : ''}`
      );
      await loadOverview(true);
    } catch (err: any) {
      toast.error(err?.message || 'Unable to auto-assign locker');
    } finally {
      setActionBusy(null);
    }
  };

  const handleCardSelect = useCallback(
    (locker: InzanHardwareLocker, matchedClient?: Client, occupantDisplayName?: string | null) => {
      setSelectedLockerId(locker.id);
      setDrawerPin(locker.crmPin || null);
      if (matchedClient?.id) {
        setSelectedClientId(matchedClient.id);
        setDrawerMemberSearch(occupantDisplayName || matchedClient.name || '');
      } else if (preselectedClient && !isLockerOccupied(locker)) {
        setSelectedClientId(preselectedClient.id);
        setDrawerMemberSearch(preselectedClient.name || '');
      } else {
        setSelectedClientId('');
        setDrawerMemberSearch(occupantDisplayName || '');
      }
    },
    [preselectedClient]
  );

  const handleCardOpen = useCallback(
    (locker: InzanHardwareLocker) => {
      void handleLockerCommand(locker, 'openlock');
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedLockerId]
  );

  const handleCardUnassign = useCallback(
    (locker: InzanHardwareLocker) => {
      void handleUnassign(locker);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const renderLockerCard = (locker: InzanHardwareLocker) => {
    const matchedCrmClient = locker.crmClientId ? clientByIdMap.get(String(locker.crmClientId)) : undefined;
    return (
      <LockerCard
        key={locker.id}
        locker={locker}
        isSelected={selectedLockerId === locker.id}
        isFrontdeskMode={isFrontdeskMode}
        isBusyOpen={actionBusy === `cmd-${locker.id}-openlock`}
        isBusyUnassign={actionBusy === `unassign-${locker.id}`}
        matchedCrmClient={matchedCrmClient}
        onSelect={handleCardSelect}
        onOpenCommand={handleCardOpen}
        onUnassign={handleCardUnassign}
      />
    );
  };

  const unlockGuestUrl = `${(overview?.serverUrl || serverBaseUrl).replace(/\/+$/, '')}/unlock`;

  if (loading && activeLockers.length === 0) {
    return (
      <Card className="border bg-card/50">
        <CardContent className="py-16 flex flex-col items-center justify-center gap-3">
          <RefreshCw className="h-7 w-7 text-primary animate-spin" />
          <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Connecting to Inzan Smart Locker Hardware Server...
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4" data-tick={tick}>
      {preselectedClient && (() => {
        const existingLocker = activeLockers.find(
          (l) => isLockerOccupied(l) && String(l.crmClientId || '') === String(preselectedClient.id)
        );
        const isFemale =
          String(preselectedClient.gender || '').toLowerCase().startsWith('f') ||
          String(preselectedClient.gender || '').toLowerCase() === 'women';
        return (
          <div className="rounded-2xl border border-foreground/30 bg-card p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[10px] font-mono font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                Quick Assign Member
              </p>
              <p className="text-sm sm:text-base font-bold text-foreground truncate mt-0.5">
                {preselectedClient.name} {preselectedClient.memberId ? `(#${preselectedClient.memberId})` : ''}
                <span className="ml-2 text-xs font-medium text-muted-foreground">
                  · {isFemale ? "Women's Room (F)" : "Men's Room (M)"}
                </span>
              </p>
              {existingLocker && (
                <p className="text-xs font-semibold text-amber-500 mt-0.5 font-mono">
                  Assigned: Locker {existingLocker.name}{existingLocker.crmPin ? ` · PIN ${existingLocker.crmPin}` : ''}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {existingLocker ? (
                <>
                  <Button
                    size="sm"
                    onClick={() => handleLockerCommand(existingLocker, 'openlock')}
                    disabled={actionBusy === `cmd-${existingLocker.id}-openlock`}
                    className="h-9 px-4 rounded-xl font-semibold bg-foreground text-background hover:opacity-90"
                  >
                    <Unlock className="h-4 w-4 mr-1.5" /> Open {existingLocker.name}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleUnassign(existingLocker)}
                    disabled={actionBusy === `unassign-${existingLocker.id}`}
                    className="h-9 px-3 rounded-xl font-semibold hover:text-rose-500 hover:border-rose-500/40"
                  >
                    Release
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  onClick={handleQuickAssignPreselected}
                  disabled={actionBusy === `quick-preselect-${preselectedClient.id}`}
                  className="h-9 px-4 rounded-xl font-semibold bg-foreground text-background hover:opacity-90"
                >
                  <Zap className="h-4 w-4 mr-1.5" />
                  {actionBusy === `quick-preselect-${preselectedClient.id}`
                    ? 'Assigning...'
                    : `Auto-Assign & Open ${isFemale ? '(F)' : '(M)'}`}
                </Button>
              )}
              {onClearInitialClient && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={onClearInitialClient}
                  className="h-9 px-2.5 rounded-xl text-xs"
                >
                  Clear
                </Button>
              )}
            </div>
          </div>
        );
      })()}

      {/* INZAN Brandbook Command Header + Calm Inline Telemetry */}
      <div className="rounded-2xl border border-border/70 bg-card/70 overflow-hidden">
        <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <p className="inzan-eyebrow text-muted-foreground">
              [ INZAN ATHLETICS · SMART LOCKERS ]
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="inzan-display text-xl sm:text-2xl text-foreground">
                Locker Control
              </h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-muted/40 px-3 py-1 text-xs font-mono font-semibold text-foreground/90">
                <span
                  className={`h-2 w-2 rounded-full ${
                    overview?.status?.connected !== false ? 'bg-emerald-500' : 'bg-rose-500'
                  }`}
                />
                {stats.online}/{stats.total} Online
                <span className="text-muted-foreground">·</span>
                <span className="text-muted-foreground">{overview?.lockerExpiryHours || 3}h Expiry</span>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="outline"
              onClick={() => loadOverview(false)}
              disabled={refreshing}
              className="h-11 px-4 rounded-xl text-sm font-bold gap-2 border-border/80"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
              Sync
            </Button>
            <Button
              variant="outline"
              onClick={() => setShowRoomQrModal(true)}
              className="h-11 px-4 rounded-xl text-sm font-bold gap-2 border-border/80"
            >
              <QrCode className="h-4 w-4" />
              Room QR
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="outline"
                    className="h-11 px-4 rounded-xl text-sm font-bold gap-2 border-border/80"
                  />
                }
              >
                <SlidersHorizontal className="h-4 w-4" />
                Hardware &amp; Tools
                {ongoingHealthAlerts && (
                  <span className="h-2 w-2 rounded-full bg-amber-500 ml-0.5" />
                )}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuItem
                  onClick={() => setSubTab(subTab === 'quick-register' ? 'lockers' : 'quick-register')}
                  className="text-xs font-semibold gap-2 cursor-pointer"
                >
                  <Zap className="h-3.5 w-3.5 text-muted-foreground" />
                  Quick Register (Classic Kiosk)
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => { setShowHardwareAdminTabs(true); setSubTab('controllers'); }}
                  className="text-xs font-medium gap-2 cursor-pointer"
                >
                  <Cpu className="h-3.5 w-3.5 text-muted-foreground" />
                  Controllers ({overview?.controllers?.length || 6})
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => { setShowHardwareAdminTabs(true); setSubTab('readers'); }}
                  className="text-xs font-medium gap-2 cursor-pointer"
                >
                  <Radio className="h-3.5 w-3.5 text-muted-foreground" />
                  RFID Readers ({overview?.readers?.length || 0})
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => { setShowHardwareAdminTabs(true); setSubTab('groups'); }}
                  className="text-xs font-medium gap-2 cursor-pointer"
                >
                  <Layers className="h-3.5 w-3.5 text-muted-foreground" />
                  Groups (Men &amp; Women)
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => { setShowHardwareAdminTabs(true); setSubTab('settings'); }}
                  className="text-xs font-medium gap-2 cursor-pointer"
                >
                  <Activity className="h-3.5 w-3.5 text-muted-foreground" />
                  <span className="flex-1">Heartbeat &amp; Settings</span>
                  {ongoingHealthAlerts && (
                    <span className="text-[10px] font-mono text-amber-500">
                      {frontdeskLogs?.windowSummary?.counts?.ongoing || '!'}
                    </span>
                  )}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => handleBulkResetRelays()}
                  disabled={actionBusy === 'bulk-reset-relays'}
                  className="text-xs font-medium gap-2 cursor-pointer"
                >
                  <PowerOff className="h-3.5 w-3.5 text-muted-foreground" />
                  {actionBusy === 'bulk-reset-relays' ? 'Resetting Relays...' : 'Reset All Relays (OFF)'}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={handleBulkUnlockAll}
                  disabled={actionBusy === 'bulk-unlock-all' || isFrontdeskMode}
                  className="text-xs font-medium gap-2 text-rose-500 focus:text-rose-500 cursor-pointer"
                >
                  <Unlock className="h-3.5 w-3.5" />
                  Unlock All Online
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* 4 Blocky Brandbook KPI Cards (Member Profile Gold Standard) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 border-t border-border/60 p-3.5 sm:p-4 bg-muted/10">
          <button
            type="button"
            onClick={() => { setDeskView('all'); setGenderRoomTab('split'); setStatusFilter('available'); }}
            className="rounded-2xl border border-border/80 bg-card hover:border-foreground/40 p-4 text-left transition-colors cursor-pointer space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inzan-eyebrow text-muted-foreground">[ AVAILABLE ]</span>
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 shrink-0" />
            </div>
            <p className="inzan-kpi-value text-foreground">
              {areaCounts.totalAvailable ?? stats.available}
            </p>
            <p className="text-xs text-muted-foreground">Ready to assign now</p>
          </button>

          <button
            type="button"
            onClick={() => { setDeskView('assigned'); setStatusFilter('all'); }}
            className="rounded-2xl border border-border/80 bg-card hover:border-foreground/40 p-4 text-left transition-colors cursor-pointer space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inzan-eyebrow text-muted-foreground">[ ASSIGNED ]</span>
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500 shrink-0" />
            </div>
            <p className="inzan-kpi-value text-foreground">{stats.occupied}</p>
            <p className="text-xs text-muted-foreground">Tap to view &amp; release</p>
          </button>

          <button
            type="button"
            onClick={() => { setDeskView('all'); setGenderRoomTab('male'); setStatusFilter('all'); }}
            className="rounded-2xl border border-border/80 bg-card hover:border-foreground/40 p-4 text-left transition-colors cursor-pointer space-y-1.5"
          >
            <span className="inzan-eyebrow text-muted-foreground block">[ MEN&apos;S ROOM (M) ]</span>
            <p className="inzan-kpi-value text-foreground">
              {areaCounts.menAvailable ?? stats.maleAvailable}
            </p>
            <p className="text-xs text-muted-foreground">Free of {stats.maleTotal} active</p>
          </button>

          <button
            type="button"
            onClick={() => { setDeskView('all'); setGenderRoomTab('female'); setStatusFilter('all'); }}
            className="rounded-2xl border border-border/80 bg-card hover:border-foreground/40 p-4 text-left transition-colors cursor-pointer space-y-1.5"
          >
            <span className="inzan-eyebrow text-muted-foreground block">[ WOMEN&apos;S ROOM (F) ]</span>
            <p className="inzan-kpi-value text-foreground">
              {areaCounts.womenAvailable ?? stats.femaleAvailable}
            </p>
            <p className="text-xs text-muted-foreground">Free of {stats.femaleTotal} active</p>
          </button>
        </div>
      </div>

      {/* Breadcrumb bar when inside a secondary hardware/tools view */}
      {subTab !== 'lockers' && (
        <div className="flex items-center justify-between gap-2 pb-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setSubTab('lockers')}
            className="h-8 px-2.5 text-xs font-semibold gap-1.5 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Locker Map
          </Button>
          <span className="text-[10px] font-mono uppercase tracking-[0.16em] text-muted-foreground">
            {subTab === 'quick-register'
              ? 'Quick Register (RFID & PIN)'
              : subTab === 'controllers'
              ? 'Controllers'
              : subTab === 'readers'
              ? 'RFID Readers'
              : subTab === 'groups'
              ? 'Locker Groups'
              : 'Heartbeat & Settings'}
          </span>
        </div>
      )}

      {/* =====================================================================
          SUB-TAB 1: 3-VIEW GRANDMA-PROOF DESK (QUICK DESK / ASSIGNED / ALL)
      ===================================================================== */}
      {subTab === 'lockers' && (
        <div className="space-y-5">
          {/* Calm 3-View Desk Switcher (Tucks 84-card map away by default) */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-2xl border border-border/80 bg-muted/40 p-1.5">
              <button
                type="button"
                onClick={() => setDeskView('quick')}
                className={`h-11 px-5 rounded-xl text-sm font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-2 ${
                  deskView === 'quick'
                    ? 'bg-foreground text-background shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Zap className="h-4 w-4" />
                Quick Desk
              </button>
              <button
                type="button"
                onClick={() => setDeskView('assigned')}
                className={`h-11 px-5 rounded-xl text-sm font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-2 ${
                  deskView === 'assigned'
                    ? 'bg-foreground text-background shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <UserCheck className="h-4 w-4" />
                Assigned <span className="font-mono text-xs opacity-75">{stats.occupied}</span>
              </button>
              <button
                type="button"
                onClick={() => setDeskView('all')}
                className={`h-11 px-5 rounded-xl text-sm font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-2 ${
                  deskView === 'all'
                    ? 'bg-foreground text-background shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Layers className="h-4 w-4" />
                All Lockers <span className="font-mono text-xs opacity-75">{stats.total}</span>
              </button>
            </div>

            {deskView === 'all' && (
              <Button
                type="button"
                variant={showSpareLockers ? 'default' : 'outline'}
                onClick={() => setShowSpareLockers((v) => !v)}
                className="h-11 px-4 rounded-xl text-xs font-bold gap-2"
              >
                <Wrench className="h-3.5 w-3.5" />
                {showSpareLockers ? 'Hide Spare / Relay' : `Show Spare / Relay (${stats.spareHiddenCount})`}
              </Button>
            )}
          </div>

          {/* ═══ VIEW 1: QUICK DESK (DEFAULT — 2-COLUMN BENTO, ZERO 84-CARD WALL) ═══ */}
          {deskView === 'quick' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                {/* LEFT COLUMN: Scan Card + Giant Room Walk-In Buttons */}
                <div className="lg:col-span-7 rounded-2xl border-2 border-border/80 bg-card p-5 sm:p-6 space-y-5 flex flex-col justify-between">
                  <div className="space-y-4">
                    <div>
                      <p className="inzan-eyebrow text-muted-foreground">[ 1 · SCAN CARD OR FIND MEMBER ]</p>
                      <h2 className="text-lg sm:text-xl font-extrabold text-foreground mt-1">
                        Tap a wristband to check or release
                      </h2>
                    </div>

                    <form onSubmit={handleSmartScanSubmit} className="flex flex-col sm:flex-row gap-2.5">
                      <div className="relative flex-1">
                        <Radio className="h-5 w-5 text-muted-foreground absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <Input
                          ref={smartScanInputRef}
                          value={smartScanValue}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSmartScanValue(val);
                            const k = classifyLockerScanInput(val);
                            if (k === 'rfid') {
                              setSearchQuery('');
                            } else {
                              setSearchQuery(val);
                            }
                          }}
                          placeholder="Tap RFID card, or type #ID, Name, or Locker (M12)..."
                          className="h-14 pl-12 pr-10 text-base font-semibold rounded-2xl border-2 border-border bg-background focus-visible:border-foreground"
                        />
                        {smartScanValue && (
                          <button
                            type="button"
                            onClick={() => {
                              setSmartScanValue('');
                              setSearchQuery('');
                              smartScanInputRef.current?.focus();
                            }}
                            className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
                            title="Clear"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                      <Button
                        type="submit"
                        className="h-14 px-7 rounded-2xl text-sm font-extrabold bg-foreground text-background hover:opacity-90 gap-2 shrink-0"
                      >
                        <Search className="h-4 w-4" />
                        Check
                      </Button>
                    </form>

                    {/* Live Member Matches directly inside the left bento card */}
                    {!scannedCardState && smartScanMatches.length > 0 && (
                      <div className="rounded-2xl border border-border bg-muted/20 divide-y divide-border/60 overflow-hidden">
                        {smartScanMatches.map((member) => {
                          const memberLocker = activeLockers.find(
                            (l) => isLockerOccupied(l) && String(l.crmClientId || '') === String(member.id)
                          );
                          const isFemale =
                            String(member.gender || '').toLowerCase().startsWith('f') ||
                            String(member.gender || '').toLowerCase() === 'women';
                          return (
                            <div
                              key={member.id}
                              className="p-3 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-muted/40 transition-colors"
                            >
                              <div className="min-w-0">
                                <p className="text-sm font-extrabold text-foreground truncate">
                                  {member.name}
                                  {member.memberId && (
                                    <span className="ml-2 font-mono text-xs font-semibold text-muted-foreground">
                                      #{member.memberId}
                                    </span>
                                  )}
                                  {memberLocker && (
                                    <Badge variant="outline" className="ml-2 text-[10px] font-mono border-amber-500/40 text-amber-500">
                                      Locker {memberLocker.name}
                                    </Badge>
                                  )}
                                </p>
                                <p className="text-xs text-muted-foreground truncate">
                                  {member.phone || 'No phone'} · {isFemale ? "Women's (F)" : "Men's (M)"}
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                {memberLocker ? (
                                  <>
                                    <Button
                                      type="button"
                                      disabled={actionBusy === `cmd-${memberLocker.id}-openlock`}
                                      onClick={() => handleLockerCommand(memberLocker, 'openlock')}
                                      className="h-11 px-4 rounded-xl text-xs font-extrabold bg-foreground text-background hover:opacity-90 gap-1.5"
                                    >
                                      <Unlock className="h-3.5 w-3.5" /> Open {memberLocker.name}
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      disabled={actionBusy === `unassign-${memberLocker.id}`}
                                      onClick={() => handleUnassign(memberLocker)}
                                      className="h-11 px-4 rounded-xl text-xs font-extrabold border-rose-500/40 text-rose-500 hover:bg-rose-500 hover:text-white"
                                    >
                                      Unassign
                                    </Button>
                                  </>
                                ) : (
                                  <>
                                    <Button
                                      type="button"
                                      disabled={actionBusy === `one-tap-${member.id}-${isFemale ? 41 : 40}`}
                                      onClick={() => handleOneTapRoomPin(isFemale ? 41 : 40, member)}
                                      className="h-11 px-4 rounded-xl text-xs font-extrabold bg-foreground text-background hover:opacity-90 gap-1.5"
                                    >
                                      <Zap className="h-3.5 w-3.5" />
                                      {isFemale ? "Assign Women's (F)" : "Assign Men's (M)"}
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      disabled={actionBusy === `one-tap-${member.id}-${isFemale ? 40 : 41}`}
                                      onClick={() => handleOneTapRoomPin(isFemale ? 40 : 41, member)}
                                      className="h-11 px-3 rounded-xl text-xs font-bold"
                                    >
                                      {isFemale ? "Men's" : "Women's"}
                                    </Button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Giant 1-Tap Walk-In Room Buttons */}
                  <div className="space-y-2.5 pt-2 border-t border-border/60">
                    <p className="inzan-eyebrow text-muted-foreground">[ 2 · OR 1-TAP WALK-IN LOCKER (PIN) ]</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button
                        type="button"
                        disabled={actionBusy === 'one-tap-walkin-40'}
                        onClick={() => handleOneTapRoomPin(40)}
                        className="min-h-[96px] rounded-2xl bg-foreground text-background hover:opacity-90 active:scale-[0.98] transition-all p-5 text-left flex flex-col justify-between cursor-pointer disabled:opacity-60"
                      >
                        <div className="flex items-center justify-between w-full">
                          <span className="font-mono text-xs font-bold uppercase tracking-[0.14em] opacity-75">
                            ROOM M
                          </span>
                          <Zap className="h-5 w-5 opacity-90" />
                        </div>
                        <div>
                          <p className="text-lg font-black leading-tight">
                            {actionBusy === 'one-tap-walkin-40' ? 'Assigning...' : "MEN'S LOCKER (M)"}
                          </p>
                          <p className="text-xs opacity-75 mt-0.5 font-mono">
                            {areaCounts.menAvailable ?? stats.maleAvailable} free now
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={actionBusy === 'one-tap-walkin-41'}
                        onClick={() => handleOneTapRoomPin(41)}
                        className="min-h-[96px] rounded-2xl border-2 border-foreground/30 bg-background text-foreground hover:bg-foreground hover:text-background active:scale-[0.98] transition-all p-5 text-left flex flex-col justify-between cursor-pointer disabled:opacity-60 group"
                      >
                        <div className="flex items-center justify-between w-full">
                          <span className="font-mono text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground group-hover:text-background/75">
                            ROOM F
                          </span>
                          <Zap className="h-5 w-5" />
                        </div>
                        <div>
                          <p className="text-lg font-black leading-tight">
                            {actionBusy === 'one-tap-walkin-41' ? 'Assigning...' : "WOMEN'S LOCKER (F)"}
                          </p>
                          <p className="text-xs text-muted-foreground group-hover:text-background/75 mt-0.5 font-mono">
                            {areaCounts.womenAvailable ?? stats.femaleAvailable} free now
                          </p>
                        </div>
                      </button>
                    </div>
                  </div>
                </div>

                {/* RIGHT COLUMN: Assignment Result / Scanned Card / Idle Room QR */}
                <div className="lg:col-span-5 rounded-2xl border-2 border-border/80 bg-card p-5 sm:p-6 flex flex-col justify-between gap-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="inzan-eyebrow text-muted-foreground">[ CARD &amp; LOCKER RESULT ]</p>
                    {(scannedCardState || lastAllocation) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setScannedCardState(null);
                          setLastAllocation(null);
                          setSmartScanClientId('');
                          setSmartScanMemberSearch('');
                          smartScanInputRef.current?.focus();
                        }}
                        className="h-8 px-2.5 text-xs font-semibold"
                      >
                        Clear
                      </Button>
                    )}
                  </div>

                  {scannedCardState ? (
                    <div
                      className={`flex-1 rounded-2xl border-2 p-5 flex flex-col justify-between gap-4 ${
                        scannedCardState.available
                          ? 'border-emerald-500/40 bg-emerald-500/5'
                          : 'border-amber-500/50 bg-amber-500/5'
                      }`}
                    >
                      <div className="space-y-2">
                        <Badge
                          variant="outline"
                          className={`text-[11px] font-mono font-bold uppercase ${
                            scannedCardState.available
                              ? 'border-emerald-500/50 text-emerald-600 dark:text-emerald-400'
                              : 'border-amber-500/50 text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {scannedCardState.checking
                            ? 'Checking Hardware...'
                            : scannedCardState.available
                            ? 'Card Ready · Free'
                            : 'Card Assigned'}
                        </Badge>
                        <p className="font-mono text-xs text-muted-foreground">
                          UID: <strong className="text-foreground">{scannedCardState.uid}</strong>
                        </p>

                        {scannedCardState.available ? (
                          <>
                            <p className="text-2xl font-black text-foreground leading-tight pt-1">
                              Ready to assign
                            </p>
                            <p className="text-xs text-muted-foreground">
                              Pick a room below to assign this wristband in 1 click.
                            </p>
                            <div className="pt-2 space-y-2">
                              <Input
                                value={smartScanMemberSearch}
                                onChange={(e) => {
                                  setSmartScanMemberSearch(e.target.value);
                                  if (!e.target.value.trim()) setSmartScanClientId('');
                                }}
                                placeholder="Optional: Link to member..."
                                className="h-11 text-sm rounded-xl bg-background"
                              />
                              {smartScanClientId && (
                                <Badge className="h-8 px-3 rounded-xl text-xs font-bold bg-foreground text-background gap-1.5">
                                  <UserCheck className="h-3.5 w-3.5" />
                                  {clients.find((c) => c.id === smartScanClientId)?.name || 'Linked Member'}
                                  <button
                                    type="button"
                                    onClick={() => { setSmartScanClientId(''); setSmartScanMemberSearch(''); }}
                                    className="ml-1 cursor-pointer"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                </Badge>
                              )}
                              {smartCardMemberMatches.length > 0 && !smartScanClientId && (
                                <div className="flex flex-wrap gap-1.5">
                                  {smartCardMemberMatches.map((c) => (
                                    <button
                                      key={c.id}
                                      type="button"
                                      onClick={() => {
                                        setSmartScanClientId(c.id);
                                        setSmartScanMemberSearch(`${c.name}${c.memberId ? ` (#${c.memberId})` : ''}`);
                                      }}
                                      className="px-3 py-1.5 rounded-xl border border-border bg-background hover:border-foreground text-xs font-bold cursor-pointer"
                                    >
                                      {c.name}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </>
                        ) : (
                          <>
                            <p className="font-mono text-4xl font-black tracking-tight text-foreground pt-1">
                              {scannedCardState.assignedLockerName || 'Assigned Locker'}
                            </p>
                            {scannedCardState.assignedToName && (
                              <p className="text-base font-bold text-foreground">
                                {scannedCardState.assignedToName}
                              </p>
                            )}
                            <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-muted-foreground">
                              {scannedCardState.pin && (
                                <span>PIN: <strong className="text-foreground">{scannedCardState.pin}</strong></span>
                              )}
                              {scannedCardState.validUntil && (
                                <span>Expires {new Date(scannedCardState.validUntil).toLocaleTimeString()}</span>
                              )}
                            </div>
                          </>
                        )}
                        {scannedCardState.error && (
                          <p className="text-[11px] text-amber-500 font-medium">{scannedCardState.error}</p>
                        )}
                      </div>

                      {scannedCardState.available ? (
                        <div className="grid grid-cols-2 gap-2.5">
                          <Button
                            type="button"
                            disabled={actionBusy === 'smart-card-assign-40'}
                            onClick={() => handleDirectCardAssign(40)}
                            className="h-12 rounded-2xl text-sm font-extrabold bg-foreground text-background hover:opacity-90"
                          >
                            {actionBusy === 'smart-card-assign-40' ? '...' : "Men's (M)"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={actionBusy === 'smart-card-assign-41'}
                            onClick={() => handleDirectCardAssign(41)}
                            className="h-12 rounded-2xl text-sm font-extrabold border-2 border-foreground/30 hover:bg-foreground hover:text-background"
                          >
                            {actionBusy === 'smart-card-assign-41' ? '...' : "Women's (F)"}
                          </Button>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <Button
                            type="button"
                            disabled={actionBusy === 'smart-card-unassign'}
                            onClick={handleDirectCardUnassign}
                            className="w-full h-12 rounded-2xl text-sm font-extrabold bg-rose-600 hover:bg-rose-700 text-white gap-2"
                          >
                            <X className="h-4 w-4" />
                            {actionBusy === 'smart-card-unassign' ? 'Unassigning...' : 'Unassign & Release Card'}
                          </Button>
                          {scannedCardState.assignedLocker && (
                            <div className="grid grid-cols-2 gap-2">
                              <Button
                                type="button"
                                disabled={actionBusy === `cmd-${scannedCardState.assignedLocker.id}-openlock`}
                                onClick={() => handleLockerCommand(scannedCardState.assignedLocker!, 'openlock')}
                                className="h-11 rounded-xl text-xs font-extrabold bg-foreground text-background hover:opacity-90 gap-1.5"
                              >
                                <Unlock className="h-3.5 w-3.5" /> Open {scannedCardState.assignedLocker.name}
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                disabled={actionBusy === `ext-${scannedCardState.assignedLocker.id}`}
                                onClick={() => handleExtendExpiry(scannedCardState.assignedLocker!, 3)}
                                className="h-11 rounded-xl text-xs font-bold gap-1.5"
                              >
                                <Clock className="h-3.5 w-3.5" /> +3 Hours
                              </Button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : lastAllocation ? (
                    <div className="flex-1 rounded-2xl border-2 border-foreground/30 bg-muted/25 p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-3">
                        <div className="inline-flex px-4 py-2 rounded-2xl bg-foreground text-background font-mono text-3xl font-black tracking-tight">
                          {lastAllocation.lockerName}
                        </div>
                        <div>
                          <p className="text-lg font-extrabold text-foreground">{lastAllocation.memberName}</p>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            {lastAllocation.groupName}
                            {lastAllocation.expiresAt
                              ? ` · Until ${new Date(lastAllocation.expiresAt).toLocaleTimeString()}`
                              : ''}
                          </p>
                        </div>
                        {lastAllocation.pin && (
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(lastAllocation.pin || '');
                              toast.success(`Copied PIN ${lastAllocation.pin}`);
                            }}
                            className="inline-flex items-center gap-2 text-foreground font-mono text-lg font-black tracking-widest bg-background border border-border px-4 py-2.5 rounded-xl hover:border-foreground cursor-pointer"
                          >
                            <Key className="h-4 w-4 text-muted-foreground" />
                            {lastAllocation.pin}
                            <Copy className="h-3.5 w-3.5 text-muted-foreground" />
                          </button>
                        )}
                      </div>
                      {lastAllocation.lockerId && (() => {
                        const lk = activeLockers.find((l) => l.id === lastAllocation.lockerId);
                        return lk ? (
                          <Button
                            type="button"
                            onClick={() => handleLockerCommand(lk, 'openlock')}
                            className="w-full h-12 rounded-2xl text-sm font-extrabold bg-foreground text-background hover:opacity-90 gap-2"
                          >
                            <Unlock className="h-4 w-4" /> Open {lk.name} Again
                          </Button>
                        ) : null;
                      })()}
                    </div>
                  ) : (
                    <div className="flex-1 rounded-2xl border border-dashed border-border/80 bg-muted/15 p-5 flex flex-col items-center justify-center text-center gap-4">
                      <div className="bg-white p-2.5 rounded-xl border border-border/60 shadow-xs">
                        <QRCodeSVG value={unlockGuestUrl} size={108} level="M" />
                      </div>
                      <div className="space-y-1 max-w-xs">
                        <p className="text-sm font-extrabold text-foreground">
                          Waiting for card scan or walk-in
                        </p>
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          Guests can scan this QR inside the locker room to unlock with their PIN on cellular.
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* CALM CURRENTLY ASSIGNED STRIP (Max 6 rows — no wall of 84 boxes) */}
              <div className="rounded-2xl border border-border/80 bg-card overflow-hidden">
                <div className="px-5 py-4 border-b border-border/60 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="inzan-eyebrow text-muted-foreground">[ CURRENTLY ASSIGNED · {occupiedLockers.length} ]</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Quick open or release active lockers without opening the full room map.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setDeskView('assigned')}
                      className="h-10 px-4 rounded-xl text-xs font-bold"
                    >
                      View All Assigned ({occupiedLockers.length})
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setDeskView('all')}
                      className="h-10 px-4 rounded-xl text-xs font-bold text-muted-foreground hover:text-foreground"
                    >
                      Open Full Map
                    </Button>
                  </div>
                </div>

                {occupiedLockers.length === 0 ? (
                  <div className="p-8 text-center text-sm text-muted-foreground">
                    No lockers are currently assigned. Every room locker is ready to use.
                  </div>
                ) : (
                  <div className="divide-y divide-border/60">
                    {occupiedLockers.slice(0, 6).map((locker) => {
                      const matched = locker.crmClientId ? clientByIdMap.get(String(locker.crmClientId)) : undefined;
                      const occName =
                        matched?.name ||
                        locker.crmClientName ||
                        (locker.occupant
                          ? `${locker.occupant.first_name || ''} ${locker.occupant.last_name || ''}`.trim() || locker.occupant.username
                          : 'Assigned Member');
                      const timeRem = formatLockerTimeRemaining(locker.occupant?.valid_until);
                      return (
                        <div
                          key={locker.id}
                          onClick={() => handleCardSelect(locker, matched, occName)}
                          className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-muted/30 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <span className="font-mono text-lg font-black text-foreground bg-muted/60 border border-border/70 px-3 py-1.5 rounded-xl min-w-[64px] text-center shrink-0">
                              {locker.name}
                            </span>
                            <div className="min-w-0">
                              <p className="text-sm font-extrabold text-foreground truncate">{occName}</p>
                              <p className="text-xs text-muted-foreground font-mono">
                                {isLockerFemale(locker) ? "Women's" : "Men's"}
                                {locker.crmPin ? ` · PIN ${locker.crmPin}` : ''}
                                {timeRem ? ` · ${timeRem.expired ? 'Expired' : timeRem.text}` : ''}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                            <Button
                              type="button"
                              disabled={actionBusy === `cmd-${locker.id}-openlock`}
                              onClick={() => handleLockerCommand(locker, 'openlock')}
                              className="h-10 px-4 rounded-xl text-xs font-extrabold bg-foreground text-background hover:opacity-90 gap-1.5"
                            >
                              <Unlock className="h-3.5 w-3.5" /> Open
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              disabled={actionBusy === `unassign-${locker.id}`}
                              onClick={() => handleUnassign(locker)}
                              className="h-10 px-4 rounded-xl text-xs font-extrabold border-rose-500/40 text-rose-500 hover:bg-rose-500 hover:text-white"
                            >
                              Unassign
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ═══ VIEW 2: ASSIGNED LOCKERS ONLY ═══ */}
          {deskView === 'assigned' && (
            <div className="space-y-4 rounded-2xl border border-border/80 bg-card p-4 sm:p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border/60 pb-3.5">
                <div>
                  <p className="inzan-eyebrow text-muted-foreground">[ ACTIVE ASSIGNMENTS ]</p>
                  <h2 className="text-lg font-extrabold text-foreground mt-0.5">
                    {filteredLockers.length} Assigned Locker{filteredLockers.length === 1 ? '' : 's'}
                  </h2>
                </div>
                <div className="relative w-full sm:w-72">
                  <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter assigned locker or member..."
                    className="h-11 pl-9 rounded-xl bg-background"
                  />
                </div>
              </div>

              {filteredLockers.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                  {filteredLockers.map(renderLockerCard)}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground py-12 text-center">
                  No occupied lockers match your search.
                </p>
              )}
            </div>
          )}

          {/* ═══ VIEW 3: FULL LOCKER MAP (TUCKED AWAY HERE) ═══ */}
          {deskView === 'all' && (
          <div className="space-y-4">
          <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-2xl border border-border/70 bg-muted/40 p-1 w-fit max-w-full">
              <button
                type="button"
                onClick={() => setGenderRoomTab('male')}
                className={`h-11 px-4 rounded-xl text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                  genderRoomTab === 'male'
                    ? 'bg-foreground text-background shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Men <span className="ml-1 opacity-70 font-mono text-xs">{stats.maleTotal}</span>
              </button>
              <button
                type="button"
                onClick={() => setGenderRoomTab('female')}
                className={`h-11 px-4 rounded-xl text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                  genderRoomTab === 'female'
                    ? 'bg-foreground text-background shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Women <span className="ml-1 opacity-70 font-mono text-xs">{stats.femaleTotal}</span>
              </button>
              <button
                type="button"
                onClick={() => setGenderRoomTab('split')}
                className={`h-11 px-4 rounded-xl text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                  genderRoomTab === 'split'
                    ? 'bg-foreground text-background shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Both Rooms <span className="ml-1 opacity-70 font-mono text-xs">{stats.total}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-56">
                <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search locker..."
                  className="h-10 pl-9 rounded-xl bg-background text-xs"
                />
              </div>
              <div className="inline-flex flex-wrap items-center gap-1 rounded-2xl border border-border/70 bg-muted/30 p-1 w-fit">
                {(['all', 'available', 'occupied', 'maintenance'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`h-9 px-3 rounded-xl text-xs font-bold transition-colors cursor-pointer capitalize whitespace-nowrap ${
                      statusFilter === st
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {st === 'occupied' ? 'Assigned' : st === 'maintenance' ? 'Maint.' : st}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* SECTION 1: MEN'S LOCKER ROOM */}
          {(genderRoomTab === 'split' || genderRoomTab === 'male') && (
            <div className="space-y-4 rounded-2xl border border-border/70 bg-card/40 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3.5">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-xl bg-foreground text-background flex items-center justify-center font-mono font-bold text-sm shrink-0">
                    M
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-foreground tracking-tight">
                      Men&apos;s Locker Room
                    </h2>
                    <p className="text-xs text-muted-foreground font-mono">
                      {maleFilteredLockers.length} lockers
                      {areaCounts.menAvailable !== null ? ` · ${areaCounts.menAvailable} available` : ''}
                    </p>
                  </div>
                </div>
                {!isFrontdeskMode && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleGroupBulkOp(40, "Men's", 'unlock')}
                    disabled={actionBusy === 'group-40-unlock'}
                    className="h-8 text-xs font-semibold rounded-xl border-border/80"
                  >
                    <Unlock className="h-3.5 w-3.5 mr-1.5" /> Unlock Room
                  </Button>
                )}
              </div>

              {maleFilteredLockers.length > 0 ? (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-2.5 sm:gap-3">
                    {(showAllCards || searchQuery.trim() || statusFilter === 'occupied'
                      ? maleFilteredLockers
                      : maleFilteredLockers.slice(0, 72)
                    ).map(renderLockerCard)}
                  </div>
                  {!showAllCards && !searchQuery.trim() && statusFilter !== 'occupied' && maleFilteredLockers.length > 72 && (
                    <div className="pt-2 flex justify-center">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setShowAllCards(true)}
                        className="rounded-xl font-semibold text-xs"
                      >
                        Show All {maleFilteredLockers.length} Lockers
                      </Button>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs text-muted-foreground italic py-8 text-center">
                  No Men&apos;s lockers match the current filter.
                </p>
              )}
            </div>
          )}

          {/* SECTION 2: WOMEN'S LOCKER ROOM */}
          {(genderRoomTab === 'split' || genderRoomTab === 'female') && (
            <div className="space-y-4 rounded-2xl border border-border/70 bg-card/40 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3.5">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-xl bg-foreground text-background flex items-center justify-center font-mono font-bold text-sm shrink-0">
                    F
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-foreground tracking-tight">
                      Women&apos;s Locker Room
                    </h2>
                    <p className="text-xs text-muted-foreground font-mono">
                      {femaleFilteredLockers.length} lockers
                      {areaCounts.womenAvailable !== null ? ` · ${areaCounts.womenAvailable} available` : ''}
                    </p>
                  </div>
                </div>
                {!isFrontdeskMode && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleGroupBulkOp(41, "Women's", 'unlock')}
                    disabled={actionBusy === 'group-41-unlock'}
                    className="h-8 text-xs font-semibold rounded-xl border-border/80"
                  >
                    <Unlock className="h-3.5 w-3.5 mr-1.5" /> Unlock Room
                  </Button>
                )}
              </div>

              {femaleFilteredLockers.length > 0 ? (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-2.5 sm:gap-3">
                    {(showAllCards || searchQuery.trim() || statusFilter === 'occupied'
                      ? femaleFilteredLockers
                      : femaleFilteredLockers.slice(0, 72)
                    ).map(renderLockerCard)}
                  </div>
                  {!showAllCards && !searchQuery.trim() && statusFilter !== 'occupied' && femaleFilteredLockers.length > 72 && (
                    <div className="pt-2 flex justify-center">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setShowAllCards(true)}
                        className="rounded-xl font-semibold text-xs"
                      >
                        Show All {femaleFilteredLockers.length} Lockers
                      </Button>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs text-muted-foreground italic py-8 text-center">
                  No Women&apos;s lockers match the current filter.
                </p>
              )}
            </div>
          )}
          </div>
          )}

          {/* Slide-Over Locker Detail & Member Assignment Drawer */}
          {selectedLocker && (
            <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex justify-end">
              <div className="w-full max-w-md bg-card dark:bg-zinc-950 border-l border-border dark:border-zinc-800 h-full overflow-y-auto p-5 space-y-5 animate-in slide-in-from-right duration-200">
                <div className="flex items-start justify-between border-b border-border dark:border-zinc-800 pb-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-2xl font-bold font-mono tracking-tight text-foreground">{selectedLocker.name}</h2>
                      <Badge variant="outline" className="text-[10px] font-mono uppercase tracking-wider border-border/80">
                        {isLockerFemale(selectedLocker) ? "Women's (F)" : "Men's (M)"}
                      </Badge>
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            isHardwareLockerOnline(selectedLocker) ? 'bg-emerald-500' : 'bg-zinc-500'
                          }`}
                        />
                        {isHardwareLockerOnline(selectedLocker) ? 'Online' : 'Offline'}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Hardware ID: {selectedLocker.locker_id || `#${selectedLocker.id}`}
                      {selectedLocker.location ? ` • Board ${selectedLocker.location}` : ''} • Channel{' '}
                      {selectedLocker.channel ?? 'N/A'} • Protocol: {selectedLocker.protocol || 'aywana'}
                    </p>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => {
                      setSelectedLockerId(null);
                      setDrawerPin(null);
                    }}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>

                {/* Direct Hardware Controls */}
                <div className="space-y-2">
                  <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    1-Click Door Control
                  </Label>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      onClick={() => handleLockerCommand(selectedLocker, 'openlock')}
                      disabled={
                        actionBusy === `cmd-${selectedLocker.id}-openlock` ||
                        (isFrontdeskMode && !isLockerOccupied(selectedLocker))
                      }
                      className="font-extrabold text-sm h-12 rounded-2xl bg-foreground text-background hover:opacity-90"
                    >
                      <Unlock className="h-4 w-4 mr-1.5" /> Open Now
                    </Button>
                    {selectedLocker.status === 'maintenance' ? (
                      <Button
                        variant="outline"
                        onClick={() => handleLockerCommand(selectedLocker, 'normal')}
                        className="font-bold text-sm h-12 rounded-2xl border-border/80"
                      >
                        <CheckCircle2 className="h-4 w-4 mr-1.5 text-emerald-500" /> Restore
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        onClick={() => handleLockerCommand(selectedLocker, 'maintenance')}
                        className="font-bold text-sm h-12 rounded-2xl border-border/80"
                      >
                        <Wrench className="h-4 w-4 mr-1.5 text-muted-foreground" /> Maint.
                      </Button>
                    )}
                  </div>
                  {isLockerOccupied(selectedLocker) && (
                    <Button
                      variant="destructive"
                      onClick={() => handleUnassign(selectedLocker)}
                      disabled={actionBusy === `unassign-${selectedLocker.id}`}
                      className="w-full font-extrabold text-sm h-12 rounded-2xl"
                    >
                      {actionBusy === `unassign-${selectedLocker.id}` ? 'Releasing...' : 'Unassign & Release Locker'}
                    </Button>
                  )}
                  {selectedLocker.controller_id && selectedLocker.channel && (
                    <div className="pt-2 border-t border-border/50">
                      <Button
                        variant="outline"
                        onClick={() =>
                          handleRelayAction(selectedLocker.controller_id!, selectedLocker.channel!, 'off')
                        }
                        disabled={
                          actionBusy ===
                          `relay-${selectedLocker.controller_id}-${selectedLocker.channel}-off`
                        }
                        className="w-full font-semibold text-xs h-9 rounded-xl border-amber-500/35 text-amber-500 hover:bg-amber-500/10"
                      >
                        <PowerOff className="h-3.5 w-3.5 mr-1.5" />
                        {actionBusy ===
                        `relay-${selectedLocker.controller_id}-${selectedLocker.channel}-off`
                          ? 'Resetting Relay...'
                          : `Tech Tool: Reset Relay OFF (Ch ${selectedLocker.channel})`}
                      </Button>
                    </div>
                  )}
                  {isFrontdeskMode && (
                    <div className="text-[11px] text-amber-400/90 leading-snug rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 flex items-start justify-between gap-2">
                      <span>
                        {!isLockerOccupied(selectedLocker)
                          ? 'Frontdesk mode: Assign a member below to open/PIN, and Relay OFF requires Admin + Local Bridge (or power-cycle the board for 5s).'
                          : 'Frontdesk mode: Relay OFF requires Admin credentials + Local Bridge (or power-cycle the controller board for 5s).'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setShowHardwareAdminTabs(true);
                          setSubTab('settings');
                          setSelectedLockerId(null);
                        }}
                        className="shrink-0 px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-bold text-[10px] transition-colors cursor-pointer"
                      >
                        Open Settings
                      </button>
                    </div>
                  )}
                </div>

                {/* Active Occupant Summary */}
                {isLockerOccupied(selectedLocker) && (
                  <Card className="border-border/80 bg-muted/25">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-[10px] font-mono uppercase tracking-[0.16em] text-muted-foreground flex items-center gap-1.5">
                        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                        Assigned Member
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3 text-xs">
                      <div className="space-y-1">
                        <p className="font-bold text-base text-foreground">
                          {selectedLocker.crmClientName ||
                            `${selectedLocker.occupant?.first_name || ''} ${
                              selectedLocker.occupant?.last_name || ''
                            }`.trim() ||
                            selectedLocker.occupant?.username ||
                            'Assigned Member'}
                        </p>
                        {(selectedLocker.occupant?.rfid_tag || selectedLocker.crmRfidTag) && (
                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <p className="font-mono text-[11px] text-muted-foreground truncate">
                              RFID UID:{' '}
                              <strong className="text-foreground">
                                {selectedLocker.occupant?.rfid_tag || selectedLocker.crmRfidTag}
                              </strong>
                            </p>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={actionBusy === `unreg-rfid-${selectedLocker.id}`}
                              onClick={() =>
                                handleUnassignRfidCard({
                                  uid: selectedLocker.occupant?.rfid_tag || selectedLocker.crmRfidTag || undefined,
                                  lockerId: selectedLocker.id,
                                  userId: selectedLocker.occupant?.id,
                                })
                              }
                              className="h-6 px-2 text-[10px] font-bold border-rose-500/40 text-rose-500 hover:bg-rose-500/10 shrink-0"
                            >
                              Unregister RFID
                            </Button>
                          </div>
                        )}
                        {selectedLocker.occupant?.valid_until && (
                          <p className="text-[11px] text-muted-foreground">
                            Expires:{' '}
                            <strong className="text-foreground">
                              {new Date(selectedLocker.occupant.valid_until).toLocaleString()}
                            </strong>
                          </p>
                        )}
                      </div>

                      {(drawerPin || selectedLocker.crmPin) && (
                        <div className="p-3.5 rounded-xl bg-background border border-border/80 text-center">
                          <span className="text-[10px] font-mono uppercase tracking-[0.16em] text-muted-foreground block">
                            Unlock PIN
                          </span>
                          <span className="font-mono text-2xl font-bold tracking-[0.25em] text-foreground mt-0.5 block">
                            {drawerPin || selectedLocker.crmPin}
                          </span>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleReissuePin(selectedLocker)}
                          disabled={actionBusy === `pin-${selectedLocker.id}`}
                          className="text-xs font-semibold rounded-xl"
                        >
                          <Key className="h-3.5 w-3.5 mr-1" /> Re-issue PIN
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleExtendExpiry(selectedLocker, 3)}
                          disabled={actionBusy === `ext-${selectedLocker.id}`}
                          className="text-xs font-semibold rounded-xl"
                        >
                          <Clock className="h-3.5 w-3.5 mr-1" /> Extend +3h
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )}

                {/* Assign or Reassign Locker to CRM Member */}
                <Card className="border-border dark:border-zinc-800 bg-muted/40 dark:bg-zinc-900/50">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-xs font-bold uppercase tracking-wider">
                      {isLockerOccupied(selectedLocker)
                        ? 'Change / Link to CRM Member'
                        : 'Assign Locker to CRM Member'}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="space-y-2">
                      <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                        Search &amp; Tap Member
                      </Label>
                      <Input
                        placeholder="Type #ID (e.g. 821), name, or phone..."
                        value={drawerMemberSearch}
                        onChange={(e) => {
                          setDrawerMemberSearch(e.target.value);
                          if (!e.target.value.trim()) setSelectedClientId('');
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            const top = filteredDrawerClients[0];
                            if (top) {
                              e.preventDefault();
                              setSelectedClientId(top.id);
                              setDrawerMemberSearch(`${top.name}${top.memberId ? ` (#${top.memberId})` : ''}`);
                            }
                          }
                        }}
                        className="h-11 text-sm rounded-xl bg-background dark:bg-zinc-950"
                      />
                      <div className="max-h-44 overflow-y-auto rounded-xl border border-border bg-background divide-y divide-border/50">
                        {filteredDrawerClients.slice(0, 8).map((c) => {
                          const activePick = selectedClientId === c.id;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setSelectedClientId(c.id);
                                setDrawerMemberSearch(`${c.name}${c.memberId ? ` (#${c.memberId})` : ''}`);
                              }}
                              className={`w-full px-3 py-2.5 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                activePick
                                  ? 'bg-foreground text-background font-bold'
                                  : 'hover:bg-muted/60 text-foreground'
                              }`}
                            >
                              <span className="text-xs font-bold truncate">
                                {c.name}{' '}
                                {c.memberId && (
                                  <span className={`font-mono ${activePick ? 'opacity-80' : 'text-muted-foreground'}`}>
                                    #{c.memberId}
                                  </span>
                                )}
                              </span>
                              <span className={`text-[11px] font-mono shrink-0 ${activePick ? 'opacity-80' : 'text-muted-foreground'}`}>
                                {c.phone || ''}
                              </span>
                            </button>
                          );
                        })}
                        {filteredDrawerClients.length === 0 && (
                          <p className="text-xs text-muted-foreground italic p-3 text-center">No matching members.</p>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs font-semibold">Duration (Hours)</Label>
                      <Input
                        type="number"
                        min={1}
                        max={720}
                        value={assignExpiryHours}
                        onChange={(e) => setAssignExpiryHours(Number(e.target.value) || 3)}
                        className="h-10 text-sm rounded-xl bg-card dark:bg-zinc-950"
                      />
                    </div>

                    <Button
                      onClick={handleAssignToMember}
                      disabled={actionBusy === `assign-${selectedLocker.id}`}
                      className="w-full text-sm font-extrabold h-12 rounded-2xl bg-foreground text-background hover:opacity-90"
                    >
                      <UserCheck className="h-4 w-4 mr-1.5" /> Assign &amp; Generate 6-Digit PIN
                    </Button>
                  </CardContent>
                </Card>

                {/* Access Audit Logs */}
                <div className="space-y-2">
                  <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Recent Hardware Access Logs
                  </Label>
                  {loadingLogs ? (
                    <p className="text-xs text-muted-foreground">Loading logs...</p>
                  ) : userLogs.length > 0 ? (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      {userLogs.slice(0, 12).map((log, i) => (
                        <div
                          key={i}
                          className="text-[11px] bg-muted/60 dark:bg-zinc-900/70 border border-border dark:border-zinc-800 rounded-lg px-2.5 py-1.5 flex justify-between"
                        >
                          <span className="font-semibold text-foreground">{log.action || log.event || 'Access'}</span>
                          <span className="text-muted-foreground font-mono text-[10px]">
                            {log.timestamp || log.created_at || ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground italic">No recent user access logs for this locker.</p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          SUB-TAB 2: QUICK REGISTER (FRONT DESK KIOSK — RFID & CARDLESS PIN)
      ===================================================================== */}
      {subTab === 'quick-register' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card className="border bg-card dark:bg-zinc-950/60">
            <CardHeader>
              <CardTitle className="text-base font-black flex items-center gap-2">
                <Zap className="h-4 w-4 text-primary" /> Front Desk Quick Register (RFID & Cardless PIN)
              </CardTitle>
              <CardDescription className="text-xs">
                Scan a member&apos;s RFID wristband or issue an instant 6-digit PIN in the Male (M) or Female (F)
                locker room.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Step 1: Select Group */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold uppercase tracking-wider">1. Select Locker Room (M or F)</Label>
                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    {
                      id: 40,
                      name: 'Male Lockers (M)',
                      desc:
                        areaCounts.menAvailable !== null
                          ? `${areaCounts.menAvailable} hardware assignable`
                          : 'M1 – M34',
                      color: '#3B82F6',
                    },
                    {
                      id: 41,
                      name: 'Female Lockers (F)',
                      desc:
                        areaCounts.womenAvailable !== null
                          ? `${areaCounts.womenAvailable} hardware assignable`
                          : 'F1 – F34',
                      color: '#EC4899',
                    },
                  ].map((g) => {
                    const isSelected = qrGroupId === g.id;
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => setQrGroupId(g.id)}
                        className={`p-3 rounded-xl border text-left transition-all ${
                          isSelected
                            ? 'border-primary bg-primary/15 ring-2 ring-primary/40'
                            : 'border-border dark:border-zinc-800 bg-muted/50 dark:bg-zinc-900/60 hover:border-input dark:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-black text-sm text-foreground">{g.name}</span>
                          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: g.color }} />
                        </div>
                        <p className="text-[11px] text-muted-foreground mt-1">{g.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 2: Optional CRM Member Link */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold uppercase tracking-wider">2. Select CRM Member</Label>
                <Input
                  placeholder="Type #ID (e.g. 821), name, or phone..."
                  value={qrClientSearch}
                  onChange={(e) => setQrClientSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const top = filteredQrClients[0];
                      if (top) {
                        e.preventDefault();
                        setQrClientId(top.id);
                        setQrClientSearch(`${top.name}${top.memberId ? ` (#${top.memberId})` : ''}`);
                      }
                    }
                  }}
                  className="h-8 text-xs bg-background dark:bg-zinc-900"
                />
                <select
                  value={qrClientId}
                  onChange={(e) => setQrClientId(e.target.value)}
                  className="w-full h-9 rounded-md border border-input dark:border-zinc-700 bg-background dark:bg-zinc-900 px-2.5 text-xs text-foreground"
                >
                  <option value="">-- Walk-in Guest / Auto-Create Locker User --</option>
                  {filteredQrClients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.memberId ? `(#${c.memberId})` : ''} {c.phone ? `• ${c.phone}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Step 3A: USB RFID Wristband Scan */}
              <form onSubmit={handleQuickRfidSubmit} className="space-y-2 pt-2 border-t border-border dark:border-zinc-800">
                <Label className="text-xs font-bold uppercase tracking-wider">
                  Option A: Scan USB RFID Wristband / Card
                </Label>
                <div className="flex gap-2">
                  <Input
                    ref={rfidInputRef}
                    placeholder="Focus here & tap wristband on USB reader..."
                    value={rfidInput}
                    onChange={(e) => setRfidInput(e.target.value)}
                    className="font-mono text-xs bg-muted/60 dark:bg-zinc-900"
                  />
                  <Button type="submit" disabled={actionBusy === 'qr-rfid'} className="font-bold text-xs shrink-0">
                    <Radio className="h-3.5 w-3.5 mr-1.5" /> Assign via RFID
                  </Button>
                </div>
                {rfidInput.trim() && (
                  <p className="text-[11px] font-mono text-emerald-400">
                    Converted ESP Hex UID: <strong>{convertRfidUid(rfidInput)}</strong>
                  </p>
                )}
              </form>

              {/* Step 3B: Cardless PIN Allocation */}
              <div className="space-y-2 pt-3 border-t border-border dark:border-zinc-800">
                <Label className="text-xs font-bold uppercase tracking-wider">
                  Option B: Cardless Assignment (6-Digit PIN + Phone Unlock)
                </Label>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleQuickCardlessAssign}
                  disabled={actionBusy === 'qr-cardless'}
                  className="w-full h-10 font-black text-xs border-amber-500/40 text-amber-400 hover:bg-amber-500/10"
                >
                  <Key className="h-4 w-4 mr-2" /> Assign Next Free Locker & Generate 6-Digit PIN
                </Button>
              </div>

              {/* Step 3C: Unassign / Unregister RFID Card */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleUnassignRfidCard({ uid: unassignRfidInput });
                }}
                className="space-y-2 pt-3 border-t border-border dark:border-zinc-800"
              >
                <Label className="text-xs font-bold uppercase tracking-wider text-rose-500">
                  Option C: Unassign / Unregister RFID Card
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Scan or enter a wristband/card UID to release its locker session and clear the RFID tag.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <Input
                    ref={unassignRfidInputRef}
                    placeholder="Focus here & tap wristband to unregister..."
                    value={unassignRfidInput}
                    onChange={(e) => setUnassignRfidInput(e.target.value)}
                    className="font-mono text-xs bg-muted/60 dark:bg-zinc-900"
                  />
                  <Button
                    type="submit"
                    variant="outline"
                    disabled={actionBusy === 'qr-rfid-unassign' || !unassignRfidInput.trim()}
                    className="font-bold text-xs shrink-0 border-rose-500/40 text-rose-500 hover:bg-rose-500/10"
                  >
                    <Radio className="h-3.5 w-3.5 mr-1.5" />
                    {actionBusy === 'qr-rfid-unassign' ? 'Unassigning...' : 'Unassign & Unregister Card'}
                  </Button>
                </div>
                {unassignRfidInput.trim() && (
                  <p className="text-[11px] font-mono text-rose-400">
                    Converted ESP Hex UID: <strong>{convertRfidUid(unassignRfidInput)}</strong>
                  </p>
                )}
                {unassignRfidResult && (
                  <div
                    className={`rounded-xl border px-3 py-2 text-xs ${
                      unassignRfidResult.alreadyFree
                        ? 'border-border bg-muted/40 text-muted-foreground'
                        : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-500'
                    }`}
                  >
                    {unassignRfidResult.message}
                  </div>
                )}
              </form>
            </CardContent>
          </Card>

          {/* Allocation Result / Ticket Card */}
          <Card className="border bg-card dark:bg-zinc-950/60">
            <CardHeader>
              <CardTitle className="text-base font-black flex items-center gap-2">
                <QrCode className="h-4 w-4 text-amber-400" /> Latest Locker Pass & Room QR
              </CardTitle>
              <CardDescription className="text-xs">
                Share the 6-digit PIN with the member or let them scan the Room QR code to unlock from their phone.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {lastAllocation ? (
                <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-5 text-center space-y-3">
                  <Badge className="bg-amber-500 text-black font-black uppercase text-[10px]">
                    {lastAllocation.groupName} Locker Assigned
                  </Badge>
                  <p className="text-4xl font-black font-mono text-foreground">{lastAllocation.lockerName}</p>
                  <p className="text-xs font-bold text-muted-foreground">{lastAllocation.memberName}</p>

                  {lastAllocation.pin && (
                    <div className="p-3 rounded-xl bg-card dark:bg-zinc-950 border border-amber-500/40">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400 block">
                        6-Digit Unlock PIN
                      </span>
                      <span className="font-mono text-3xl font-black tracking-widest text-white">
                        {lastAllocation.pin}
                      </span>
                    </div>
                  )}

                  {lastAllocation.rfidTag && (
                    <p className="text-xs font-mono text-emerald-400">RFID Tag: {lastAllocation.rfidTag}</p>
                  )}
                  {lastAllocation.expiresAt && (
                    <p className="text-[11px] text-muted-foreground">
                      Valid Until: {new Date(lastAllocation.expiresAt).toLocaleTimeString()}
                    </p>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-border dark:border-zinc-800 p-8 text-center text-xs text-muted-foreground">
                  Scan an RFID wristband or click &ldquo;Assign Next Free Locker&rdquo; to display the assigned locker
                  number and 6-digit PIN here.
                </div>
              )}

              <div className="rounded-xl border border-border dark:border-zinc-800 bg-muted/40 dark:bg-zinc-900/50 p-4 flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-xs font-bold text-foreground">Self-Service Phone Unlock QR</p>
                  <p className="text-[11px] text-muted-foreground">
                    Members can also open the <strong>Inzan Athletics Mobile App → Locker tab</strong> or scan this QR
                    to unlock with their 6-digit PIN.
                  </p>
                  <p className="text-[10px] font-mono text-primary break-all">{unlockGuestUrl}</p>
                </div>
                <div className="bg-white p-2 rounded-xl shrink-0">
                  <QRCodeSVG value={unlockGuestUrl} size={84} />
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* =====================================================================
          SUB-TAB 3: CONTROLLERS (ESP32 / AYWANA 16-CH RELAY BOARDS)
      ===================================================================== */}
      {subTab === 'controllers' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {(overview?.controllers || []).map((ctrl) => {
              const ctrlLockers = activeLockers.filter((l) => l.controller_id === ctrl.id);
              return (
                <Card key={ctrl.id} className="border bg-card dark:bg-zinc-950/60">
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <CardTitle className="text-sm font-black">{ctrl.name || ctrl.hostname}</CardTitle>
                          <Badge
                            variant="outline"
                            className={
                              ctrl.is_online
                                ? 'border-emerald-500/40 text-emerald-400 text-[10px]'
                                : 'border-rose-500/40 text-rose-400 text-[10px]'
                            }
                          >
                            {ctrl.is_online ? 'Online' : 'Offline'}
                          </Badge>
                          {ctrl.group && (
                            <Badge variant="outline" className="text-[10px]">
                              {ctrl.group.name}
                            </Badge>
                          )}
                        </div>
                        <CardDescription className="text-[11px] font-mono mt-0.5">
                          Host: {ctrl.hostname} • IP: {ctrl.ip_address || 'MQTT'} • {ctrl.channel_count} Channels •{' '}
                          {ctrl.protocol}
                        </CardDescription>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[10px] border-amber-500/40 text-amber-400 hover:bg-amber-500/10"
                          disabled={actionBusy === `reset-ctrl-${ctrl.id}`}
                          onClick={() =>
                            handleBulkResetRelays({
                              controllerId: ctrl.id,
                              controllerName: ctrl.name || ctrl.hostname,
                            })
                          }
                        >
                          <PowerOff className="h-3 w-3 mr-1" />
                          {actionBusy === `reset-ctrl-${ctrl.id}` ? 'Resetting...' : 'Reset All OFF'}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[10px]"
                          onClick={() => {
                            setEditingController(ctrl);
                            setCtrlName(ctrl.name || '');
                            setCtrlHostname(ctrl.hostname || '');
                            setCtrlGroupId(ctrl.group?.id ? String(ctrl.group.id) : 'auto');
                          }}
                        >
                          <Edit3 className="h-3 w-3 mr-1" /> Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[10px]"
                          onClick={() => handleSyncControllerGroup(ctrl)}
                        >
                          <RefreshCw className="h-3 w-3 mr-1" /> Sync Group
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[10px]"
                          onClick={() => {
                            setRenamingController(ctrl);
                            setRenamePrefix(ctrl.gender === 'women' ? 'F' : 'M');
                            setRenameStartNum(1);
                            setRenameStartChan(1);
                          }}
                        >
                          Rename Ch
                        </Button>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Per-Channel Relay Test ({ctrlLockers.length || ctrl.channel_count} channels)
                    </p>
                    <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                      {Array.from({ length: ctrl.channel_count || 16 }, (_, i) => i + 1).map((ch) => {
                        const mappedLocker = ctrlLockers.find((l) => l.channel === ch);
                        return (
                          <div
                            key={ch}
                            className="rounded-lg border border-border dark:border-zinc-800 bg-muted/60 dark:bg-zinc-900/70 p-1.5 text-center space-y-1"
                          >
                            <div className="text-[10px] font-mono font-bold text-foreground truncate">
                              {mappedLocker ? mappedLocker.name : `CH${ch}`}
                            </div>
                            <div className="flex gap-1">
                              <button
                                type="button"
                                onClick={() => handleRelayAction(ctrl.id, ch, 'open')}
                                className="flex-1 py-0.5 rounded bg-primary/20 text-primary hover:bg-primary hover:text-primary-foreground text-[9px] font-bold transition-colors"
                              >
                                Pulse
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRelayAction(ctrl.id, ch, 'off')}
                                disabled={actionBusy === `relay-${ctrl.id}-${ch}-off`}
                                className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 hover:bg-amber-500 hover:text-white text-[9px] font-bold transition-colors"
                                title={`Send Relay OFF to Ch ${ch}`}
                              >
                                OFF
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {editingController && (
            <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
              <Card className="w-full max-w-md border-border dark:border-zinc-800 bg-card dark:bg-zinc-950">
                <CardHeader>
                  <CardTitle className="text-sm font-bold">Edit Controller #{editingController.id}</CardTitle>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleSaveController} className="space-y-3">
                    <div>
                      <Label className="text-xs">Display Name</Label>
                      <Input value={ctrlName} onChange={(e) => setCtrlName(e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div>
                      <Label className="text-xs">MQTT Hostname</Label>
                      <Input
                        value={ctrlHostname}
                        onChange={(e) => setCtrlHostname(e.target.value)}
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">Assigned Group</Label>
                      <select
                        value={ctrlGroupId}
                        onChange={(e) => setCtrlGroupId(e.target.value)}
                        className="w-full h-8 rounded-md border border-input dark:border-zinc-700 bg-muted/60 dark:bg-zinc-900 px-2 text-xs"
                      >
                        <option value="auto">Auto-detect from locker names (M / F)</option>
                        {(overview?.groups || []).map((g) => (
                          <option key={g.id} value={String(g.id)}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditingController(null)}>
                        Cancel
                      </Button>
                      <Button type="submit" size="sm">
                        Save Controller
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            </div>
          )}

          {renamingController && (
            <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
              <Card className="w-full max-w-md border-border dark:border-zinc-800 bg-card dark:bg-zinc-950">
                <CardHeader>
                  <CardTitle className="text-sm font-bold">
                    Bulk Rename Channels — {renamingController.name}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleRenameChannels} className="space-y-3">
                    <div>
                      <Label className="text-xs">Prefix (M for Male, F for Female)</Label>
                      <Input
                        value={renamePrefix}
                        onChange={(e) => setRenamePrefix(e.target.value)}
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Label className="text-xs">Start Locker Number</Label>
                        <Input
                          type="number"
                          value={renameStartNum}
                          onChange={(e) => setRenameStartNum(Number(e.target.value))}
                          className="h-8 text-xs"
                        />
                      </div>
                      <div>
                        <Label className="text-xs">Start Relay Channel</Label>
                        <Input
                          type="number"
                          value={renameStartChan}
                          onChange={(e) => setRenameStartChan(Number(e.target.value))}
                          className="h-8 text-xs"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                      <Button type="button" variant="ghost" size="sm" onClick={() => setRenamingController(null)}>
                        Cancel
                      </Button>
                      <Button type="submit" size="sm">
                        Rename Channels
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          SUB-TAB 4: RFID READERS
      ===================================================================== */}
      {subTab === 'readers' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <p className="text-xs text-muted-foreground">
              Configure USB Kiosk & MQTT ESP32 Wiegand RFID readers and bind them to Male (M) or Female (F) rooms.
            </p>
            <Button
              size="sm"
              onClick={() => {
                setReaderForm({
                  id: 0,
                  reader_id: '',
                  name: '',
                  source: 'usb',
                  controller_id: '',
                  group_id: overview?.groups?.[0]?.id || 40,
                  is_active: true,
                  auto_assign: true,
                  allow_global: true,
                });
                setEditingReader({});
              }}
              className="h-8 text-xs font-bold"
            >
              <Plus className="h-3.5 w-3.5 mr-1" /> Add RFID Reader
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {(overview?.readers || []).map((r) => {
              const boundGroup = overview?.groups.find((g) => g.id === r.group_id);
              const boundCtrl = overview?.controllers.find((c) => c.id === r.controller_id);
              return (
                <Card key={r.id} className="border bg-card dark:bg-zinc-950/60">
                  <CardContent className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="font-bold text-sm text-foreground">{r.name || r.reader_id}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">ID: {r.reader_id}</p>
                      </div>
                      <Badge variant="outline" className="text-[10px] uppercase">
                        {r.source}
                      </Badge>
                    </div>
                    <div className="text-xs space-y-1 text-muted-foreground">
                      <p>
                        Group: <strong className="text-foreground">{boundGroup?.name || 'Unbound'}</strong>
                      </p>
                      <p>
                        Controller: <strong className="text-foreground">{boundCtrl?.name || 'None'}</strong>
                      </p>
                    </div>
                    <div className="flex gap-2 pt-2 border-t border-border dark:border-zinc-800">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-[10px] flex-1"
                        onClick={() => {
                          setReaderForm({
                            id: r.id,
                            reader_id: r.reader_id,
                            name: r.name || '',
                            source: r.source || 'usb',
                            controller_id: r.controller_id || '',
                            group_id: r.group_id || '',
                            is_active: Boolean(r.is_active),
                            auto_assign: r.metadata?.auto_assign !== false,
                            allow_global: r.metadata?.allow_global !== false,
                          });
                          setEditingReader(r);
                        }}
                      >
                        <Edit3 className="h-3 w-3 mr-1" /> Configure
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-[10px] text-rose-400 border-rose-500/30"
                        onClick={() => handleDeleteReader(r)}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {editingReader && (
            <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
              <Card className="w-full max-w-md border-border dark:border-zinc-800 bg-card dark:bg-zinc-950">
                <CardHeader>
                  <CardTitle className="text-sm font-bold">
                    {readerForm.id ? 'Edit RFID Reader' : 'Register RFID Reader'}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleSaveReaderForm} className="space-y-3">
                    <div>
                      <Label className="text-xs">Reader Hardware ID</Label>
                      <Input
                        required
                        value={readerForm.reader_id}
                        onChange={(e) => setReaderForm({ ...readerForm, reader_id: e.target.value })}
                        placeholder="e.g. kiosk-frontdesk or men1-reader"
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">Friendly Name</Label>
                      <Input
                        value={readerForm.name}
                        onChange={(e) => setReaderForm({ ...readerForm, name: e.target.value })}
                        placeholder="Reception USB Reader"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Label className="text-xs">Target Group</Label>
                        <select
                          value={readerForm.group_id}
                          onChange={(e) => setReaderForm({ ...readerForm, group_id: e.target.value })}
                          className="w-full h-8 rounded-md border border-input dark:border-zinc-700 bg-muted/60 dark:bg-zinc-900 px-2 text-xs"
                        >
                          <option value="">-- Any Group --</option>
                          {(overview?.groups || []).map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <Label className="text-xs">Bound Controller</Label>
                        <select
                          value={readerForm.controller_id}
                          onChange={(e) => setReaderForm({ ...readerForm, controller_id: e.target.value })}
                          className="w-full h-8 rounded-md border border-input dark:border-zinc-700 bg-muted/60 dark:bg-zinc-900 px-2 text-xs"
                        >
                          <option value="">-- None (USB/HTTP) --</option>
                          {(overview?.controllers || []).map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditingReader(null)}>
                        Cancel
                      </Button>
                      <Button type="submit" size="sm">
                        Save Reader
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          SUB-TAB 5: LOCKER GROUPS (MEN / WOMEN & CUSTOM GROUPS)
      ===================================================================== */}
      {subTab === 'groups' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <p className="text-xs text-muted-foreground">
              Manage Male (M) and Female (F) locker room groups and trigger room-wide bulk actions.
            </p>
            <Button
              size="sm"
              onClick={() => {
                setGroupForm({ id: 0, name: '', description: '', color: '#10B981', locker_ids: [] });
                setEditingGroup({ id: 0, name: '', description: '', color: '#10B981', locker_ids: [] });
              }}
              className="h-8 text-xs font-bold"
            >
              <Plus className="h-3.5 w-3.5 mr-1" /> New Group
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(overview?.groups || [
              { id: 40, name: 'Men', description: "Men's Locker Room (M)", color: '#3B82F6', is_system: 1, locker_ids: [] },
              { id: 41, name: 'Women', description: "Women's Locker Room (F)", color: '#EC4899', is_system: 1, locker_ids: [] },
            ]).map((g) => {
              const groupLockers = activeLockers.filter((l) =>
                g.name.toLowerCase() === 'women'
                  ? isLockerFemale(l)
                  : g.name.toLowerCase() === 'men'
                  ? isLockerMale(l)
                  : g.locker_ids?.includes(l.id) || l.group?.id === g.id
              );
              const onlineCount = groupLockers.filter((l) => isHardwareLockerOnline(l)).length;
              const occupiedCount = groupLockers.filter(
                (l) => l.status === 'occupied' || l.status === 'in-use' || Boolean(l.user_id) || Boolean(l.crmClientName)
              ).length;

              return (
                <Card key={g.id} className="border bg-card dark:bg-zinc-950/60">
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="h-3 w-3 rounded-full" style={{ backgroundColor: g.color || '#3B82F6' }} />
                        <CardTitle className="text-base font-black">{g.name}</CardTitle>
                        {g.is_system ? (
                          <Badge variant="outline" className="text-[9px] uppercase">
                            System Group
                          </Badge>
                        ) : null}
                      </div>
                      <span className="text-xs font-mono font-bold text-muted-foreground">
                        {groupLockers.length} Lockers ({onlineCount} Online • {occupiedCount} Assigned)
                      </span>
                    </div>
                    <CardDescription className="text-xs">{g.description}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleGroupBulkOp(g.id, g.name, 'unlock')}
                        disabled={actionBusy === `group-${g.id}-unlock`}
                        className="h-8 text-xs font-bold"
                      >
                        <Unlock className="h-3.5 w-3.5 mr-1" /> Unlock All {g.name}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleGroupBulkOp(g.id, g.name, 'maintenance')}
                        className="h-8 text-xs font-bold border-amber-500/30 text-amber-400"
                      >
                        <Wrench className="h-3.5 w-3.5 mr-1" /> Set All Maintenance
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleGroupBulkOp(g.id, g.name, 'normal')}
                        className="h-8 text-xs font-bold border-emerald-500/30 text-emerald-400"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Return All to Service
                      </Button>
                      {!g.is_system && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleDeleteGroup(g)}
                          className="h-8 text-xs text-rose-400 border-rose-500/30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {editingGroup && (
            <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
              <Card className="w-full max-w-md border-border dark:border-zinc-800 bg-card dark:bg-zinc-950">
                <CardHeader>
                  <CardTitle className="text-sm font-bold">
                    {groupForm.id ? 'Edit Locker Group' : 'Create Locker Group'}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleSaveGroupForm} className="space-y-3">
                    <div>
                      <Label className="text-xs">Group Name</Label>
                      <Input
                        required
                        value={groupForm.name}
                        onChange={(e) => setGroupForm({ ...groupForm, name: e.target.value })}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">Description</Label>
                      <Input
                        value={groupForm.description}
                        onChange={(e) => setGroupForm({ ...groupForm, description: e.target.value })}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditingGroup(null)}>
                        Cancel
                      </Button>
                      <Button type="submit" size="sm">
                        Save Group
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          SUB-TAB 6: HEARTBEAT MONITOR & HARDWARE SERVER SETTINGS
      ===================================================================== */}
      {subTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Live System Status, Wi-Fi RSSI, Power Cycles & Outage Logs */}
          <Card className="lg:col-span-2 border bg-card dark:bg-zinc-950/60">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm font-black flex items-center gap-2">
                    <AlertTriangle
                      className={`h-4 w-4 ${
                        frontdeskLogs?.now?.state === 'ok'
                          ? 'text-emerald-400'
                          : frontdeskLogs?.now?.state === 'down'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                      }`}
                    />
                    System Status &amp; Hardware Logs ({frontdeskLogs?.timezone || 'Africa/Cairo'})
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Live board Wi-Fi signal strength, power brownout detection, ISP uptime, and RFID reader health.
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {frontdeskLogs?.fleetSummary && (
                    <Badge variant="outline" className="border-emerald-500/40 bg-emerald-500/10 text-emerald-400 text-[10px]">
                      {frontdeskLogs.fleetSummary.boardsOnline}/{frontdeskLogs.fleetSummary.boardsTotal} boards ·{' '}
                      {frontdeskLogs.fleetSummary.readersOnline}/{frontdeskLogs.fleetSummary.readersTotal} readers
                    </Badge>
                  )}
                  <div className="flex items-center rounded-lg border border-border dark:border-zinc-800 bg-muted/60 dark:bg-zinc-900/70 p-0.5">
                    {(['1h', '6h', '24h', '7d', '30d', '90d'] as const).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setFrontdeskLogsPeriod(p)}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-colors ${
                          frontdeskLogsPeriod === p
                            ? 'bg-primary text-primary-foreground'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={loadingFrontdeskLogs}
                    onClick={() => loadFrontdeskLogs(frontdeskLogsPeriod, false)}
                    className="h-7 px-2 text-[10px] font-bold"
                  >
                    <RefreshCw className={`h-3 w-3 mr-1 ${loadingFrontdeskLogs ? 'animate-spin' : ''}`} />
                    Refresh
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-4 text-xs">
              {frontdeskLogs?.now ? (
                <>
                  {/* Live Status Callout */}
                  <div
                    className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-start justify-between gap-2 ${
                      frontdeskLogs.now.state === 'ok'
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                        : frontdeskLogs.now.state === 'down'
                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                        : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    }`}
                  >
                    <div className="space-y-0.5">
                      <p className="font-black text-xs">{frontdeskLogs.now.headline}</p>
                      {frontdeskLogs.now.detail && (
                        <p className="text-[11px] opacity-90">{frontdeskLogs.now.detail}</p>
                      )}
                    </div>
                    {frontdeskLogs.now.verifiedAt && (
                      <span className="text-[10px] font-mono opacity-80">
                        Verified {new Date(frontdeskLogs.now.verifiedAt).toLocaleTimeString()}
                      </span>
                    )}
                  </div>

                  {/* 3-Column Service Pillars */}
                  {Array.isArray(frontdeskLogs.now.services) && frontdeskLogs.now.services.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                      {frontdeskLogs.now.services.map((svc) => (
                        <div
                          key={svc.id}
                          className="rounded-xl border border-border dark:border-zinc-800 bg-muted/50 dark:bg-zinc-900/60 p-3 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[11px] text-foreground">{svc.label}</span>
                            <Badge
                              variant="outline"
                              className={`text-[9px] px-1.5 py-0 ${
                                svc.liveState === 'ok'
                                  ? 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10'
                                  : svc.liveState === 'down'
                                  ? 'border-rose-500/40 text-rose-400 bg-rose-500/10'
                                  : 'border-amber-500/40 text-amber-400 bg-amber-500/10'
                              }`}
                            >
                              {svc.liveBadge}
                            </Badge>
                          </div>
                          <p className="text-[11px] font-semibold text-foreground dark:text-zinc-200">{svc.liveText}</p>
                          {svc.historyText && (
                            <p className="text-[10px] text-muted-foreground">{svc.historyText}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Window Summary Bar */}
                  {frontdeskLogs.windowSummary && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border dark:border-zinc-800 bg-muted/35 dark:bg-zinc-900/40 px-3 py-2">
                      <span className="font-bold text-[11px] text-foreground">
                        {frontdeskLogs.windowSummary.headline}
                      </span>
                      {frontdeskLogs.windowSummary.counts && (
                        <div className="flex items-center gap-1.5 text-[10px] font-bold">
                          <Badge variant="outline" className="border-amber-500/40 text-amber-400 bg-amber-500/10">
                            Ongoing: {frontdeskLogs.windowSummary.counts.ongoing}
                          </Badge>
                          <Badge variant="outline" className="border-emerald-500/40 text-emerald-400 bg-emerald-500/10">
                            Recovered: {frontdeskLogs.windowSummary.counts.recovered}
                          </Badge>
                          <Badge variant="outline" className="border-sky-500/40 text-sky-400 bg-sky-500/10">
                            Observed: {frontdeskLogs.windowSummary.counts.observed}
                          </Badge>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Incident Stories List */}
                  {Array.isArray(frontdeskLogs.stories) && frontdeskLogs.stories.length > 0 && (
                    <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                      {frontdeskLogs.stories.map((story) => {
                        const isExpanded = Boolean(story.ongoing) || expandedStoryId === story.id;
                        return (
                          <div
                            key={story.id}
                            className={`rounded-xl border p-3 transition-colors ${
                              story.ongoing
                                ? 'border-amber-500/40 bg-amber-950/15'
                                : 'border-border dark:border-zinc-800 bg-muted/35 dark:bg-zinc-900/40'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-extrabold text-xs text-foreground">{story.title}</span>
                                  {story.causeLabel && (
                                    <Badge variant="outline" className="text-[9px] border-input dark:border-zinc-700 text-foreground/80 dark:text-zinc-300">
                                      {story.causeLabel}
                                    </Badge>
                                  )}
                                  {story.occurrenceCount && story.occurrenceCount > 1 && (
                                    <Badge
                                      variant="outline"
                                      className="text-[9px] border-amber-500/40 text-amber-400 bg-amber-500/10"
                                    >
                                      {story.occurrenceCount}x
                                    </Badge>
                                  )}
                                  {Array.isArray(story.controllers) &&
                                    story.controllers.map((ctrl) => (
                                      <Badge
                                        key={ctrl}
                                        variant="outline"
                                        className="text-[9px] font-mono border-sky-500/30 text-sky-300 bg-sky-500/10"
                                      >
                                        {ctrl}
                                      </Badge>
                                    ))}
                                </div>
                                {story.startAt && (
                                  <p className="text-[10px] font-mono text-muted-foreground">
                                    {new Date(story.startAt).toLocaleString()}
                                    {story.durationLabel ? ` · ${story.durationLabel}` : ''}
                                  </p>
                                )}
                              </div>

                              {!story.ongoing && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setExpandedStoryId(isExpanded ? null : story.id)}
                                  className="h-6 px-2 text-[10px]"
                                >
                                  {isExpanded ? (
                                    <>
                                      Less <ChevronUp className="h-3 w-3 ml-1" />
                                    </>
                                  ) : (
                                    <>
                                      Details <ChevronDown className="h-3 w-3 ml-1" />
                                    </>
                                  )}
                                </Button>
                              )}
                            </div>

                            {isExpanded && (
                              <div className="mt-2 pt-2 border-t border-border dark:border-white/5 space-y-1 text-[11px] text-foreground/80 dark:text-zinc-300">
                                {story.whatHappened && <p>{story.whatHappened}</p>}
                                {story.whatWorked && (
                                  <p>
                                    <strong className="text-emerald-400">Status:</strong> {story.whatWorked}
                                  </p>
                                )}
                                {story.nextStep && (
                                  <p>
                                    <strong className="text-sky-400">Next step:</strong> {story.nextStep}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs text-muted-foreground italic">
                  {loadingFrontdeskLogs
                    ? 'Loading live hardware telemetry and outage history...'
                    : 'No live outage logs reported yet. Click Refresh to query the locker server.'}
                </p>
              )}
            </CardContent>
          </Card>

          <Card className="border bg-card dark:bg-zinc-950/60">
            <CardHeader>
              <CardTitle className="text-sm font-black flex items-center gap-2">
                <Activity className="h-4 w-4 text-emerald-400" /> ESP32 Heartbeat Telemetry
              </CardTitle>
              <CardDescription className="text-xs">
                Real-time health of all physical locker channels across 6 ESP32 relay controllers.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30">
                  <p className="text-xl font-black text-emerald-400">{overview?.heartbeat?.online ?? stats.online}</p>
                  <p className="text-[10px] uppercase font-bold text-muted-foreground">Online</p>
                </div>
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30">
                  <p className="text-xl font-black text-amber-400">{overview?.heartbeat?.offline ?? 0}</p>
                  <p className="text-[10px] uppercase font-bold text-muted-foreground">Offline</p>
                </div>
                <div className="p-3 rounded-xl bg-muted/60 dark:bg-zinc-900 border border-border dark:border-zinc-800">
                  <p className="text-xl font-black text-muted-foreground dark:text-zinc-400">{overview?.heartbeat?.noHeartbeat ?? 0}</p>
                  <p className="text-[10px] uppercase font-bold text-muted-foreground">No Heartbeat</p>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Last Synced with Firestore <code className="text-foreground">inzan/lockers</code>:{' '}
                <strong>{overview?.syncedAt ? new Date(overview.syncedAt).toLocaleTimeString() : 'Live'}</strong>
              </p>

              {/* macOS Local Bridge & Self-Healing Tunnel Card */}
              <div className="mt-3 p-3 rounded-xl border border-primary/30 bg-primary/5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-black text-xs text-foreground flex items-center gap-1.5">
                    <Cpu className="h-3.5 w-3.5 text-primary" />
                    macOS Reception Bridge (192.168.10.31:3701)
                  </span>
                  <Badge
                    variant="outline"
                    className={
                      overview?.bridge?.online
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400 text-[10px]'
                        : 'border-amber-500/40 bg-amber-500/15 text-amber-400 text-[10px]'
                    }
                  >
                    {overview?.bridge?.online ? 'BRIDGE ONLINE' : 'READY TO INSTALL'}
                  </Badge>
                </div>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Eliminates tunnel drops by running a persistent macOS background daemon on the reception iMac that connects directly to{' '}
                  <code className="text-foreground font-mono">http://192.168.10.31:3701</code> and syncs via outbound HTTPS + self-healing Cloudflare Tunnel.
                </p>
                {overview?.bridge?.lastSeen && (
                  <p className="text-[10px] text-emerald-400 font-mono">
                    Last Bridge Heartbeat: {new Date(overview.bridge.lastSeen).toLocaleTimeString()}
                    {overview.bridge.hostname ? ` • Host: ${overview.bridge.hostname}` : ''}
                  </p>
                )}
                <div className="flex items-center gap-2 pt-1">
                  <Input
                    readOnly
                    value={
                      overview?.bridge?.installCommand ||
                      'curl -fsSL https://admin.inzanathletics.com/api/inzan/lockers/macos-bridge.sh | bash'
                    }
                    className="h-8 text-[11px] font-mono bg-card dark:bg-zinc-950 border-border dark:border-zinc-800"
                  />
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      const cmd =
                        overview?.bridge?.installCommand ||
                        'curl -fsSL https://admin.inzanathletics.com/api/inzan/lockers/macos-bridge.sh | bash';
                      navigator.clipboard.writeText(cmd);
                      toast.success('Copied macOS Terminal setup command!');
                    }}
                    className="h-8 text-xs font-bold shrink-0"
                  >
                    Copy Setup Command
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border bg-card dark:bg-zinc-950/60">
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-sm font-black flex items-center gap-2">
                  <Settings className="h-4 w-4 text-primary" /> Locker Server & Auto-Release Configuration
                </CardTitle>
                <Badge
                  variant="outline"
                  className={
                    isFrontdeskMode
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-400 text-[10px] font-bold'
                      : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400 text-[10px] font-bold'
                  }
                >
                  {isFrontdeskMode ? 'FRONTDESK MODE' : 'ADMIN MODE'}
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveSettings} className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs">Default Auto-Expiry (Hours)</Label>
                    <Input
                      type="number"
                      min={1}
                      max={72}
                      value={expiryHoursSetting}
                      onChange={(e) => setExpiryHoursSetting(Number(e.target.value))}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div>
                    <Label className="text-xs">Gym Timezone</Label>
                    <Input
                      value={timezoneSetting}
                      onChange={(e) => setTimezoneSetting(e.target.value)}
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                </div>

                <div>
                  <Label className="text-xs">Inzan Locker Server URL (Tailscale Funnel)</Label>
                  <Input
                    value={serverBaseUrl}
                    onChange={(e) => setServerBaseUrl(e.target.value)}
                    className="h-8 text-xs font-mono"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs">Locker Server Username (frontdesk / admin)</Label>
                    <Input
                      value={serverAdminUser}
                      onChange={(e) => setServerAdminUser(e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div>
                    <Label className="text-xs">Update Password (Optional)</Label>
                    <Input
                      type="password"
                      placeholder="Leave blank to keep existing"
                      value={serverAdminPass}
                      onChange={(e) => setServerAdminPass(e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>
                </div>

                <Button type="submit" disabled={actionBusy === 'save-settings'} className="w-full h-9 text-xs font-bold">
                  Save Configuration
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Printable Room Unlock QR Modal */}
      {showRoomQrModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <Card className="w-full max-w-sm border-border dark:border-zinc-800 bg-card dark:bg-zinc-950 text-center">
            <CardHeader>
              <CardTitle className="text-base font-black">Inzan Smart Locker Room QR</CardTitle>
              <CardDescription className="text-xs">
                Print and post inside the Male (M) and Female (F) locker rooms for instant phone PIN unlock.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 flex flex-col items-center">
              <div className="bg-white p-4 rounded-2xl shadow-md">
                {!roomQrImgFailed ? (
                  <img
                    src={getInzanRoomUnlockQrImageUrl()}
                    alt="Inzan Smart Locker Room Unlock QR"
                    className="w-[200px] h-[200px] object-contain"
                    onError={() => setRoomQrImgFailed(true)}
                  />
                ) : (
                  <QRCodeSVG value={unlockGuestUrl} size={200} />
                )}
              </div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                {!roomQrImgFailed ? 'Live QR from Locker Server' : 'Local Fallback QR'}
              </p>
              <p className="text-xs font-mono text-primary break-all">{unlockGuestUrl}</p>
              <div className="flex gap-2 w-full">
                <Button variant="outline" className="flex-1 text-xs" onClick={() => window.print()}>
                  <Printer className="h-3.5 w-3.5 mr-1.5" /> Print Poster
                </Button>
                <Button className="flex-1 text-xs" onClick={() => setShowRoomQrModal(false)}>
                  Done
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

export default React.memo(InzanLockerConsole);

import React, { useState, useEffect } from 'react';
import { Client } from '../types';
import { normalizeEgyptPhone } from '../utils/phoneUtils';
import { validateEgyptPhone, validateMemberName } from '../utils/validationRules';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../contexts/LanguageContext';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { db, auth, getTenantId } from '../firebase';
import { deleteUser, EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { doc, getDoc, updateDoc, deleteDoc, collection, query, where, getDocs, addDoc, writeBatch, limit } from 'firebase/firestore';
import { clearMobileAuthSession } from '../utils/nativeBridge';
import { getPreferredMemberCode, getMemberCodeSearchVariants } from '../constants';
import { uploadTenantAsset, resolveMemberPhotoUrl, getMemberPhotoFallbackUrl } from '../services/storageService';
import { Sun, Moon, ShieldCheck, UserCheck, KeyRound, CheckCircle2, AlertCircle, Users, CalendarDays, Calendar, Flame, Trophy, Camera, Loader2, Bell, Dumbbell, LogOut, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { format, parseISO, differenceInDays } from 'date-fns';
import {
  playBrowserNotificationPing,
  requestAndPersistBrowserNotifications,
} from '../services/browserNotificationService';

const MAX_PX = 400;
const TARGET_KB = 150;
const MIN_QUALITY = 0.30;

async function compressImage(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);

      let { width, height } = img;
      if (width > MAX_PX || height > MAX_PX) {
        if (width > height) { height = Math.round((height / width) * MAX_PX); width = MAX_PX; }
        else               { width  = Math.round((width / height) * MAX_PX); height = MAX_PX; }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      canvas.getContext('2d')!.drawImage(img, 0, 0, width, height);

      const tryCompress = (quality: number) => {
        canvas.toBlob(
          (blob) => {
            if (!blob) { reject(new Error('Canvas toBlob failed')); return; }
            if (blob.size / 1024 <= TARGET_KB || quality <= MIN_QUALITY) {
              resolve(blob);
            } else {
              tryCompress(Math.max(MIN_QUALITY, quality - 0.15));
            }
          },
          'image/jpeg',
          quality,
        );
      };

      tryCompress(0.75);
    };

    img.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error('Failed to load image')); };
    img.src = objectUrl;
  });
}

export default function MemberProfile({ client, onNavigate }: { client: Client | null; onNavigate?: (tab: string) => void }) {
  const { currentUser, changeMyPassword, logout } = useAuth();
  const { theme, toggleTheme, themeLocked } = useTheme();
  const { language, toggleLanguage } = useLanguage();
  const isAr = language === 'ar';
  const isInzan = getTenantId().toLowerCase().includes('inzan');

  // Basic Info Form State
  const [name, setName] = useState(client?.name || '');
  const [phone, setPhone] = useState(client?.phone || '');
  const [isUpdatingProfile, setIsUpdatingProfile] = useState(false);
  const [profileSuccess, setProfileSuccess] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Password Form State
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [passwordSuccess, setPasswordSuccess] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // Link Family Member Form State
  const [linkMemberId, setLinkMemberId] = useState('');
  const [linkPhone, setLinkPhone] = useState('');
  const [isLinking, setIsLinking] = useState(false);
  const [linkSuccess, setLinkSuccess] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  // Attendance stats for hero card
  const [totalCheckins, setTotalCheckins] = useState(0);
  const [currentStreak, setCurrentStreak] = useState(0);

  // Notification Preferences State
  const [notificationPreferences, setNotificationPreferences] = useState<{
    pushNotifications: boolean;
    classReminders: boolean;
    sessionUpdates: boolean;
  }>({
    pushNotifications: true,
    classReminders: true,
    sessionUpdates: true,
  });
  const [isSavingNotifications, setIsSavingNotifications] = useState(false);

  // Account Deletion Dialog State (Apple Guideline 5.1.1(v) + 2.1)
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [needsReauthForDelete, setNeedsReauthForDelete] = useState(false);
  const [deleteReauthPassword, setDeleteReauthPassword] = useState('');
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState<string | null>(null);

  useEffect(() => {
    if (client) {
      setName(client.name || '');
      setPhone(client.phone || '');
    }
  }, [client]);

  useEffect(() => {
    if (!currentUser?.id) return;
    const loadNotificationPreferences = async () => {
      try {
        const userDocRef = doc(db, 'users', currentUser.id);
        const snap = await getDoc(userDocRef);
        if (snap.exists()) {
          const data = snap.data();
          if (data.notificationPreferences) {
            setNotificationPreferences({
              pushNotifications: data.notificationPreferences.pushNotifications ?? true,
              classReminders: data.notificationPreferences.classReminders ?? true,
              sessionUpdates: data.notificationPreferences.sessionUpdates ?? true,
            });
          }
        }
      } catch (err) {
        console.error('Error loading notification preferences:', err);
      }
    };
    loadNotificationPreferences();
  }, [currentUser?.id]);

  const handleToggleNotification = async (
    key: 'pushNotifications' | 'classReminders' | 'sessionUpdates',
    checked: boolean
  ) => {
    const updated = {
      ...notificationPreferences,
      [key]: checked,
    };
    setNotificationPreferences(updated);

    if (!currentUser?.id) return;
    setIsSavingNotifications(true);
    try {
      if (key === 'pushNotifications' && checked) {
        await requestAndPersistBrowserNotifications({
          userId: currentUser.id,
          clientRecordId: client?.id,
        });
      } else if (checked) {
        playBrowserNotificationPing('default');
      }
      const userDocRef = doc(db, 'users', currentUser.id);
      await updateDoc(userDocRef, {
        notificationPreferences: updated,
      });
      toast.success('Notification preference saved');
    } catch (err) {
      console.error('Error updating notification preferences:', err);
      toast.error('Failed to save notification preference');
      // Revert on error
      setNotificationPreferences(prev => ({ ...prev, [key]: !checked }));
    } finally {
      setIsSavingNotifications(false);
    }
  };

  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !client?.id) return;

    if (!file.type.startsWith('image/')) {
      toast.error('Please select an image file.');
      return;
    }

    setIsUploadingPhoto(true);
    try {
      const compressed = await compressImage(file);
      const url = await uploadTenantAsset(
        `member_photos/${client.id}_pending_${Date.now()}`,
        compressed,
        { contentType: 'image/jpeg', kind: 'avatar' }
      );

      const clientRef = doc(db, 'clients', client.id);
      await updateDoc(clientRef, {
        pendingPhotoURL: url,
        pendingPhotoUploadedAt: new Date().toISOString(),
        photoModerationStatus: 'pending',
        photoStatus: 'PENDING_APPROVAL',
        photoRejectionReason: '',
        updatedAt: new Date().toISOString(),
      });

      toast.success('Photo uploaded! It is pending admin approval to verify gym photo guidelines (no caps, no sunglasses, clear face).');
    } catch (err: any) {
      console.error(err);
      toast.error('Failed to upload profile photo.');
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  useEffect(() => {
    let timer: any = null;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('action') === 'upload_photo') {
        timer = setTimeout(() => {
          document.getElementById('member-photo-upload')?.click();
        }, 400);
      }
    } catch {}
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!client?.id) return;
    const q = query(collection(db, 'attendance'), where('clientId', '==', client.id));
    getDocs(q).then(snap => {
      setTotalCheckins(snap.size);
      const dates = snap.docs.map(d => (d.data() as any).date as string).filter(Boolean).sort().reverse();
      const uniqueDates = [...new Set(dates)];
      let streak = 0;
      const today = new Date();
      for (let i = 0; i < uniqueDates.length; i++) {
        try {
          const d = parseISO(uniqueDates[i]!);
          const diff = differenceInDays(today, d);
          if (diff <= i + 1) streak++;
          else break;
        } catch { break; }
      }
      setCurrentStreak(streak);
    }).catch((err) => {
      console.error('Error fetching attendance stats:', err);
      toast.error('Failed to load attendance stats.');
    });
  }, [client?.id]);

  const initials = (client?.name || 'U').split(' ').map(n => n[0] || '').slice(0, 2).join('').toUpperCase();
  const joinDateStr = client?.startDate || client?.createdAt;
  const memberSince = joinDateStr ? (() => { try { return format(parseISO(joinDateStr), 'MMM yyyy'); } catch { return '—'; } })() : '—';
  const daysAsMember = joinDateStr ? (() => { try { return differenceInDays(new Date(), parseISO(joinDateStr)); } catch { return 0; } })() : 0;

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client?.id || !currentUser?.id) return;

    const nameCheck = validateMemberName(name);
    if (!nameCheck.valid) {
      setProfileError(nameCheck.error || 'Please enter a valid full name.');
      return;
    }
    const phoneCheck = validateEgyptPhone(phone);
    if (!phoneCheck.valid) {
      setProfileError(phoneCheck.error || 'Please enter a valid 11-digit Egyptian mobile number.');
      return;
    }
    
    setIsUpdatingProfile(true);
    setProfileSuccess(false);
    setProfileError(null);

    try {
      const updates = { name: nameCheck.normalized, phone: phoneCheck.normalized };
      

      // 1. Update clients collection
      const clientRef = doc(db, 'clients', client.id);
      await updateDoc(clientRef, updates);

      // 2. Update users collection
      const userRef = doc(db, 'users', currentUser.id);
      await updateDoc(userRef, {
        name: name.trim(),
        phone: phone.trim()
      });

      setProfileSuccess(true);
      setTimeout(() => setProfileSuccess(false), 3000);
    } catch (err: any) {
      console.error("Error updating profile:", err);
      setProfileError("Failed to update profile settings. Please try again.");
    } finally {
      setIsUpdatingProfile(false);
    }
  };

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (newPassword !== confirmPassword) {
      setPasswordError("New passwords do not match.");
      return;
    }

    if (newPassword.length < 6) {
      setPasswordError("Password must be at least 6 characters.");
      return;
    }

    setIsUpdatingPassword(true);
    setPasswordSuccess(false);
    setPasswordError(null);

    try {
      await changeMyPassword(currentPassword, newPassword);
      setPasswordSuccess(true);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setTimeout(() => setPasswordSuccess(false), 3000);
    } catch (err: any) {
      console.error("Error changing password:", err);
      if (err.code === 'auth/wrong-password') {
        setPasswordError("Incorrect current password.");
      } else {
        setPasswordError(err.message || "Failed to update password. Try again.");
      }
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const handleLinkFamilyMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client?.id || !linkMemberId || !linkPhone) return;

    setIsLinking(true);
    setLinkSuccess(false);
    setLinkError(null);

    try {
      // 1. Check if trying to link self
      const selfCode = getPreferredMemberCode(client).toLowerCase();
      const targetTrimmed = linkMemberId.trim().replace(/^#/, '');
      if (client.memberId === targetTrimmed || (selfCode && selfCode === targetTrimmed.toLowerCase())) {
        throw new Error("You cannot link your own profile.");
      }

      // 2. Query target client (supports both numeric memberId and Inzan letter codes Q/C/P/O)
      const variants = getMemberCodeSearchVariants(targetTrimmed);
      let querySnapshot = await getDocs(
        query(collection(db, 'clients'), where('memberId', 'in', variants.length > 0 ? variants : [targetTrimmed]), limit(1))
      );
      if (querySnapshot.empty && variants.length > 0) {
        querySnapshot = await getDocs(
          query(collection(db, 'clients'), where('barcode', 'in', variants), limit(1))
        );
      }
      if (querySnapshot.empty || !querySnapshot.docs[0]) {
        throw new Error("No client found with this Member ID.");
      }

      const targetDoc = querySnapshot.docs[0];
      const targetClientData = targetDoc.data();
      const targetClientId = targetDoc.id;

      // 3. Verify phone match (handles numbers with or without leading zero)
      const targetPhoneNorm = targetClientData.normalized_phone || normalizeEgyptPhone(targetClientData.phone);
      const inputPhoneNorm = normalizeEgyptPhone(linkPhone);
      const isPhoneMatch = targetClientData.phone === linkPhone.trim() ||
        (Boolean(targetPhoneNorm) && Boolean(inputPhoneNorm) && targetPhoneNorm === inputPhoneNorm);

      if (!isPhoneMatch) {
        throw new Error("Phone number does not match the record for this Member ID.");
      }

      // 4. Verify not already linked
      const currentLinks = client.linkedClientIds || [];
      if (currentLinks.includes(targetClientId)) {
        throw new Error("This profile is already linked to your account.");
      }

      // 5. Update current and target client mutually in a batch
      const batch = writeBatch(db);
      
      const currentClientRef = doc(db, 'clients', client.id);
      batch.update(currentClientRef, {
        linkedClientIds: [...currentLinks, targetClientId]
      });

      const targetClientRef = doc(db, 'clients', targetClientId);
      const targetLinks = targetClientData.linkedClientIds || [];
      batch.update(targetClientRef, {
        linkedClientIds: [...targetLinks, client.id]
      });

      await batch.commit();

      // 7. Log to auditLogs
      await addDoc(collection(db, 'auditLogs'), {
        action: 'UPDATE',
        entityType: 'CLIENT',
        entityId: client.id,
        details: `Member ${client.name} linked family profile: ${targetClientData.name} (ID: ${linkMemberId})`,
        timestamp: new Date().toISOString(),
        userId: client.portalUserId || client.id,
        userName: client.name,
      });

      setLinkSuccess(true);
      setLinkMemberId('');
      setLinkPhone('');
      setTimeout(() => setLinkSuccess(false), 3000);
    } catch (err: any) {
      console.error("Error linking family member:", err);
      setLinkError(err.message || "Failed to link family member. Please try again.");
    } finally {
      setIsLinking(false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
      {/* ─── BeFit-Style Avatar Hero Card (Glassmorphic) ─── */}
      <div className="relative overflow-hidden rounded-2xl bg-card/45 backdrop-blur-md border border-border/30 p-5 shadow-lg shadow-black/5 dark:shadow-black/20">
        <div className="absolute top-0 right-0 w-32 h-32 bg-primary/5 rounded-full -translate-y-8 translate-x-8" />
        <div className="flex items-center gap-4">
          {/* Avatar Circle */}
          <div className="relative group">
            <div className="h-16 w-16 rounded-2xl bg-primary/20 border-2 border-primary/30 flex items-center justify-center text-xl font-extrabold text-primary shrink-0 overflow-hidden">
              {(() => {
                const profilePhotoUrl = resolveMemberPhotoUrl(client?.photoURL, (client as any)?.photoLocal);
                return profilePhotoUrl ? (
                  <img
                    src={profilePhotoUrl}
                    alt={client?.name || 'Member'}
                    className="w-full h-full object-cover"
                    onError={(e) => {
                      const el = e.currentTarget as HTMLImageElement;
                      const fallback = getMemberPhotoFallbackUrl(profilePhotoUrl, (client as any)?.photoLocal);
                      if (fallback && !el.dataset.triedFallback) {
                        el.dataset.triedFallback = '1';
                        el.src = fallback;
                        return;
                      }
                      el.style.display = 'none';
                    }}
                  />
                ) : (
                  initials
                );
              })()}
            </div>
            
            <input
              type="file"
              accept="image/*"
              className="hidden"
              id="member-photo-upload"
              onChange={handlePhotoUpload}
              disabled={isUploadingPhoto}
            />
            <Label
              htmlFor="member-photo-upload"
              className={`absolute -bottom-2 -right-2 h-7 w-7 rounded-full border border-border shadow-sm flex items-center justify-center cursor-pointer transition-colors ${
                isUploadingPhoto ? 'bg-muted text-muted-foreground' : 'bg-background hover:bg-muted text-foreground'
              }`}
            >
              {isUploadingPhoto ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Camera className="h-3.5 w-3.5" />
              )}
            </Label>
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-extrabold tracking-tight truncate uppercase">{client?.name || 'MEMBER'}</h2>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              <Badge variant="outline" className="text-[9px] font-mono bg-card/50">{getPreferredMemberCode(client) || 'N/A'}</Badge>
              <Badge className={`text-[9px] ${client?.status === 'Active' ? 'bg-emerald-500/10 text-emerald-600 border-emerald-200/50' : 'bg-zinc-500/10 text-zinc-500 border-zinc-200/50'}`}>
                {isAr
                  ? (client?.status === 'Active' ? 'نشط' : client?.status === 'Nearly Expired' ? 'ينتهي قريباً' : client?.status === 'Expired' ? 'منتهي' : client?.status === 'Hold' ? 'موقوف' : (client?.status || 'غير معروف'))
                  : (client?.status || 'Unknown')}
              </Badge>
              {client?.photoModerationStatus === 'pending' && client?.pendingPhotoURL && (
                <Badge className="text-[9px] bg-amber-500/15 text-amber-400 border-amber-500/30">
                  Photo Pending Admin Approval
                </Badge>
              )}
              {client?.photoModerationStatus === 'rejected' && (
                <Badge className="text-[9px] bg-rose-500/15 text-rose-400 border-rose-500/30">
                  Photo Rejected: {client?.photoRejectionReason || 'Does not meet gym rules'}
                </Badge>
              )}
            </div>
            <p className="text-[10px] text-muted-foreground mt-1 flex items-center gap-1">
              <CalendarDays className="h-3 w-3" /> Member since {memberSince} · {daysAsMember} days
            </p>
            {client?.salesName && (
              <p className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-1">
                <UserCheck className="h-3 w-3 text-primary" /> Joined via <span className="font-bold text-foreground">{client.salesName}</span>
              </p>
            )}
          </div>
        </div>
        {/* Profile Photo Rules & Moderation Status Banner */}
        <div className="mt-3 rounded-xl border border-border/40 bg-background/50 px-3 py-2 text-[11px] text-muted-foreground flex items-start gap-2">
          <Camera className="w-3.5 h-3.5 text-primary shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <div>
              <span className="font-bold text-foreground">Gym Photo Guidelines:</span> Clear front-facing face photo required. No caps/hats, no sunglasses, and no shirtless/inappropriate imagery. Uploaded photos require admin approval before becoming active.
            </div>
            {client?.photoModerationStatus === 'pending' && client?.pendingPhotoURL && (
              <div className="mt-1.5 flex items-center gap-2 text-amber-400 font-semibold">
                <img src={client.pendingPhotoURL} alt="Pending preview" className="w-7 h-7 rounded-lg object-cover border border-amber-500/40" />
                <span>Your new photo is awaiting admin review.</span>
              </div>
            )}
            {client?.photoModerationStatus === 'rejected' && (
              <div className="mt-1.5 text-rose-500 font-semibold">
                Rejection Note: {client.photoRejectionReason || 'Does not meet photo guidelines. Please re-upload.'}
              </div>
            )}
            <div className="mt-2.5 flex items-center gap-2 flex-wrap">
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs font-bold gap-1.5 border-primary/40 hover:bg-primary/10 text-primary"
                onClick={() => document.getElementById('member-photo-upload')?.click()}
                disabled={isUploadingPhoto}
              >
                {isUploadingPhoto ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Camera className="h-3 w-3" />
                )}
                {client?.photoURL ? 'Change Profile Photo' : 'Upload Profile Photo'}
              </Button>
              {client?.photoModerationStatus === 'rejected' && (
                <span className="text-[10px] text-rose-400 font-medium">
                  Re-upload required to update pass
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Quick Stats Row */}
        <div className="grid grid-cols-3 gap-2 mt-4">
          <div className="text-center p-2.5 bg-background/40 backdrop-blur-sm rounded-xl border border-border/20 shadow-sm">
            <p className="text-lg font-extrabold font-mono text-primary">{totalCheckins}</p>
            <p className="text-[9px] text-muted-foreground font-bold">{isAr ? 'الزيارات' : 'Check-ins'}</p>
          </div>
          <div className="text-center p-2.5 bg-background/40 backdrop-blur-sm rounded-xl border border-border/20 shadow-sm">
            <p className="text-lg font-extrabold font-mono text-strike-green flex items-center justify-center gap-0.5">
              <Flame className="h-4 w-4" />{currentStreak}
            </p>
            <p className="text-[9px] text-muted-foreground font-bold">{isAr ? 'السلسلة' : 'Streak'}</p>
          </div>
          <div className="text-center p-2.5 bg-background/40 backdrop-blur-sm rounded-xl border border-border/20 shadow-sm">
            <p className="text-lg font-extrabold font-mono text-primary uppercase">{client?.branch || '—'}</p>
            <p className="text-[9px] text-muted-foreground font-bold">{isAr ? 'الفرع' : 'Branch'}</p>
          </div>
        </div>

        {/* Active Package Banner with Quick Book Button */}
        {client?.status === 'Active' && (client?.packageType || (client?.packages && client.packages.length > 0)) && (
          <div className="mt-4 pt-3.5 border-t border-border/30 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{isAr ? 'الباقة النشطة' : 'Active Package'}</p>
              <p className="text-sm font-bold text-foreground truncate">{client.packageType || client.packages?.[0]?.packageName || (isAr ? 'خطة نشطة' : 'Active Plan')}</p>
              <p className="text-[11px] text-primary font-semibold">
                {typeof client.sessionsRemaining === 'number' && client.sessionsRemaining > 0 
                  ? (isAr ? `متبقي ${client.sessionsRemaining} حصة` : `${client.sessionsRemaining} session${client.sessionsRemaining === 1 ? '' : 's'} remaining`)
                  : client.sessionsRemaining === 'unlimited' 
                  ? (isAr ? 'دخول غير محدود' : 'Unlimited access')
                  : (isAr ? 'عضوية نشطة' : 'Active membership')}
              </p>
            </div>
            {onNavigate && (
              <Button
                size="sm"
                className="h-8 text-xs font-bold gap-1.5 shadow-sm shrink-0"
                onClick={() => onNavigate('booking-pt')}
              >
                <Calendar className="h-3.5 w-3.5" /> {isAr ? 'احجز حصة' : 'Book Session'}
              </Button>
            )}
          </div>
        )}
      </div>

      <div>
        <h2 className="text-xl font-bold tracking-tight">{isAr ? 'إعدادات الحساب' : 'Account Settings'}</h2>
        <p className="text-xs text-muted-foreground mt-0.5">{isAr ? 'إدارة كلمة المرور واللغة والمظهر ومعلومات التواصل.' : 'Manage your password, theme preferences, and contact information.'}</p>
      </div>

      {/* Language Toggle Card */}
      <Card className="border bg-card/40 shadow-sm">
        <CardContent className="p-4 flex items-center justify-between">
          <div>
            <p className="text-sm font-bold">{isAr ? 'اللغة' : 'Language'}</p>
            <p className="text-[11px] text-muted-foreground">{isAr ? 'العربية' : 'English'}</p>
          </div>
          <Button variant="outline" size="sm" onClick={toggleLanguage} className="h-9 px-4 font-bold border-primary/20 hover:border-primary/40">
            {isAr ? 'Switch to English' : 'التبديل للعربية'}
          </Button>
        </CardContent>
      </Card>

      {/* Preferences Section (Theme toggling) */}
      <Card className="border bg-card/40 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            {theme === 'dark' ? <Moon className="h-4 w-4 text-primary" /> : <Sun className="h-4 w-4 text-primary" />}
            {isAr ? 'المظهر' : 'Theme Preference'}
          </CardTitle>
          <CardDescription className="text-[11px]">{isAr ? 'تبديل الوضع الليلي / النهاري.' : 'Toggle application visual appearance mode.'}</CardDescription>
        </CardHeader>
        <CardContent className="pt-0 flex items-center justify-between">
          <span className="text-xs font-semibold">
            {isAr ? (theme === 'dark' ? 'الوضع الحالي: داكن' : 'الوضع الحالي: فاتح') : (<>Currently using <span className="text-primary font-bold capitalize">{theme}</span> mode</>)}
          </span>
          <Button variant="outline" size="sm" onClick={toggleTheme} disabled={themeLocked} className="h-9 px-4 font-bold border-primary/20 hover:border-primary/40">
            {isAr ? 'تبديل المظهر' : 'Switch Theme'}
          </Button>
        </CardContent>
      </Card>

      {/* Notification Preferences Section */}
      <Card className="border bg-card/40 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            <Bell className="h-4 w-4 text-primary" />
            {isAr ? 'إعدادات الإشعارات' : 'Notification Preferences'}
          </CardTitle>
          <CardDescription className="text-[11px]">
            {isAr ? 'تحكم في تنبيهات الحصص والتدريب الشخصي وإعلانات النادي.' : 'Manage how you receive alerts for classes, personal training, and club announcements.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-0 space-y-3">
          {/* Push Notifications Toggle */}
          <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-background/50 border border-border/40">
            <div className="space-y-0.5 min-w-0 pr-2">
              <Label htmlFor="push-notifs" className="text-xs font-bold text-foreground flex items-center gap-1.5 cursor-pointer">
                <Bell className="h-3.5 w-3.5 text-primary" /> {isAr ? 'الإشعارات الفورية' : 'Push Notifications'}
              </Label>
              <p className="text-[11px] text-muted-foreground leading-snug">
                {isAr ? 'استقبال تنبيهات فورية على هاتفك وجهازك.' : 'Receive instant alerts on your mobile & desktop devices.'}
              </p>
            </div>
            <Switch
              id="push-notifs"
              checked={notificationPreferences.pushNotifications}
              onCheckedChange={(checked) => handleToggleNotification('pushNotifications', checked)}
              disabled={isSavingNotifications}
            />
          </div>

          {/* Class Reminders Toggle */}
          <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-background/50 border border-border/40">
            <div className="space-y-0.5 min-w-0 pr-2">
              <Label htmlFor="class-reminders" className="text-xs font-bold text-foreground flex items-center gap-1.5 cursor-pointer">
                <Calendar className="h-3.5 w-3.5 text-primary" /> {isAr ? 'تذكير بالحصة' : 'Class Reminders'}
              </Label>
              <p className="text-[11px] text-muted-foreground leading-snug">
                {isAr ? 'تنبيه قبل 24 ساعة وساعة واحدة من موعد الحصة المحجوزة.' : 'Reminders 24 hours and 1 hour before booked group classes.'}
              </p>
            </div>
            <Switch
              id="class-reminders"
              checked={notificationPreferences.classReminders}
              onCheckedChange={(checked) => handleToggleNotification('classReminders', checked)}
              disabled={isSavingNotifications}
            />
          </div>

          {/* Session Updates Toggle */}
          <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-background/50 border border-border/40">
            <div className="space-y-0.5 min-w-0 pr-2">
              <Label htmlFor="session-updates" className="text-xs font-bold text-foreground flex items-center gap-1.5 cursor-pointer">
                <Dumbbell className="h-3.5 w-3.5 text-primary" /> {isAr ? 'تحديثات الجلسات' : 'Session Updates'}
              </Label>
              <p className="text-[11px] text-muted-foreground leading-snug">
                {isAr ? 'تنبيهات عند حجز أو تعديل أو تأكيد جلسات التدريب الشخصي.' : 'Alerts when your coach books, reschedules, or confirms PT workouts.'}
              </p>
            </div>
            <Switch
              id="session-updates"
              checked={notificationPreferences.sessionUpdates}
              onCheckedChange={(checked) => handleToggleNotification('sessionUpdates', checked)}
              disabled={isSavingNotifications}
            />
          </div>
        </CardContent>
      </Card>

      {/* Edit Profile Info Form */}
      <Card className="border bg-card/40 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-primary" />
            {isAr ? 'بيانات الحساب' : 'Profile Information'}
          </CardTitle>
          <CardDescription className="text-[11px]">{isAr ? 'تحديث الاسم ورقم الهاتف.' : 'Update your personal contact details.'}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleUpdateProfile} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="memberName" className="text-xs font-bold text-muted-foreground">{isAr ? 'الاسم الكامل' : 'Full Name'}</Label>
              <Input
                id="memberName"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="bg-background"
              />
            </div>
            
            <div className="space-y-1.5">
              <Label htmlFor="memberPhone" className="text-xs font-bold text-muted-foreground">{isAr ? 'رقم الهاتف' : 'Phone Number'}</Label>
              <Input
                id="memberPhone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                className="bg-background font-mono"
              />
            </div>

            {profileError && (
              <div className="bg-secondary border border-border text-muted-foreground p-3 rounded-lg flex items-center gap-2.5 text-xs">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{profileError}</span>
              </div>
            )}

            {profileSuccess && (
              <div className="bg-green-500/10 border border-green-500/20 text-green-600 p-3 rounded-lg flex items-center gap-2.5 text-xs">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Profile updated successfully!</span>
              </div>
            )}

            <Button type="submit" disabled={isUpdatingProfile} className="w-full font-bold">
              {isUpdatingProfile ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ التغييرات' : 'Update Details')}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Link Family Member Card */}
      <Card className="border bg-card/40 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" />
            {isAr ? 'ربط حساب عائلي' : 'Link Family Profile'}
          </CardTitle>
          <CardDescription className="text-[11px]">
            {isAr ? 'اربط حساب أحد أفراد عائلتك للتبديل السريع بين الحسابات.' : "Link a family member's account to easily toggle between profiles."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleLinkFamilyMember} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="linkMemberId" className="text-xs font-bold text-muted-foreground">{isAr ? 'رقم العضوية' : 'Family Member ID'}</Label>
              <Input
                id="linkMemberId"
                type="text"
                placeholder={isInzan ? 'e.g. P20 or Q104' : 'e.g. ST-1092'}
                value={linkMemberId}
                onChange={(e) => setLinkMemberId(e.target.value)}
                required
                className="bg-background"
              />
            </div>
            
            <div className="space-y-1.5">
              <Label htmlFor="linkPhone" className="text-xs font-bold text-muted-foreground">{isAr ? 'رقم هاتف العضو' : 'Family Member Phone'}</Label>
              <Input
                id="linkPhone"
                type="tel"
                placeholder="e.g. +201012345678"
                value={linkPhone}
                onChange={(e) => setLinkPhone(e.target.value)}
                required
                className="bg-background font-mono"
              />
            </div>

            {linkError && (
              <div className="bg-secondary border border-border text-muted-foreground p-3 rounded-lg flex items-center gap-2.5 text-xs">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{linkError}</span>
              </div>
            )}

            {linkSuccess && (
              <div className="bg-green-500/10 border border-green-500/20 text-green-600 p-3 rounded-lg flex items-center gap-2.5 text-xs">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Family profile linked successfully! Switch profiles in the top bar.</span>
              </div>
            )}

            <Button type="submit" disabled={isLinking} className="w-full font-bold">
              {isLinking ? (isAr ? 'جاري الربط...' : 'Linking...') : (isAr ? 'ربط الحساب' : 'Link Account')}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Change Password Form */}
      <Card className="border bg-card/40 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-primary" />
            {isAr ? 'الأمان وكلمة المرور' : 'Security & Password'}
          </CardTitle>
          <CardDescription className="text-[11px]">{isAr ? 'تحديث كلمة مرور حسابك.' : 'Reset your account authentication credentials.'}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleChangePasswordSubmit} className="space-y-4">
            <input type="text" name="username" value={client?.email || ''} autoComplete="username" className="hidden" readOnly tabIndex={-1} aria-hidden="true" />
            <div className="space-y-1.5">
              <Label htmlFor="currPass" className="text-xs font-bold text-muted-foreground">{isAr ? 'كلمة المرور الحالية' : 'Current Password'}</Label>
              <Input
                id="currPass"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
                required
                placeholder="••••••••"
                className="bg-background"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="newPass" className="text-xs font-bold text-muted-foreground">{isAr ? 'كلمة المرور الجديدة' : 'New Password'}</Label>
              <Input
                id="newPass"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                required
                placeholder="••••••••"
                className="bg-background"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="confirmPass" className="text-xs font-bold text-muted-foreground">{isAr ? 'تأكيد كلمة المرور الجديدة' : 'Confirm New Password'}</Label>
              <Input
                id="confirmPass"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                required
                placeholder="••••••••"
                className="bg-background"
              />
            </div>

            {passwordError && (
              <div className="bg-secondary border border-border text-muted-foreground p-3 rounded-lg flex items-center gap-2.5 text-xs">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{passwordError}</span>
              </div>
            )}

            {passwordSuccess && (
              <div className="bg-green-500/10 border border-green-500/20 text-green-600 p-3 rounded-lg flex items-center gap-2.5 text-xs">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>Password updated successfully!</span>
              </div>
            )}

            <Button type="submit" disabled={isUpdatingPassword} className="w-full font-bold">
              {isUpdatingPassword ? (isAr ? 'جاري التحديث...' : 'Updating...') : (isAr ? 'تغيير كلمة المرور' : 'Change Password')}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Sign Out Card */}
      <Card className="border border-destructive/30 bg-card shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-bold flex items-center gap-2 text-foreground">
            <LogOut className="h-4 w-4 text-destructive shrink-0" />
            {isAr ? 'تسجيل الخروج' : 'Sign Out'}
          </CardTitle>
          <CardDescription className="text-[11px] text-muted-foreground">
            {isAr ? 'تسجيل الخروج من حساب العضو على هذا الجهاز.' : 'Log out of your member portal session on this device.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            type="button"
            variant="destructive"
            onClick={logout}
            className="w-full h-11 font-bold gap-2 rounded-xl"
          >
            <LogOut className="h-4 w-4" />
            <span>{isAr ? 'تسجيل الخروج' : 'Log Out'}</span>
          </Button>
        </CardContent>
      </Card>

      {/* Account Deletion Card (Apple App Store Review Compliance Guideline 5.1.1(v) & 2.1) */}
      <Card className="border border-destructive/25 bg-secondary/40 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-bold flex items-center gap-2 text-foreground">
            <Trash2 className="h-4 w-4 text-destructive shrink-0" />
            Delete Account
          </CardTitle>
          <CardDescription className="text-[11px] text-muted-foreground">
            Permanently delete your portal account, login credentials, and access.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-muted-foreground mb-4">
            You can permanently delete your account inside the app at any time. This immediately removes your login credentials and unlinks your portal access.
          </p>
          <Button
            type="button"
            variant="outline"
            className="w-full font-bold border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => {
              setDeleteConfirmText('');
              setDeleteReauthPassword('');
              setNeedsReauthForDelete(false);
              setDeleteAccountError(null);
              setIsDeleteDialogOpen(true);
            }}
          >
            Delete Account
          </Button>
        </CardContent>
      </Card>

      {/* Account Deletion Confirmation Dialog */}
      <Dialog open={isDeleteDialogOpen} onOpenChange={(open) => { if (!isDeletingAccount) setIsDeleteDialogOpen(open); }}>
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-5 w-5" />
              Delete Your Account?
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed pt-1">
              This will permanently delete your login account ({currentUser?.email || client?.email || 'this user'}) and revoke access to your member portal. Active gym memberships can be reviewed with the front desk if needed.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="deleteConfirmInput" className="text-xs font-semibold">
                Type <span className="font-mono font-bold text-destructive">DELETE</span> to confirm
              </Label>
              <Input
                id="deleteConfirmInput"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="DELETE"
                className="font-mono uppercase"
                disabled={isDeletingAccount}
              />
            </div>

            {needsReauthForDelete && (
              <div className="space-y-1.5">
                <Label htmlFor="deleteReauthPassword" className="text-xs font-semibold">
                  Enter your current password to verify deletion
                </Label>
                <Input
                  id="deleteReauthPassword"
                  type="password"
                  value={deleteReauthPassword}
                  onChange={(e) => setDeleteReauthPassword(e.target.value)}
                  placeholder="Current password"
                  autoComplete="current-password"
                  disabled={isDeletingAccount}
                />
              </div>
            )}

            {deleteAccountError && (
              <div className="bg-destructive/10 border border-destructive/30 text-destructive p-3 rounded-lg flex items-center gap-2 text-xs">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{deleteAccountError}</span>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isDeletingAccount}
              onClick={() => setIsDeleteDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isDeletingAccount || deleteConfirmText.trim().toUpperCase() !== 'DELETE'}
              onClick={async () => {
                setDeleteAccountError(null);
                setIsDeletingAccount(true);
                try {
                  const user = auth.currentUser;
                  if (!user) {
                    throw new Error('No active signed-in session found.');
                  }

                  if (needsReauthForDelete) {
                    if (!deleteReauthPassword || !user.email) {
                      throw new Error('Please enter your current password to confirm deletion.');
                    }
                    const cred = EmailAuthProvider.credential(user.email, deleteReauthPassword);
                    await reauthenticateWithCredential(user, cred);
                  }

                  let deletedViaServer = false;
                  try {
                    const idToken = await user.getIdToken(true);
                    const resp = await fetch('/api/member/delete-account', {
                      method: 'POST',
                      headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${idToken}`,
                      },
                    });
                    if (resp.ok) {
                      deletedViaServer = true;
                    } else if (resp.status !== 404) {
                      const errBody = await resp.json().catch(() => ({}));
                      console.warn('[AccountDeletion] Server endpoint error, falling back to direct cleanup:', errBody?.error || resp.status);
                    }
                  } catch (apiErr) {
                    console.warn('[AccountDeletion] Server endpoint unreachable, falling back to direct cleanup:', apiErr);
                  }

                  if (!deletedViaServer) {
                    const nowIso = new Date().toISOString();
                    // Record audit trail for facility records (best-effort)
                    try {
                      await addDoc(collection(db, 'passwordResetRequests'), {
                        type: 'ACCOUNT_DELETION',
                        uid: user.uid,
                        clientId: client?.id || '',
                        clientName: client?.name || '',
                        memberId: client?.memberId || '',
                        email: currentUser?.email || user.email || '',
                        phone: client?.phone || '',
                        status: 'completed',
                        requestedAt: nowIso,
                        deletedAt: nowIso,
                      });
                    } catch (auditErr) {
                      console.warn('[AccountDeletion] Audit record skipped:', auditErr);
                    }

                    // Scrub PII & mark client profile permanently deleted so resolve-email never resurrects it
                    if (client?.id) {
                      await updateDoc(doc(db, 'clients', client.id), {
                        accountDeleted: true,
                        deletedAt: nowIso,
                        deletedMemberId: String(client.memberId || ''),
                        status: 'Deleted',
                        onboardingPending: false,
                        portalUserId: '',
                        email: '',
                        authEmail: '',
                        phone: '',
                        normalized_phone: '',
                        memberId: '',
                        barcode: '',
                        secondaryBarcodes: [],
                        expoPushToken: '',
                        fcmToken: '',
                        updatedAt: nowIso,
                      });
                    }

                    // Remove users/{uid} portal doc and Firebase Auth credentials
                    const userDocSnap = await getDoc(doc(db, 'users', user.uid));
                    if (userDocSnap.exists()) {
                      await deleteDoc(doc(db, 'users', user.uid));
                    }
                    await deleteUser(user);
                  }

                  clearMobileAuthSession();
                  try {
                    localStorage.removeItem('mitrixo_saved_login_email');
                    localStorage.removeItem('mitrixo_saved_login_member_id');
                  } catch {}
                  toast.success('Your account has been permanently deleted.');
                  setIsDeleteDialogOpen(false);
                  await logout();
                } catch (err: any) {
                  if (err?.code === 'auth/requires-recent-login') {
                    setNeedsReauthForDelete(true);
                    setDeleteAccountError('For security, please enter your current password and click Delete Permanently again.');
                  } else if (err?.code === 'auth/wrong-password' || err?.code === 'auth/invalid-credential') {
                    setDeleteAccountError('Incorrect password. Please try again.');
                  } else {
                    console.error('[AccountDeletion] Error:', err);
                    setDeleteAccountError(err?.message || 'Could not delete account. Please try again.');
                  }
                } finally {
                  setIsDeletingAccount(false);
                }
              }}
            >
              {isDeletingAccount ? 'Deleting...' : 'Delete Permanently'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

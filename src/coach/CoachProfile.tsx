import React, { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { db, auth } from '../firebase';
import { collection, doc, getDocs, setDoc } from 'firebase/firestore';
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'firebase/auth';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  User as UserIcon, Copy, CheckCircle2, LogOut, Sun, Moon, Phone, Award,
  Sparkles, Languages, Instagram, Plus, X, Upload, Lock, Eye, ShieldCheck
} from 'lucide-react';
import { toast } from 'sonner';

const PRESET_SPECIALTIES = [
  'Strength & Conditioning',
  'Hypertrophy',
  'Fat Loss & Body Recomp',
  'Calisthenics',
  'Mobility & Rehab',
  'Olympic Lifting',
  'Boxing / MMA',
  'Athletic Performance',
  'Youth Training',
];

const PRESET_LANGUAGES = ['Arabic', 'English', 'French', 'German', 'Spanish'];

function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSize = 320;
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result || ''));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => reject(new Error('Could not decode selected image'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

export default function CoachProfile() {
  const { currentUser, updateUser, submitPasswordResetRequest, logout } = useAuth();
  const { theme, toggleTheme, themeLocked } = useTheme();

  // Declare all state hooks first
  const [name, setName] = useState(currentUser?.name || '');
  const [phone, setPhone] = useState(currentUser?.phone || '');
  const [photoURL, setPhotoURL] = useState(currentUser?.photoURL || '');
  const [headline, setHeadline] = useState(currentUser?.headline || '');
  const [bio, setBio] = useState(currentUser?.bio || '');
  const [yearsExperience, setYearsExperience] = useState<string>(
    currentUser?.yearsExperience !== undefined ? String(currentUser.yearsExperience) : ''
  );
  const [instagramHandle, setInstagramHandle] = useState(currentUser?.instagramHandle || '');
  const [specialties, setSpecialties] = useState<string[]>(
    Array.isArray(currentUser?.specialties) ? currentUser.specialties : []
  );
  const [certifications, setCertifications] = useState<string[]>(
    Array.isArray(currentUser?.certifications) ? currentUser.certifications : []
  );
  const [languages, setLanguages] = useState<string[]>(
    Array.isArray(currentUser?.languages) && currentUser.languages.length > 0 ? currentUser.languages : ['Arabic', 'English']
  );
  const [customSpecInput, setCustomSpecInput] = useState('');
  const [customCertInput, setCustomCertInput] = useState('');
  const [linkedCoachDocId, setLinkedCoachDocId] = useState<string>(currentUser?.coachDocId || '');

  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [resetRequested, setResetRequested] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [isUpdatingPwd, setIsUpdatingPwd] = useState(false);

  // Hydrate missing public coach fields from `coaches` collection if any
  useEffect(() => {
    if (!currentUser) return;
    let active = true;
    (async () => {
      try {
        const snap = await getDocs(collection(db, 'coaches'));
        const uid = currentUser.id;
        const emailLower = (currentUser.email || '').trim().toLowerCase();
        const coachCode = (currentUser.coachId || currentUser.customId || '').trim().toUpperCase();
        const nameLower = (currentUser.name || '').trim().toLowerCase();

        const match = snap.docs.find((d) => {
          const data = d.data() as any;
          if (currentUser.coachDocId && d.id === currentUser.coachDocId) return true;
          if (d.id === uid || data.userId === uid) return true;
          if (emailLower && String(data.email || '').trim().toLowerCase() === emailLower) return true;
          if (coachCode && String(data.coachId || data.customId || '').trim().toUpperCase() === coachCode) return true;
          if (nameLower && String(data.name || '').trim().toLowerCase() === nameLower) return true;
          return false;
        });

        if (!active || !match) return;
        setLinkedCoachDocId(match.id);
        const c = match.data() as any;
        setPhone((prev) => prev || c.phone || '');
        setPhotoURL((prev) => prev || c.photoURL || '');
        setHeadline((prev) => prev || c.headline || c.specialty || '');
        setBio((prev) => prev || c.bio || '');
        setYearsExperience((prev) => prev || (c.yearsExperience ? String(c.yearsExperience) : ''));
        setInstagramHandle((prev) => prev || c.instagramHandle || '');
        if ((!currentUser.specialties || currentUser.specialties.length === 0) && Array.isArray(c.specialties)) {
          setSpecialties(c.specialties);
        }
        if ((!currentUser.certifications || currentUser.certifications.length === 0) && Array.isArray(c.certifications)) {
          setCertifications(c.certifications);
        }
        if ((!currentUser.languages || currentUser.languages.length === 0) && Array.isArray(c.languages)) {
          setLanguages(c.languages);
        }
      } catch (err) {
        console.warn('CoachProfile coach doc hydration warning:', err);
      }
    })();
    return () => { active = false; };
  }, [currentUser?.id]);

  const toggleTag = (list: string[], setList: React.Dispatch<React.SetStateAction<string[]>>, value: string) => {
    const clean = value.trim();
    if (!clean) return;
    setList((prev) => (prev.includes(clean) ? prev.filter((item) => item !== clean) : [...prev, clean]));
  };

  const addCustomTag = (
    input: string,
    setInput: React.Dispatch<React.SetStateAction<string>>,
    setList: React.Dispatch<React.SetStateAction<string[]>>
  ) => {
    const clean = input.trim();
    if (!clean) return;
    setList((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setInput('');
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setPhotoURL(dataUrl);
      toast.success('Photo ready — tap Save Profile to publish to your members.');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load image');
    }
  };

  const handleSave = async () => {
    if (!currentUser || !name.trim()) {
      setError('Full name is required.');
      return;
    }
    setError('');
    setIsSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const parsedYears = yearsExperience.trim() ? Math.max(0, Number(yearsExperience)) : undefined;
      const cleanPhone = phone.trim();
      const targetCoachDocId = linkedCoachDocId || currentUser.coachDocId || currentUser.id;
      const primarySpecialty = headline.trim() || specialties[0] || currentUser.jobTitle || 'Personal Trainer';

      const userPayload: Record<string, any> = {
        name: name.trim(),
        phone: cleanPhone,
        photoURL: photoURL.trim(),
        headline: headline.trim(),
        bio: bio.trim(),
        specialties,
        certifications,
        languages,
        instagramHandle: instagramHandle.trim().replace(/^@/, ''),
        coachDocId: targetCoachDocId,
        updatedAt: nowIso,
      };
      if (parsedYears !== undefined && !isNaN(parsedYears)) {
        userPayload.yearsExperience = parsedYears;
      }

      await updateUser(currentUser.id, userPayload);

      // Sync to public `coaches/{id}` doc so Member Portal sees updates live via onSnapshot
      await setDoc(
        doc(db, 'coaches', targetCoachDocId),
        {
          userId: currentUser.id,
          name: name.trim(),
          email: (currentUser.email || '').trim().toLowerCase(),
          coachId: currentUser.coachId || currentUser.customId || '',
          phone: cleanPhone,
          photoURL: photoURL.trim(),
          headline: headline.trim(),
          specialty: primarySpecialty,
          bio: bio.trim(),
          specialties,
          certifications,
          languages,
          instagramHandle: instagramHandle.trim().replace(/^@/, ''),
          ...(parsedYears !== undefined && !isNaN(parsedYears) ? { yearsExperience: parsedYears } : {}),
          active: true,
          status: 'Active',
          updatedAt: nowIso,
        },
        { merge: true }
      );
      setLinkedCoachDocId(targetCoachDocId);
      setSaved(true);
      toast.success('Coach profile updated! Assigned members see your updated details immediately.');
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      toast.error(msg || 'Failed to save profile');
    } finally {
      setIsSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPwd || newPwd.length < 6) {
      toast.error('New password must be at least 6 characters.');
      return;
    }
    if (newPwd !== confirmPwd) {
      toast.error('New passwords do not match.');
      return;
    }
    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.email) {
      toast.error('No signed-in Firebase user found.');
      return;
    }
    setIsUpdatingPwd(true);
    try {
      if (currentPwd) {
        const cred = EmailAuthProvider.credential(fbUser.email, currentPwd);
        await reauthenticateWithCredential(fbUser, cred);
      }
      await updatePassword(fbUser, newPwd);
      setCurrentPwd('');
      setNewPwd('');
      setConfirmPwd('');
      toast.success('Password updated successfully!');
    } catch (err: any) {
      toast.error(err?.message || 'Could not update password. Enter your current password and try again.');
    } finally {
      setIsUpdatingPwd(false);
    }
  };

  const handlePasswordReset = async () => {
    if (!currentUser?.email) return;
    try {
      await submitPasswordResetRequest(currentUser.email, currentUser.name);
      setResetRequested(true);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const copyCoachId = () => {
    if (currentUser?.coachId) {
      navigator.clipboard.writeText(currentUser.coachId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const completionScore = [
    Boolean(name.trim()),
    Boolean(phone.trim()),
    Boolean(headline.trim()),
    Boolean(bio.trim()),
    specialties.length > 0,
    certifications.length > 0 || Boolean(photoURL.trim()),
  ].filter(Boolean).length;
  const completionPct = Math.round((completionScore / 6) * 100);

  return (
    <div className="space-y-5 max-w-2xl mx-auto pb-8 animate-in fade-in duration-300">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-black tracking-tight flex items-center gap-2">
            <UserIcon className="h-6 w-6 text-primary" /> Coach Profile & Bio
          </h2>
          <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
            Your phone number works for login, and your details appear live to your assigned members.
          </p>
        </div>
        <Button
          variant="destructive"
          size="sm"
          onClick={logout}
          className="h-10 px-4 font-bold gap-2 rounded-xl shadow-sm shrink-0"
        >
          <LogOut className="h-4 w-4" />
          <span className="hidden sm:inline">Log Out</span>
        </Button>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

      {/* Profile Completeness & Live Member Card Preview */}
      <Card className="overflow-hidden border-primary/25 bg-gradient-to-br from-zinc-950 via-zinc-900 to-black text-white shadow-xl">
        <CardContent className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-bold uppercase tracking-widest text-zinc-300">
              <Eye className="h-3.5 w-3.5 text-emerald-400" /> Live Member Portal Card Preview
            </span>
            <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-mono text-[10px]">
              {completionPct}% Complete
            </Badge>
          </div>

          <div className="flex items-start gap-4">
            <div className="h-16 w-16 rounded-2xl bg-zinc-800 border border-zinc-700 overflow-hidden flex items-center justify-center shrink-0 text-xl font-black">
              {photoURL ? (
                <img src={photoURL} alt={name || 'Coach'} className="h-full w-full object-cover" referrerPolicy="no-referrer" />
              ) : (
                (name || 'C').charAt(0).toUpperCase()
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-lg font-black text-white truncate">{name || 'Coach Name'}</h3>
                {currentUser?.coachId && (
                  <Badge variant="outline" className="text-[10px] font-mono border-zinc-700 text-zinc-300">
                    {currentUser.coachId}
                  </Badge>
                )}
              </div>
              <p className="text-xs font-semibold text-emerald-400">
                {headline || 'Add your coaching specialty headline...'}
                {yearsExperience ? ` • ${yearsExperience} yrs exp` : ''}
              </p>
              <p className="text-xs text-zinc-300/90 line-clamp-2">
                {bio || 'Share your training philosophy, background, and what members can expect working with you.'}
              </p>
            </div>
          </div>

          {(specialties.length > 0 || certifications.length > 0) && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {specialties.slice(0, 4).map((sp) => (
                <Badge key={sp} className="bg-white/10 text-zinc-100 border-white/15 text-[10px] font-semibold">
                  {sp}
                </Badge>
              ))}
              {certifications.slice(0, 3).map((cert) => (
                <Badge key={cert} className="bg-amber-500/15 text-amber-300 border-amber-500/30 text-[10px] font-semibold">
                  <Award className="h-2.5 w-2.5 mr-1" /> {cert}
                </Badge>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Account Identity & Phone Login Card */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Login & Contact Identity</CardTitle>
          <CardDescription>Log in anytime with your Phone Number, Coach ID, or Work Email.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between p-3 bg-muted/60 rounded-xl border">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Coach ID</p>
              <p className="text-xl font-mono font-black text-primary">{currentUser?.coachId || currentUser?.customId || '—'}</p>
            </div>
            <div className="flex items-center gap-2">
              {currentUser?.branch && <Badge variant="outline">{currentUser.branch}</Badge>}
              {currentUser?.coachId && (
                <Button variant="outline" size="sm" onClick={copyCoachId} className="gap-1.5">
                  {copied ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : <Copy className="h-4 w-4" />}
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <Label>Full Name *</Label>
              <Input value={name} onChange={e => setName(e.target.value)} placeholder="Coach Name" />
            </div>
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5">
                <Phone className="h-3.5 w-3.5 text-primary" /> Mobile Phone (For Login & Members)
              </Label>
              <Input
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="e.g. 01151714366"
                inputMode="tel"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <Label>Profile Photo</Label>
              <div className="flex items-center gap-2">
                <Input
                  value={photoURL}
                  onChange={e => setPhotoURL(e.target.value)}
                  placeholder="Paste image URL or upload"
                  className="text-xs"
                />
                <label className="inline-flex items-center gap-1.5 px-3 h-9 rounded-md border bg-muted/50 hover:bg-muted cursor-pointer text-xs font-semibold shrink-0">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Upload</span>
                  <input type="file" accept="image/*" onChange={handlePhotoUpload} className="hidden" />
                </label>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5">
                <Instagram className="h-3.5 w-3.5 text-pink-500" /> Instagram Handle
              </Label>
              <Input
                value={instagramHandle}
                onChange={e => setInstagramHandle(e.target.value)}
                placeholder="@coach.inzan"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-muted-foreground pt-1">
            <span>Account Email:</span>
            <span className="font-mono text-foreground">{currentUser?.email}</span>
          </div>
        </CardContent>
      </Card>

      {/* Coaching Bio, Specialties & Certifications */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" /> Coaching Bio & Credentials
          </CardTitle>
          <CardDescription>Members see this when you are assigned as their coach.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="sm:col-span-2 space-y-1.5">
              <Label>Professional Headline</Label>
              <Input
                value={headline}
                onChange={e => setHeadline(e.target.value)}
                placeholder="e.g. Head Strength & Conditioning Coach"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Years Experience</Label>
              <Input
                type="number"
                min={0}
                max={50}
                value={yearsExperience}
                onChange={e => setYearsExperience(e.target.value)}
                placeholder="e.g. 6"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Coaching Bio & Training Philosophy</Label>
            <Textarea
              value={bio}
              onChange={e => setBio(e.target.value)}
              rows={3}
              placeholder="Tell your athletes about your coaching style, athlete focus, and achievements..."
            />
          </div>

          <div className="space-y-2">
            <Label>Specialties</Label>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_SPECIALTIES.map((sp) => {
                const selected = specialties.includes(sp);
                return (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => toggleTag(specialties, setSpecialties, sp)}
                    className={`text-xs px-2.5 py-1 rounded-lg border font-semibold transition-all ${
                      selected
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-muted/40 hover:bg-muted text-muted-foreground border-border'
                    }`}
                  >
                    {selected ? '✓ ' : '+ '}{sp}
                  </button>
                );
              })}
              {specialties
                .filter((s) => !PRESET_SPECIALTIES.includes(s))
                .map((sp) => (
                  <Badge key={sp} className="gap-1 px-2.5 py-1">
                    {sp}
                    <button type="button" onClick={() => toggleTag(specialties, setSpecialties, sp)}>
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                ))}
            </div>
            <div className="flex gap-2">
              <Input
                value={customSpecInput}
                onChange={e => setCustomSpecInput(e.target.value)}
                placeholder="Add custom specialty..."
                className="h-8 text-xs"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomTag(customSpecInput, setCustomSpecInput, setSpecialties);
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => addCustomTag(customSpecInput, setCustomSpecInput, setSpecialties)}
                className="h-8 px-3 text-xs"
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Add
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <Label className="flex items-center gap-1.5">
              <Award className="h-3.5 w-3.5 text-amber-500" /> Certifications
            </Label>
            <div className="flex flex-wrap gap-1.5">
              {certifications.map((cert) => (
                <Badge key={cert} variant="secondary" className="gap-1.5 px-2.5 py-1">
                  {cert}
                  <button type="button" onClick={() => toggleTag(certifications, setCertifications, cert)}>
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              ))}
              {certifications.length === 0 && (
                <span className="text-xs text-muted-foreground">No certifications added yet (e.g. CSCS, NASM-CPT, ISSA).</span>
              )}
            </div>
            <div className="flex gap-2">
              <Input
                value={customCertInput}
                onChange={e => setCustomCertInput(e.target.value)}
                placeholder="e.g. NASM-CPT, CSCS, Precision Nutrition L1..."
                className="h-8 text-xs"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomTag(customCertInput, setCustomCertInput, setCertifications);
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => addCustomTag(customCertInput, setCustomCertInput, setCertifications)}
                className="h-8 px-3 text-xs"
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Add
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <Label className="flex items-center gap-1.5">
              <Languages className="h-3.5 w-3.5 text-primary" /> Languages Spoken
            </Label>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_LANGUAGES.map((lang) => {
                const selected = languages.includes(lang);
                return (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => toggleTag(languages, setLanguages, lang)}
                    className={`text-xs px-2.5 py-1 rounded-lg border font-semibold transition-all ${
                      selected
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-muted/40 hover:bg-muted text-muted-foreground border-border'
                    }`}
                  >
                    {selected ? '✓ ' : '+ '}{lang}
                  </button>
                );
              })}
            </div>
          </div>

          <Button onClick={handleSave} disabled={isSaving || !name.trim()} className="w-full h-11 font-bold text-sm rounded-xl shadow-sm">
            {saved ? (
              <span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" /> Profile Saved & Live!</span>
            ) : isSaving ? 'Saving Profile...' : 'Save Coach Profile'}
          </Button>
        </CardContent>
      </Card>

      {/* Security & Password */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Lock className="h-4 w-4 text-primary" /> Security & Password
          </CardTitle>
          <CardDescription>Update your login password directly or send a reset request.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleChangePassword} className="space-y-3">
            <Input
              type="password"
              placeholder="Current password"
              value={currentPwd}
              onChange={e => setCurrentPwd(e.target.value)}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Input
                type="password"
                placeholder="New password (min 6 chars)"
                value={newPwd}
                onChange={e => setNewPwd(e.target.value)}
              />
              <Input
                type="password"
                placeholder="Confirm new password"
                value={confirmPwd}
                onChange={e => setConfirmPwd(e.target.value)}
              />
            </div>
            <Button type="submit" variant="secondary" disabled={isUpdatingPwd} className="w-full font-semibold">
              {isUpdatingPwd ? 'Updating Password...' : 'Update Password'}
            </Button>
          </form>

          <div className="pt-2 border-t">
            {resetRequested ? (
              <div className="flex items-center gap-2 text-emerald-600 text-sm">
                <CheckCircle2 className="h-4 w-4" />
                <span>Admin reset request submitted.</span>
              </div>
            ) : (
              <Button variant="ghost" size="sm" onClick={handlePasswordReset} className="w-full text-xs text-muted-foreground">
                Forgot current password? Request Admin Password Reset
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card className="border-destructive/30">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Session & Display</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {!themeLocked && (
            <Button
              type="button"
              variant="outline"
              onClick={toggleTheme}
              className="w-full h-11 font-semibold gap-2 rounded-xl"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              <span>{theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</span>
            </Button>
          )}
          <Button
            type="button"
            variant="destructive"
            onClick={logout}
            className="w-full h-12 font-bold gap-2 rounded-xl text-sm shadow-sm"
          >
            <LogOut className="h-4 w-4" />
            <span>Log Out of Coach Portal</span>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

import React, { useRef, useState } from 'react';
import { addDoc, collection, getDocs } from 'firebase/firestore';
import { Camera, Dumbbell, Loader2, Plus, Upload, Video } from 'lucide-react';
import { toast } from 'sonner';
import { db } from '../firebase';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FULL_EXERCISE_CATALOG, type ExerciseCatalogItem, type ExerciseCategory, type ExerciseEquipment } from '../data/exerciseLibraryData';

const CATEGORIES: ExerciseCategory[] = [
  'Calisthenics',
  'Chest',
  'Back',
  'Legs',
  'Shoulders',
  'Arms & Core',
  'Conditioning',
];

const EQUIPMENTS: ExerciseEquipment[] = [
  'Bodyweight',
  'Barbell',
  'Dumbbell',
  'Cable',
  'Machine',
  'Kettlebell',
  'Bands & Rings',
];

async function compressImageFileToDataUrl(file: File, maxDim = 480, quality = 0.72): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable'));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export interface AddCustomExerciseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultName?: string;
  defaultCategory?: ExerciseCategory;
  currentUserId?: string;
  currentUserName?: string;
  onCreated?: (item: ExerciseCatalogItem & { isCustom?: boolean; createdByName?: string }) => void;
}

export const AddCustomExerciseDialog: React.FC<AddCustomExerciseDialogProps> = ({
  open,
  onOpenChange,
  defaultName = '',
  defaultCategory = 'Calisthenics',
  currentUserId = '',
  currentUserName = 'Coach',
  onCreated,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(defaultName);
  const [category, setCategory] = useState<ExerciseCategory>(defaultCategory);
  const [equipment, setEquipment] = useState<ExerciseEquipment>('Bodyweight');
  const [gifUrl, setGifUrl] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [instructions, setInstructions] = useState('');
  const [saving, setSaving] = useState(false);

  React.useEffect(() => {
    if (open) {
      if (defaultName) setName(defaultName);
      setCategory(defaultCategory);
    }
  }, [open, defaultName, defaultCategory]);

  const handlePhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file, 480, 0.72);
      setGifUrl(compressed);
      toast.success('Photo compressed & ready!');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to process photo');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleSave = async () => {
    const cleanName = name.trim();
    if (!cleanName) {
      toast.error('Please enter an exercise name.');
      return;
    }
    setSaving(true);
    try {
      const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const targetNorm = normName(cleanName);
      const builtinDup = FULL_EXERCISE_CATALOG.find((ex) => normName(ex.name) === targetNorm);
      if (builtinDup) {
        toast.error(`"${builtinDup.name}" already exists in the built-in Exercise Library.`);
        setSaving(false);
        return;
      }
      const existingSnap = await getDocs(collection(db, 'exerciseLibrary')).catch(() => null);
      const customDup = existingSnap?.docs.find((d) => normName(String(d.data()?.name || '')) === targetNorm);
      if (customDup) {
        toast.error(`"${String(customDup.data()?.name || cleanName)}" already exists in the custom Exercise Library.`);
        setSaving(false);
        return;
      }

      const cues = instructions
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);

      const payload = {
        name: cleanName,
        category,
        equipment,
        gifUrl: gifUrl.trim() || '',
        videoUrl: videoUrl.trim() || '',
        bodyPart: category.toLowerCase(),
        target: category.toLowerCase(),
        instructions: cues,
        isCustom: true,
        createdById: currentUserId,
        createdByName: currentUserName,
        createdAt: new Date().toISOString(),
      };

      const docRef = await addDoc(collection(db, 'exerciseLibrary'), payload);
      const createdItem: ExerciseCatalogItem & { isCustom?: boolean; createdByName?: string; videoUrl?: string } = {
        id: docRef.id,
        name: cleanName,
        category,
        equipment,
        target: category.toLowerCase(),
        gifUrl: payload.gifUrl,
        videoUrl: payload.videoUrl,
        instructions: cues,
        isCustom: true,
        createdByName: currentUserName,
      };
      onCreated?.(createdItem);
      toast.success(`Added "${cleanName}" to the shared club Exercise Library!`);
      setName('');
      setGifUrl('');
      setVideoUrl('');
      setInstructions('');
      onOpenChange(false);
    } catch (err: any) {
      console.error('[AddCustomExerciseDialog] Failed to save custom exercise:', err);
      toast.error(err?.message || 'Failed to add custom exercise.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] sm:max-w-lg rounded-3xl p-6 bg-card border">
        <DialogHeader>
          <DialogTitle className="text-lg font-black uppercase tracking-tight flex items-center gap-2">
            <Dumbbell className="h-5 w-5 text-emerald-500" />
            Add Custom Exercise
          </DialogTitle>
          <DialogDescription className="text-xs">
            Saves permanently to the shared club library so every coach can search and assign it immediately.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3.5 py-2">
          <div className="space-y-1.5">
            <Label className="text-xs font-bold">Exercise Name *</Label>
            <Input
              placeholder="e.g. Tuck Planche Hold, Dragon Flag, Weighted Dip"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-10 rounded-xl"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Category</Label>
              <Select value={category} onValueChange={(v) => setCategory(v as ExerciseCategory)}>
                <SelectTrigger className="h-10 rounded-xl">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Equipment</Label>
              <Select value={equipment} onValueChange={(v) => setEquipment(v as ExerciseEquipment)}>
                <SelectTrigger className="h-10 rounded-xl">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EQUIPMENTS.map((eq) => (
                    <SelectItem key={eq} value={eq}>
                      {eq}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-bold">Photo / GIF (Optional)</Label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={handlePhotoPick}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileRef.current?.click()}
                className="h-9 text-xs font-bold rounded-xl"
              >
                <Camera className="h-3.5 w-3.5 mr-1.5" /> Take / Upload Photo
              </Button>
              <span className="text-[10px] text-muted-foreground">or paste Image/GIF URL below</span>
            </div>
            <Input
              placeholder="https://... (optional image or GIF link)"
              value={gifUrl.startsWith('data:') ? '[Uploaded Compressed Photo]' : gifUrl}
              onChange={(e) => setGifUrl(e.target.value)}
              className="h-9 rounded-xl text-xs"
            />
            {gifUrl && (
              <div className="flex items-center gap-3 pt-1">
                <img src={gifUrl} alt="Preview" className="h-16 w-16 rounded-xl object-cover border bg-white" />
                <Button type="button" variant="ghost" size="sm" onClick={() => setGifUrl('')} className="text-xs text-rose-500">
                  Remove
                </Button>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-bold flex items-center gap-1.5">
              <Video className="h-3.5 w-3.5" /> Video URL (Optional)
            </Label>
            <Input
              placeholder="https://... (mp4, YouTube, or demo video link)"
              value={videoUrl}
              onChange={(e) => setVideoUrl(e.target.value)}
              className="h-9 rounded-xl text-xs"
            />
            {videoUrl && /\.(mp4|webm|mov)(\?|$)/i.test(videoUrl) && (
              <video src={videoUrl} controls className="w-full max-h-40 rounded-xl border bg-black mt-1" />
            )}
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-bold">Coaching Cues / Instructions (one per line)</Label>
            <Textarea
              rows={3}
              placeholder="Lock elbows straight&#10;Protract scapulae&#10;Hold 10–15 seconds per set"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              className="rounded-xl text-xs"
            />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" onClick={handleSave} disabled={saving} className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold">
            {saving ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Plus className="h-4 w-4 mr-1.5" />}
            Save to Shared Library
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default AddCustomExerciseDialog;

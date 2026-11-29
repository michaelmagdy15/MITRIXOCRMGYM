import React, { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Star, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { db } from '../../firebase';
import { addDoc, collection, doc, updateDoc } from 'firebase/firestore';
import { Session } from '../../types';

export interface ClassRatingTarget {
  id: string;
  name: string;
  instructorId?: string;
  instructorName?: string;
  date?: string;
}

interface SessionRatingDialogProps {
  session?: Session | null;
  classTarget?: ClassRatingTarget | null;
  client?: { id: string; name?: string } | null;
  onSubmitted?: (rating: number) => void;
  onOpenChange: (open: boolean) => void;
}

export function SessionRatingDialog({
  session,
  classTarget,
  client,
  onSubmitted,
  onOpenChange,
}: SessionRatingDialogProps) {
  const [rating, setRating] = useState<number>(0);
  const [feedback, setFeedback] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hoveredRating, setHoveredRating] = useState<number>(0);

  const isOpen = Boolean(session || classTarget);

  useEffect(() => {
    if (session) {
      setRating(session.rating || 0);
      setFeedback('');
    } else if (classTarget) {
      setRating(0);
      setFeedback('');
    }
  }, [session?.id, classTarget?.id]);

  const handleSubmit = async () => {
    if ((!session && !classTarget) || rating === 0) return;

    setIsSubmitting(true);
    try {
      const nowIso = new Date().toISOString();
      const targetId = classTarget ? classTarget.id : session!.id;
      const targetType: 'pt' | 'class' = classTarget ? 'class' : 'pt';
      const coachId = classTarget ? (classTarget.instructorId || '') : (session!.coachId || '');
      const coachName = classTarget ? (classTarget.instructorName || 'Instructor') : (session!.coachName || 'Coach');
      const clientId = client?.id || session?.clientId || '';
      const clientName = client?.name || session?.clientName || 'Member';

      // Store confidential written comment ONLY in management-restricted `sessionFeedback` collection
      await addDoc(collection(db, 'sessionFeedback'), {
        sessionId: targetId,
        sessionType: targetType,
        sessionTitle: classTarget ? classTarget.name : (session?.type || 'Personal Training'),
        sessionDate: classTarget ? (classTarget.date || nowIso.slice(0, 10)) : (session?.date || nowIso.slice(0, 10)),
        coachId,
        coachName,
        clientId,
        clientName,
        rating,
        comment: feedback.trim(),
        createdAt: nowIso,
      });

      // Store ONLY numeric star rating on the public session/booking record (NEVER written comment text)
      if (classTarget && clientId) {
        await updateDoc(doc(db, 'classBookings', `${classTarget.id}_${clientId}`), {
          rating,
          ratedAt: nowIso,
          updatedAt: nowIso,
        }).catch(() => {});
      } else if (session) {
        await updateDoc(doc(db, 'sessions', session.id), {
          rating,
          ratedAt: nowIso,
          updatedAt: nowIso,
        });
      }

      toast.success('Thank you! Your confidential rating has been sent to Management.');
      onSubmitted?.(rating);
      onOpenChange(false);
    } catch (error) {
      console.error('Error submitting rating:', error);
      toast.error('Failed to submit rating. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[430px]">
        <DialogHeader>
          <DialogTitle>
            {classTarget ? `Rate Class: ${classTarget.name}` : 'Rate Your Training Session'}
          </DialogTitle>
          <DialogDescription>
            {classTarget
              ? `How was ${classTarget.name}${classTarget.instructorName ? ` with ${classTarget.instructorName}` : ''}?`
              : 'How was your personal training session?'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2 flex flex-col items-center">
          <div className="flex gap-2">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                className="transition-transform hover:scale-110 focus:outline-none"
                onMouseEnter={() => setHoveredRating(star)}
                onMouseLeave={() => setHoveredRating(0)}
                onClick={() => setRating(star)}
              >
                <Star
                  className={`h-10 w-10 ${
                    (hoveredRating || rating) >= star
                      ? 'fill-yellow-400 text-yellow-400'
                      : 'text-muted-foreground/30'
                  } transition-colors`}
                />
              </button>
            ))}
          </div>

          <div className="w-full rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 flex items-start gap-2.5 text-left">
            <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              <strong className="text-foreground">100% Confidential Feedback:</strong> Your written comment goes strictly to Management &amp; Fitness Manager and is never shared with your coach.
            </p>
          </div>

          <div className="w-full space-y-2">
            <Textarea
              placeholder="Write private feedback for Management / Fitness Manager... (Optional)"
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              className="h-24 resize-none"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={isSubmitting || rating === 0}>
            {isSubmitting ? 'Submitting...' : 'Submit Private Rating'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

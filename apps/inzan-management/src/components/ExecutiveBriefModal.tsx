import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Copy, Mail, RefreshCw, Sparkles } from 'lucide-react';
import type { ExecutiveBriefRecord } from '@shared/types';
import { api } from '../lib/api';
import { Button, Modal, SectionEyebrow } from './ui';

export function ExecutiveBriefModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [brief, setBrief] = useState<ExecutiveBriefRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    void api
      .getExecutiveBrief()
      .then((res) => setBrief(res.brief))
      .catch((err) => toast.error(err instanceof Error ? err.message : 'Failed loading brief'))
      .finally(() => setLoading(false));
  }, [open]);

  const handleCopy = async () => {
    if (!brief) return;
    try {
      await navigator.clipboard.writeText(brief.markdownText);
      toast.success('WhatsApp-formatted Executive Brief copied');
    } catch {
      toast.error('Clipboard copy failed');
    }
  };

  const handleRegenerateAndSend = async () => {
    setSending(true);
    try {
      const res = await api.sendExecutiveBrief();
      setBrief(res.brief);
      toast.success(`Brief regenerated (${res.brief.deliveryStatus})`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not send brief');
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Executive Morning Brief"
      subtitle="Automated daily digest (06:00 UTC cron) · WhatsApp & Email ready"
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4">
        {loading ? (
          <div className="h-1.5 w-full rounded-full bg-[var(--secondary)] overflow-hidden">
            <div className="h-full w-1/2 bg-[var(--inzan-gold)] animate-pulse" />
          </div>
        ) : brief ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SectionEyebrow accent="gold">{brief.briefDate}</SectionEyebrow>
              <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--secondary)] text-[var(--muted-foreground)]">
                Status: {brief.deliveryStatus}
              </span>
            </div>
            <p className="text-sm font-bold">{brief.subject}</p>
            <pre className="p-4 rounded-xl border border-[var(--border)] bg-[var(--background)] text-xs whitespace-pre-wrap font-sans leading-relaxed max-h-96 overflow-y-auto">
              {brief.markdownText}
            </pre>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button variant="outline" size="sm" onClick={() => void handleCopy()}>
                <Copy className="w-3.5 h-3.5" /> Copy for WhatsApp
              </Button>
              <Button
                size="sm"
                onClick={() => void handleRegenerateAndSend()}
                disabled={sending}
              >
                {sending ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Mail className="w-3.5 h-3.5" />
                )}
                {sending ? 'Regenerating...' : 'Refresh & Email Executives'}
              </Button>
            </div>
          </>
        ) : (
          <p className="text-xs text-[var(--muted-foreground)] flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-[var(--inzan-gold)]" /> No brief generated yet.
          </p>
        )}
      </div>
    </Modal>
  );
}

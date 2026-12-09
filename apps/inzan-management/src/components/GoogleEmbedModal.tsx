import { Copy, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { parseGoogleResourceUrl } from '@shared/googleUrls';
import { Button, Modal } from './ui';

export function GoogleEmbedModal({
  open,
  onClose,
  title,
  url,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  url: string | null;
}) {
  if (!open || !url) return null;
  const parsed = parseGoogleResourceUrl(url);

  const handleCopy = () => {
    navigator.clipboard.writeText(url).then(
      () => toast.success('Link copied to clipboard'),
      () => toast.error('Could not copy link')
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle={`${parsed.label} · Inline Workspace Preview`}
      maxWidth="max-w-5xl"
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
          <span className="text-xs text-[var(--muted-foreground)] truncate max-w-full sm:max-w-xl">
            {url}
          </span>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Button variant="secondary" size="sm" onClick={handleCopy} className="flex-1 sm:flex-initial">
              <Copy className="w-3.5 h-3.5" /> Copy Link
            </Button>
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 h-9 sm:h-8 px-3 text-xs font-medium rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Open in Google
            </a>
          </div>
        </div>

        {parsed.embedUrl ? (
          <div className="rounded-xl overflow-hidden border border-[var(--border)] bg-white">
            <iframe
              src={parsed.embedUrl}
              title={title}
              className="w-full h-[65dvh] sm:h-[70dvh] border-0"
              allow="clipboard-read; clipboard-write"
            />
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-[var(--border)] p-6 sm:p-8 text-center space-y-3">
            <p className="text-sm text-[var(--muted-foreground)]">
              This external resource does not expose an embedded preview frame. Open it directly in a new tab.
            </p>
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 h-10 sm:h-9 px-4 text-sm font-medium rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)]"
            >
              <ExternalLink className="w-4 h-4" /> Open Resource
            </a>
          </div>
        )}
      </div>
    </Modal>
  );
}

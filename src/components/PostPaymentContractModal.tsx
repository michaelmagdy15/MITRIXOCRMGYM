import React, { useEffect, useMemo, useState } from 'react';
import {
  FileText,
  Printer,
  MessageCircle,
  Download,
  CheckCircle2,
  User,
  CreditCard,
  Calendar,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAppContext } from '../context';
import type { Client, Payment } from '../types';
import {
  POST_PAYMENT_CONTRACT_EVENT,
  PostPaymentContractEventDetail,
  buildWhatsAppPaymentReceiptUrl,
  openWhatsAppUrl,
} from '../utils/whatsappTemplates';
import { generateClientContract } from '../utils/pdfGenerator';
import { safeFormatDate } from '../utils/dateUtils';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

const AUTO_CONTRACT_STORAGE_KEY = 'inzan_auto_contract_popup';

function escapeHtml(val: string): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const PostPaymentContractModal: React.FC = () => {
  const { currentUser, allClients, clients } = useAppContext();
  const [eventData, setEventData] = useState<PostPaymentContractEventDetail | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [autoShowEnabled, setAutoShowEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(AUTO_CONTRACT_STORAGE_KEY) !== 'false';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    const handler = (ev: Event) => {
      const custom = ev as CustomEvent<PostPaymentContractEventDetail>;
      if (!custom?.detail?.client || !custom?.detail?.payment) return;
      try {
        if (localStorage.getItem(AUTO_CONTRACT_STORAGE_KEY) === 'false') return;
      } catch {
        // default enabled
      }
      setEventData(custom.detail);
    };

    window.addEventListener(POST_PAYMENT_CONTRACT_EVENT, handler);
    return () => window.removeEventListener(POST_PAYMENT_CONTRACT_EVENT, handler);
  }, []);

  const resolvedClient: Client | null = useMemo(() => {
    if (!eventData?.client) return null;
    const pool = allClients && allClients.length > 0 ? allClients : clients;
    const fresh = pool.find((c) => c.id === eventData.client.id);
    return fresh || eventData.client;
  }, [eventData, allClients, clients]);

  const payment: Payment | null = eventData?.payment || null;

  const activePkg = useMemo(() => {
    if (!resolvedClient || !payment) return null;
    const list = resolvedClient.packages || [];
    return (
      list.find((p) => p.packageName === payment.packageType) ||
      list.find((p) => p.status === 'Active' || p.status === 'Hold') ||
      list[0] ||
      null
    );
  }, [resolvedClient, payment]);

  if (!eventData || !resolvedClient || !payment) return null;

  const totalAmount = Number(payment.amount ?? 0);
  const paidAmount = Number(payment.amount_paid ?? totalAmount);
  const remainingDebt = Math.max(0, totalAmount - paidAmount);
  const memberDisplayId =
    resolvedClient.memberId || resolvedClient.barcode || resolvedClient.accountNumber || resolvedClient.id;
  const startDate = activePkg?.startDate || resolvedClient.startDate || payment.date;
  const endDate = activePkg?.endDate || resolvedClient.membershipExpiry;
  const waUrl = buildWhatsAppPaymentReceiptUrl({
    payment,
    client: resolvedClient,
    clubName: eventData.clubName,
  });

  const handleToggleAutoPopup = (checked: boolean) => {
    setAutoShowEnabled(checked);
    try {
      localStorage.setItem(AUTO_CONTRACT_STORAGE_KEY, checked ? 'true' : 'false');
    } catch {
      // ignore storage errors
    }
  };

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      await generateClientContract(resolvedClient, {
        payment,
        printedBy: currentUser?.name || currentUser?.email || 'Staff',
      });
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrintContractSheet = () => {
    const win = window.open('', '_blank', 'width=860,height=920');
    if (!win) {
      toast.error('Allow pop-ups to print the contract sheet.');
      return;
    }

    const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>INZAN Contract — ${escapeHtml(resolvedClient.name || '')}</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;color:#111;padding:36px;max-width:760px;margin:0 auto;line-height:1.5}
    .hdr{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #111;padding-bottom:14px;margin-bottom:22px}
    .brand{font-size:20px;font-weight:900;letter-spacing:0.12em}
    .sub{font-size:12px;color:#555}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px 24px;margin-bottom:20px}
    .box{border:1px solid #d4d4d8;border-radius:8px;padding:12px}
    .lbl{font-size:10px;text-transform:uppercase;letter-spacing:0.08em;color:#666;font-weight:700}
    .val{font-size:14px;font-weight:700;margin-top:2px}
    .terms{border-top:1px solid #e4e4e7;padding-top:14px;font-size:12px;color:#444;margin-top:18px}
    .sigs{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-top:44px}
    .sig{border-top:1px solid #111;padding-top:6px;font-size:12px;font-weight:700}
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <div class="brand">${escapeHtml(eventData.clubName || 'INZAN ATHLETICS')}</div>
      <div class="sub">Official Membership Agreement &amp; Payment Confirmation</div>
    </div>
    <div class="sub">Printed: ${escapeHtml(safeFormatDate(new Date(), 'dd/MM/yyyy HH:mm'))}</div>
  </div>
  <div class="grid">
    <div class="box"><div class="lbl">Member Name</div><div class="val">${escapeHtml(resolvedClient.name || '')}</div></div>
    <div class="box"><div class="lbl">Member ID</div><div class="val">#${escapeHtml(String(memberDisplayId))}</div></div>
    <div class="box"><div class="lbl">Phone</div><div class="val">${escapeHtml(resolvedClient.phone || '')}</div></div>
    <div class="box"><div class="lbl">Package / Program</div><div class="val">${escapeHtml(payment.packageType || resolvedClient.packageType || '')}</div></div>
    <div class="box"><div class="lbl">Start Date</div><div class="val">${escapeHtml(safeFormatDate(startDate, 'dd/MM/yyyy') || '-')}</div></div>
    <div class="box"><div class="lbl">End Date</div><div class="val">${escapeHtml(safeFormatDate(endDate, 'dd/MM/yyyy') || '-')}</div></div>
    <div class="box"><div class="lbl">Contract Total / Paid</div><div class="val">${totalAmount.toLocaleString()} LE · Paid: ${paidAmount.toLocaleString()} LE</div></div>
    <div class="box"><div class="lbl">Method / Balance</div><div class="val">${escapeHtml(payment.method || 'Cash')}${remainingDebt > 0 ? ` · Balance Due: ${remainingDebt.toLocaleString()} LE` : ' · Settled in Full'}</div></div>
  </div>
  <div class="terms">
    <strong>Member Acknowledgment:</strong> By signing below, the member confirms acceptance of INZAN Athletics facility guidelines, freeze/cancellation policies, and the package terms stated above.
  </div>
  <div class="sigs">
    <div class="sig">Member Signature (${escapeHtml(resolvedClient.name || '')})</div>
    <div class="sig">Authorized Staff (${escapeHtml(currentUser?.name || 'Front Desk')})</div>
  </div>
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`;

    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  return (
    <Dialog open={Boolean(eventData)} onOpenChange={(open) => !open && setEventData(null)}>
      <DialogContent className="max-w-2xl rounded-2xl">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <div className="h-10 w-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <div>
              <DialogTitle className="text-lg font-black">
                Contract Ready — {resolvedClient.name}
              </DialogTitle>
              <DialogDescription className="text-xs">
                {eventData.title} · Automatically generated for instant PDF download or print
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="rounded-xl border border-border bg-muted/25 p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
            <div className="flex items-center gap-2">
              <User className="h-4 w-4 text-primary" />
              <span className="font-bold text-sm">{resolvedClient.name}</span>
              <Badge variant="outline" className="font-mono text-[11px]">
                #{memberDisplayId}
              </Badge>
            </div>
            <span className="font-mono text-muted-foreground">{resolvedClient.phone}</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-bold">
                Package
              </div>
              <div className="font-bold mt-0.5">
                {payment.packageType || resolvedClient.packageType || 'Membership'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-bold">
                Validity
              </div>
              <div className="font-semibold mt-0.5 inline-flex items-center gap-1">
                <Calendar className="h-3 w-3 text-muted-foreground" />
                {safeFormatDate(startDate, 'dd/MM/yy') || '-'} →{' '}
                {safeFormatDate(endDate, 'dd/MM/yy') || '-'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-bold">
                Paid Now
              </div>
              <div className="font-black text-emerald-400 mt-0.5">
                {paidAmount.toLocaleString()} LE
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-bold">
                Method / Balance
              </div>
              <div className="font-semibold mt-0.5 inline-flex items-center gap-1">
                <CreditCard className="h-3 w-3 text-muted-foreground" />
                {payment.method}
                {remainingDebt > 0.5 && (
                  <span className="text-amber-400 ml-1">
                    ({remainingDebt.toLocaleString()} due)
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoShowEnabled}
              onChange={(e) => handleToggleAutoPopup(e.target.checked)}
              className="rounded border-border"
            />
            Auto-show contract after every payment
          </label>

          <div className="flex flex-wrap items-center gap-2">
            {waUrl && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openWhatsAppUrl(waUrl)}
                className="text-emerald-500 border-emerald-500/40 hover:bg-emerald-500/10"
              >
                <MessageCircle className="h-4 w-4 mr-1.5" />
                WhatsApp Receipt
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={handlePrintContractSheet}>
              <Printer className="h-4 w-4 mr-1.5" />
              Print Sheet
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={downloadingPdf}
              onClick={handleDownloadPdf}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
            >
              <Download className="h-4 w-4 mr-1.5" />
              {downloadingPdf ? 'Generating PDF...' : 'Download Official PDF Contract'}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setEventData(null)}>
              <FileText className="h-3.5 w-3.5 mr-1 opacity-60" />
              Close
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default PostPaymentContractModal;

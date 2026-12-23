import React, { useMemo, useState } from 'react';
import { Check, Copy, Search, ShieldQuestion, Tag, X } from 'lucide-react';
import { toast } from 'sonner';
import type { Package } from '../../types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isSellableSalesPackage } from '../../utils/sellablePackages';
import { OBJECTION_SCRIPTS } from '../../utils/salesIntelligence';
import { INZAN_CHANNEL_SCRIPTS } from '../../utils/salesManualEngine';
import { DEFAULT_SALES_POLICY_SETTINGS } from '../../utils/salesPolicyEngine';

interface SalesQuickToolkitDrawerProps {
  open: boolean;
  onClose: () => void;
  packages: Package[];
  initialTab?: 'prices' | 'scripts';
}

export const SalesQuickToolkitDrawer: React.FC<SalesQuickToolkitDrawerProps> = ({
  open,
  onClose,
  packages,
  initialTab = 'prices',
}) => {
  const [activeTab, setActiveTab] = useState<'prices' | 'scripts'>(initialTab);
  const [queryText, setQueryText] = useState('');
  const [catFilter, setCatFilter] = useState<'all' | 'membership' | 'pt' | 'classes' | 'other'>('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  React.useEffect(() => {
    if (open) setActiveTab(initialTab);
  }, [open, initialTab]);

  const filteredPackages = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return (packages || [])
      .filter((p) => {
        if (!isSellableSalesPackage(p)) return false;
        const hay = `${p.name} ${p.category || ''} ${p.type || ''} ${p.benefitSubtitle || ''}`.toLowerCase();
        if (catFilter === 'pt' && !(p.type === 'Private' || hay.includes('pt') || hay.includes('private'))) return false;
        if (catFilter === 'classes' && !(hay.includes('class') || hay.includes('sgf') || hay.includes('boxing') || hay.includes('gymnastics'))) return false;
        if (catFilter === 'membership' && (p.type === 'Private' || hay.includes('class'))) return false;
        if (catFilter === 'other' && p.type !== 'Other' && !hay.includes('recovery') && !hay.includes('nutrition')) return false;
        if (q && !hay.includes(q)) return false;
        return true;
      })
      .sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
  }, [packages, queryText, catFilter]);

  const filteredObjections = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return OBJECTION_SCRIPTS;
    return OBJECTION_SCRIPTS.filter((s) =>
      `${s.titleEn} ${s.titleAr} ${s.rebuttalEn} ${s.rebuttalAr} ${s.whatsappEn}`.toLowerCase().includes(q)
    );
  }, [queryText]);

  const filteredChannels = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return INZAN_CHANNEL_SCRIPTS;
    return INZAN_CHANNEL_SCRIPTS.filter((s) =>
      `${s.scenario} ${s.openingLine} ${s.framework} ${s.cta}`.toLowerCase().includes(q)
    );
  }, [queryText]);

  const copyText = (key: string, text: string, label: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    toast.success(`Copied ${label}`);
    window.setTimeout(() => setCopiedKey(null), 1500);
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex justify-end">
      <div
        className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 w-full max-w-lg h-[100dvh] bg-card text-foreground border-s border-border shadow-2xl flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border flex-shrink-0">
          <div className="min-w-0">
            <span className="inzan-eyebrow text-muted-foreground block">
              [ Quick Toolkit ]
            </span>
            <h2 className="inzan-display text-base font-normal text-foreground truncate">
              Prices &amp; Scripts
            </h2>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            className="h-9 w-9 rounded-xl shrink-0"
            aria-label="Close Prices & Scripts"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        {/* Mode Tabs */}
        <div className="px-5 pt-3 pb-2 border-b border-border flex flex-col gap-2.5 flex-shrink-0 bg-muted/30">
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-background p-1">
            <button
              type="button"
              onClick={() => setActiveTab('prices')}
              className={`h-9 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === 'prices'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Tag className="h-3.5 w-3.5" />
              Live Prices ({filteredPackages.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('scripts')}
              className={`h-9 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                activeTab === 'scripts'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <ShieldQuestion className="h-3.5 w-3.5" />
              Scripts ({filteredObjections.length + filteredChannels.length})
            </button>
          </div>

          <div className="relative">
            <Search className="h-4 w-4 text-muted-foreground absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder={activeTab === 'prices' ? 'Search package name or price...' : 'Search objection or channel script...'}
              className="ps-9 pe-8 h-10 rounded-xl bg-background text-sm"
            />
            {queryText && (
              <button
                type="button"
                onClick={() => setQueryText('')}
                className="absolute end-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {activeTab === 'prices' && (
            <div className="flex flex-wrap gap-1.5 pb-1">
              {([
                { id: 'all', label: 'All' },
                { id: 'membership', label: 'Membership' },
                { id: 'pt', label: 'PT' },
                { id: 'classes', label: 'Classes / SGF' },
                { id: 'other', label: 'Other' },
              ] as const).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCatFilter(cat.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                    catFilter === cat.id
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background text-muted-foreground border-border hover:text-foreground'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {activeTab === 'prices' ? (
            filteredPackages.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">
                No matching packages found.
              </p>
            ) : (
              filteredPackages.map((pkg) => {
                const freezeDays = pkg.freezeAllowanceDays ?? pkg.benefits?.freezeAllowanceDays ?? 0;
                const invites = pkg.guestInvitations ?? pkg.benefits?.guestInvitations ?? 0;
                const ptFree = pkg.freePtSessions ?? pkg.benefits?.freePtSessions ?? 0;
                const methods = DEFAULT_SALES_POLICY_SETTINGS.paymentMethods.join(' / ');
                const enText = `INZAN Athletics — ${pkg.name}\nRate: ${Number(pkg.price || 0).toLocaleString()} LE | Validity: ${pkg.expiryDays || 30} days\nIncluded: ${ptFree > 0 ? `${ptFree} Free PT · ` : ''}${freezeDays > 0 ? `${freezeDays}d Freeze · ` : ''}${invites > 0 ? `${invites} Guest Invites · ` : ''}Access to INZAN performance floor\nPayment options: ${methods}`;
                const arText = `باقة ${pkg.name} في INZAN Athletics\nالسعر: ${Number(pkg.price || 0).toLocaleString()} ج.م | المدة: ${pkg.expiryDays || 30} يوم\nالمميزات: ${ptFree > 0 ? `${ptFree} سيشن PT هدية · ` : ''}${freezeDays > 0 ? `تجميد ${freezeDays} يوم · ` : ''}${invites > 0 ? `${invites} دعوة ضيف` : 'دخول الـ 11 زون'}\nطرق الدفع المتاحة: ${methods}`;
                return (
                  <div
                    key={pkg.id}
                    className="rounded-xl border border-border bg-background p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-foreground">{pkg.name}</div>
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          {pkg.expiryDays || 30} Days
                          {ptFree > 0 ? ` · ${ptFree} Free PT` : ''}
                          {invites > 0 ? ` · ${invites} Invites` : ''}
                          {freezeDays > 0 ? ` · ${freezeDays}d Freeze` : ''}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-sm font-bold font-mono text-foreground">
                          {Number(pkg.price || 0).toLocaleString()} LE
                        </div>
                        {pkg.category && (
                          <Badge variant="outline" className="text-[9px] mt-0.5">
                            {pkg.category}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 pt-1 border-t border-border/60">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => copyText(`${pkg.id}-en`, enText, `${pkg.name} [EN]`)}
                        className="h-8 flex-1 text-xs font-bold gap-1.5 rounded-lg"
                      >
                        {copiedKey === `${pkg.id}-en` ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        Copy EN
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="default"
                        onClick={() => copyText(`${pkg.id}-ar`, arText, `${pkg.name} [AR]`)}
                        className="h-8 flex-1 text-xs font-bold gap-1.5 rounded-lg"
                      >
                        {copiedKey === `${pkg.id}-ar` ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        Copy AR
                      </Button>
                    </div>
                  </div>
                );
              })
            )
          ) : (
            <div className="space-y-4">
              <div className="space-y-2.5">
                <div className="inzan-eyebrow text-muted-foreground">[ Channel Openers ]</div>
                {filteredChannels.map((ch) => (
                  <div key={ch.id} className="rounded-xl border border-border bg-background p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-foreground">{ch.scenario}</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => copyText(`ch-${ch.id}`, ch.openingLine, ch.scenario)}
                        className="h-7 px-2.5 text-[11px] font-bold gap-1 rounded-lg"
                      >
                        {copiedKey === `ch-${ch.id}` ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        Copy
                      </Button>
                    </div>
                    <p className="text-xs text-foreground/90 leading-relaxed">&ldquo;{ch.openingLine}&rdquo;</p>
                    <p className="text-[11px] text-muted-foreground">{ch.framework}</p>
                  </div>
                ))}
              </div>

              <div className="space-y-2.5 pt-2 border-t border-border">
                <div className="inzan-eyebrow text-muted-foreground">[ Objection Rebuttals ]</div>
                {filteredObjections.map((obj) => (
                  <div key={obj.id} className="rounded-xl border border-border bg-background p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-foreground">{obj.titleEn}</div>
                        <div className="text-[11px] text-muted-foreground" dir="rtl">{obj.titleAr}</div>
                      </div>
                    </div>
                    <p className="text-xs text-foreground/90 leading-relaxed">{obj.rebuttalEn}</p>
                    <div className="flex items-center gap-2 pt-1 border-t border-border/60">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => copyText(`obj-${obj.id}-en`, obj.whatsappEn, `${obj.titleEn} [EN]`)}
                        className="h-7 flex-1 text-[11px] font-bold gap-1 rounded-lg"
                      >
                        {copiedKey === `obj-${obj.id}-en` ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        Copy WA EN
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="default"
                        onClick={() => copyText(`obj-${obj.id}-ar`, obj.rebuttalAr, `${obj.titleEn} [AR]`)}
                        className="h-7 flex-1 text-[11px] font-bold gap-1 rounded-lg"
                      >
                        {copiedKey === `obj-${obj.id}-ar` ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        Copy AR
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};

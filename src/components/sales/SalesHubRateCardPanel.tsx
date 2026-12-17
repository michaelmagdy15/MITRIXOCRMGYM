import React, { useMemo, useState } from 'react';
import { Building2, Check, Copy, CreditCard, Search, ShieldCheck, Tag } from 'lucide-react';
import { toast } from 'sonner';
import type { Package } from '../../types';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DEFAULT_SALES_POLICY_SETTINGS, SalesPolicySettings } from '../../utils/salesPolicyEngine';

interface SalesHubRateCardPanelProps {
  packages: Package[];
  policy?: SalesPolicySettings;
}

export const SalesHubRateCardPanel: React.FC<SalesHubRateCardPanelProps> = ({
  packages,
  policy = DEFAULT_SALES_POLICY_SETTINGS,
}) => {
  const [queryText, setQueryText] = useState('');
  const [catFilter, setCatFilter] = useState<'all' | 'membership' | 'pt' | 'classes' | 'other'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activePackages = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return (packages || [])
      .filter((p) => {
        if (!p || (p as any).isDeleted || p.isActive === false || p.is_active === false || p.archivedAt) {
          return false;
        }
        // Exclude 0 LE, numeric-only RedGITS code names, CSV placeholders, and internal complimentary/invitation tiers
        if (!(Number(p.price) > 0)) return false;
        const trimmedName = String(p.name || '').trim();
        if (!trimmedName || /^\d+$/.test(trimmedName) || /^package\s*code$/i.test(trimmedName)) {
          return false;
        }
        if (/\b(complimentary|vip\s+invitation)\b/i.test(trimmedName)) {
          return false;
        }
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

  const handleCopyOffer = (pkg: Package, lang: 'en' | 'ar') => {
    const freezeDays = pkg.freezeAllowanceDays ?? pkg.benefits?.freezeAllowanceDays ?? 0;
    const invites = pkg.guestInvitations ?? pkg.benefits?.guestInvitations ?? 0;
    const ptFree = pkg.freePtSessions ?? pkg.benefits?.freePtSessions ?? 0;
    const text =
      lang === 'ar'
        ? `باقة ${pkg.name} في INZAN Athletics 💪\nالسعر: ${Number(pkg.price || 0).toLocaleString()} ج.م | المدة: ${pkg.expiryDays || 30} يوم\nالمميزات: ${ptFree > 0 ? `${ptFree} سيشن PT هدية · ` : ''}${freezeDays > 0 ? `تجميد ${freezeDays} يوم · ` : ''}${invites > 0 ? `${invites} دعوة ضيف` : 'دخول الـ 11 زون'}\nطرق الدفع المتاحة: ${policy.paymentMethods.join(' / ')}`
        : `INZAN Athletics — ${pkg.name}\nRate: ${Number(pkg.price || 0).toLocaleString()} LE | Validity: ${pkg.expiryDays || 30} days\nIncluded: ${ptFree > 0 ? `${ptFree} Free PT · ` : ''}${freezeDays > 0 ? `${freezeDays}d Freeze · ` : ''}${invites > 0 ? `${invites} Guest Invites · ` : ''}Access to INZAN performance floor\nPayment options: ${policy.paymentMethods.join(' / ')}`;
    void navigator.clipboard.writeText(text);
    setCopiedId(`${pkg.id}-${lang}`);
    toast.success(`Copied ${pkg.name} (${lang.toUpperCase()}) offer to clipboard`);
    window.setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="space-y-4">
      {/* Official Billing & Corporate Policy Banner */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Card className="border-emerald-500/30 bg-emerald-500/[0.04]">
          <CardContent className="p-3.5 space-y-1.5 text-xs">
            <div className="font-black uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
              <CreditCard className="h-3.5 w-3.5" />
              Approved Payment Methods &amp; Policy
            </div>
            <div className="flex flex-wrap gap-1">
              {policy.paymentMethods.map((m) => (
                <Badge key={m} variant="outline" className="text-[10px] border-emerald-500/35 text-emerald-300">
                  {m}
                </Badge>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">{policy.cancellationPolicyText}</p>
          </CardContent>
        </Card>

        <Card className="border-sky-500/30 bg-sky-500/[0.04]">
          <CardContent className="p-3.5 space-y-1.5 text-xs">
            <div className="font-black uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
              <Building2 className="h-3.5 w-3.5" />
              Corporate B2B Tiers (Route to Sales Manager)
            </div>
            <div className="flex flex-wrap gap-1">
              {policy.corporateTiers.map((tier) => (
                <Badge key={tier} variant="outline" className="text-[10px] border-sky-500/35 text-sky-300">
                  {tier}
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filter Strip */}
      <Card>
        <CardHeader className="pb-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Tag className="h-4 w-4 text-amber-400" />
                Live Official Packages &amp; Rate Card ({activePackages.length})
              </CardTitle>
              <CardDescription className="text-xs">
                Always diagnose goals first, then copy exact approved rate cards.
              </CardDescription>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
              <Input
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="Search package name or tier..."
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 pt-2">
            {(
              [
                { id: 'all', label: 'All Packages' },
                { id: 'membership', label: 'Memberships' },
                { id: 'pt', label: 'Private / PT' },
                { id: 'classes', label: 'Classes / Boxing / SGF' },
                { id: 'other', label: 'Recovery / Nutrition' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCatFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg border text-xs font-bold cursor-pointer ${
                  catFilter === tab.id
                    ? 'bg-primary text-primary-foreground border-transparent'
                    : 'bg-background border-border text-muted-foreground hover:text-foreground'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </CardHeader>

        <CardContent>
          {activePackages.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              No active packages match your filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {activePackages.map((pkg) => {
                const freezeDays = pkg.freezeAllowanceDays ?? pkg.benefits?.freezeAllowanceDays ?? 0;
                const invites = pkg.guestInvitations ?? pkg.benefits?.guestInvitations ?? 0;
                const ptFree = pkg.freePtSessions ?? pkg.benefits?.freePtSessions ?? 0;
                return (
                  <div
                    key={pkg.id}
                    className="rounded-xl border border-border bg-muted/20 p-3.5 flex flex-col justify-between gap-2.5 hover:border-amber-500/40 transition-colors"
                  >
                    <div className="space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-extrabold text-sm text-foreground leading-snug">
                          {pkg.name}
                        </div>
                        <Badge variant="outline" className="text-[10px] shrink-0">
                          {pkg.type}
                        </Badge>
                      </div>
                      <div className="text-xl font-black text-emerald-400 tabular-nums">
                        {Number(pkg.price || 0).toLocaleString()} <span className="text-xs font-bold">LE</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {pkg.expiryDays || 30} days · {pkg.sessions > 0 ? `${pkg.sessions} sessions` : 'Unlimited floor'}
                      </div>
                      {(freezeDays > 0 || invites > 0 || ptFree > 0) && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {ptFree > 0 && (
                            <Badge variant="secondary" className="text-[9px]">
                              {ptFree} Free PT
                            </Badge>
                          )}
                          {freezeDays > 0 && (
                            <Badge variant="secondary" className="text-[9px]">
                              {freezeDays}d Freeze
                            </Badge>
                          )}
                          {invites > 0 && (
                            <Badge variant="secondary" className="text-[9px]">
                              {invites} Guest Invites
                            </Badge>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 pt-1 border-t border-border/50">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleCopyOffer(pkg, 'ar')}
                        className="h-7 flex-1 text-[10px] font-bold gap-1"
                      >
                        {copiedId === `${pkg.id}-ar` ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                        Copy AR
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleCopyOffer(pkg, 'en')}
                        className="h-7 flex-1 text-[10px] font-bold gap-1"
                      >
                        {copiedId === `${pkg.id}-en` ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                        Copy EN
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

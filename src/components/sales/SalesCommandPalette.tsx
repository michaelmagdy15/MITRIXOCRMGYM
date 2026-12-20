import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  CalendarCheck2,
  Command,
  Phone,
  Search,
  Sparkles,
  User as UserIcon,
} from 'lucide-react';
import type { Client } from '../../types';
import type { PinnedSalesViewPreset } from '../../utils/frappeSalesSuite';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

export interface CommandPaletteTabOption {
  id: string;
  label: string;
}

export interface SalesCommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clients: Client[];
  tabs: CommandPaletteTabOption[];
  pinnedViews: PinnedSalesViewPreset[];
  canRevealPhone: (lead: Client) => boolean;
  onSelectLead: (lead: Client) => void;
  onJumpToTab: (tabId: string) => void;
  onApplyPinnedView: (preset: PinnedSalesViewPreset) => void;
  onLaunchPowerDialer: () => void;
}

/**
 * Keyboard-first Ctrl+K / Cmd+K Sales Command Bar inspired by Frappe CRM.
 */
export const SalesCommandPalette: React.FC<SalesCommandPaletteProps> = ({
  open,
  onOpenChange,
  clients,
  tabs,
  pinnedViews,
  canRevealPhone,
  onSelectLead,
  onJumpToTab,
  onApplyPinnedView,
  onLaunchPowerDialer,
}) => {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const normalized = query.trim().toLowerCase();

  const matchedLeads = useMemo(() => {
    if (!normalized) return clients.slice(0, 6);
    return clients
      .filter(
        (c) =>
          c.name?.toLowerCase().includes(normalized) ||
          (canRevealPhone(c) && c.phone?.toLowerCase().includes(normalized)) ||
          c.memberId?.toLowerCase().includes(normalized) ||
          c.status?.toLowerCase().includes(normalized)
      )
      .slice(0, 10);
  }, [clients, normalized, canRevealPhone]);

  const matchedTabs = useMemo(() => {
    if (!normalized) return tabs.slice(0, 6);
    return tabs.filter((t) => t.label.toLowerCase().includes(normalized));
  }, [tabs, normalized]);

  const matchedPresets = useMemo(() => {
    if (!normalized) return pinnedViews;
    return pinnedViews.filter((p) => p.name.toLowerCase().includes(normalized));
  }, [pinnedViews, normalized]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl w-[94vw] p-0 overflow-hidden bg-background border-border">
        <DialogHeader className="px-4 py-3 border-b border-border">
          <DialogTitle className="text-sm flex items-center gap-2">
            <Command className="h-4 w-4 text-primary" />
            Sales Hub Quick Command (Ctrl+K)
          </DialogTitle>
        </DialogHeader>

        <div className="p-3 border-b border-border">
          <div className="relative">
            <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-2.5" />
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Jump to a lead, member, view, or Sales Hub tool..."
              className="pl-9 h-9 text-sm"
            />
          </div>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-3 space-y-4 text-xs">
          {/* Quick Actions */}
          <div className="space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-2">
              Quick Actions
            </div>
            <button
              type="button"
              onClick={() => {
                onLaunchPowerDialer();
                onOpenChange(false);
              }}
              className="w-full flex items-center justify-between px-3 py-2 rounded-md hover:bg-muted transition-colors text-left"
            >
              <span className="flex items-center gap-2 font-medium">
                <Phone className="h-3.5 w-3.5 text-emerald-400" /> Launch PowerDialer Session
              </span>
              <Badge variant="outline" className="text-[10px]">
                Action
              </Badge>
            </button>
            <button
              type="button"
              onClick={() => {
                onJumpToTab('tasks');
                onOpenChange(false);
              }}
              className="w-full flex items-center justify-between px-3 py-2 rounded-md hover:bg-muted transition-colors text-left"
            >
              <span className="flex items-center gap-2 font-medium">
                <CalendarCheck2 className="h-3.5 w-3.5 text-sky-400" /> Open My Action Tasks & Pinned Notes
              </span>
              <Badge variant="outline" className="text-[10px]">
                Tab
              </Badge>
            </button>
          </div>

          {/* Leads & Members */}
          {matchedLeads.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-2">
                Leads & Members (Open Split Workspace)
              </div>
              {matchedLeads.map((lead) => (
                <button
                  key={lead.id}
                  type="button"
                  onClick={() => {
                    onSelectLead(lead);
                    onOpenChange(false);
                  }}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-md hover:bg-muted transition-colors text-left"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <UserIcon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    <span className="font-medium truncate">{lead.name}</span>
                    {canRevealPhone(lead) && lead.phone && (
                      <span className="text-muted-foreground font-mono">{lead.phone}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Badge variant="outline" className="text-[10px]">
                      {lead.status}
                    </Badge>
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* Pinned Views */}
          {matchedPresets.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-2">
                Pinned Smart Views
              </div>
              {matchedPresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    onApplyPinnedView(preset);
                    onOpenChange(false);
                  }}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-md hover:bg-muted transition-colors text-left"
                >
                  <span className="flex items-center gap-2 font-medium">
                    <Bookmark className="h-3.5 w-3.5 text-amber-400" /> {preset.name}
                  </span>
                  <Badge variant="secondary" className="text-[10px]">
                    Preset
                  </Badge>
                </button>
              ))}
            </div>
          )}

          {/* Workspace Tabs */}
          {matchedTabs.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-2">
                Sales Hub Sections
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {matchedTabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      onJumpToTab(t.id);
                      onOpenChange(false);
                    }}
                    className="flex items-center gap-2 px-3 py-2 rounded-md border border-border/60 hover:bg-muted transition-colors text-left"
                  >
                    <Sparkles className="h-3 w-3 text-primary" />
                    <span className="font-medium truncate">{t.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

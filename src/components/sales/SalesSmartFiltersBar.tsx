import React, { useMemo } from 'react';
import { CalendarClock, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { cairoCurrentMonthKey, cairoDayKey, monthBounds } from '../../utils/noteMeta';
import {
  buildExpiryMonthOptions,
  countActiveSmartFilters,
  EMPTY_SALES_SMART_FILTERS,
  type SalesSmartFilterState,
} from '../../utils/salesSmartFilters';

interface SalesSmartFiltersBarProps {
  filters: SalesSmartFilterState;
  onChange: (next: SalesSmartFilterState) => void;
  sources: string[];
  branches: string[];
  statuses?: string[];
  showExpiryFilter?: boolean;
  showScoreAndUntouched?: boolean;
  showRecordDateRange?: boolean;
  collapsible?: boolean;
  open?: boolean;
  onToggleOpen?: () => void;
}

export const SalesSmartFiltersBar: React.FC<SalesSmartFiltersBarProps> = ({
  filters,
  onChange,
  sources,
  branches,
  statuses = [],
  showExpiryFilter = true,
  showScoreAndUntouched = true,
  showRecordDateRange = true,
  collapsible = false,
  open = true,
  onToggleOpen,
}) => {
  const activeCount = countActiveSmartFilters(filters);
  const expiryMonthOptions = useMemo(() => buildExpiryMonthOptions(undefined, 1, 12), []);

  const patch = (partial: Partial<SalesSmartFilterState>) => {
    onChange({ ...filters, ...partial });
  };

  if (collapsible && !open) {
    return (
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={activeCount > 0 ? 'default' : 'outline'}
          onClick={onToggleOpen}
          className="h-9 text-xs font-bold gap-1.5"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Filters
          {activeCount > 0 && (
            <Badge variant="secondary" className="ml-0.5 px-1.5 py-0 text-[10px] font-mono">
              {activeCount}
            </Badge>
          )}
        </Button>
        {activeCount > 0 && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onChange(EMPTY_SALES_SMART_FILTERS)}
            className="h-8 text-[11px] text-rose-400"
          >
            <RotateCcw className="h-3 w-3 mr-1" /> Reset
          </Button>
        )}
      </div>
    );
  }

  return (
    <Card className="border-sky-500/30 bg-sky-500/[0.03]">
      <CardContent className="p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-foreground">
            <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
            <span>Smart Filters</span>
            {activeCount > 0 && (
              <Badge variant="secondary" className="text-[10px] font-mono px-1.5 py-0">
                {activeCount} active
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {activeCount > 0 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => onChange(EMPTY_SALES_SMART_FILTERS)}
                className="h-7 text-[11px] text-rose-400"
              >
                <RotateCcw className="h-3 w-3 mr-1" /> Clear All
              </Button>
            )}
            {collapsible && onToggleOpen && (
              <Button type="button" size="sm" variant="ghost" onClick={onToggleOpen} className="h-7 text-[11px]">
                Hide
              </Button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2">
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase text-muted-foreground">Source</label>
            <Select value={filters.source} onValueChange={(v) => patch({ source: v || 'all' })}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="All Sources" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Sources</SelectItem>
                {sources.map((src) => (
                  <SelectItem key={src} value={src}>
                    {src}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase text-muted-foreground">Branch</label>
            <Select value={filters.branch} onValueChange={(v) => patch({ branch: v || 'all' })}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="All Branches" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Branches</SelectItem>
                {branches.map((br) => (
                  <SelectItem key={br} value={br}>
                    {br}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {showScoreAndUntouched && (
            <>
              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase text-muted-foreground">Close Score Tier</label>
                <Select
                  value={filters.scoreTier}
                  onValueChange={(v) => patch({ scoreTier: (v as any) || 'all' })}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder="All Scores" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Scores</SelectItem>
                    <SelectItem value="hot">Hot (≥70%)</SelectItem>
                    <SelectItem value="warm">Warm (45–69%)</SelectItem>
                    <SelectItem value="cold">Cold (&lt;45%)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase text-muted-foreground">Untouched Age</label>
                <Select
                  value={filters.untouched}
                  onValueChange={(v) => patch({ untouched: (v as any) || 'all' })}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder="Any Age" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Any Contact Status</SelectItem>
                    <SelectItem value="24h">Untouched &gt; 24h</SelectItem>
                    <SelectItem value="3d">Untouched &gt; 3 Days</SelectItem>
                    <SelectItem value="7d">Untouched &gt; 7 Days</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </>
          )}

          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase text-muted-foreground">Notes Status</label>
            <Select value={filters.notes} onValueChange={(v) => patch({ notes: (v as any) || 'all' })}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="All" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Records</SelectItem>
                <SelectItem value="no_notes">No Notes Yet</SelectItem>
                <SelectItem value="has_notes">Has Notes</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase text-muted-foreground">Status</label>
            <Select value={filters.status} onValueChange={(v) => patch({ status: v || 'all' })}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                {(statuses.length > 0 ? statuses : ['Active', 'Expired', 'Hold', 'Nearly Expired', 'Lead']).map((st) => (
                  <SelectItem key={st} value={st}>
                    {st}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {showRecordDateRange && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[160px_160px_1fr] gap-2 items-end pt-2 border-t border-border/50">
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-muted-foreground">From Date</label>
              <Input
                type="date"
                value={filters.fromDate}
                onChange={(e) => patch({ fromDate: e.target.value })}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-muted-foreground">To Date</label>
              <Input
                type="date"
                value={filters.toDate}
                onChange={(e) => patch({ toDate: e.target.value })}
                className="h-8 text-xs"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-[11px] font-semibold"
                onClick={() => {
                  const today = cairoDayKey(Date.now());
                  patch({ fromDate: today, toDate: today });
                }}
              >
                Today
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-[11px] font-semibold"
                onClick={() => {
                  patch({
                    fromDate: cairoDayKey(Date.now() - 6 * 86_400_000),
                    toDate: cairoDayKey(Date.now()),
                  });
                }}
              >
                Last 7 Days
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-[11px] font-semibold"
                onClick={() => {
                  patch({
                    fromDate: cairoDayKey(Date.now() - 29 * 86_400_000),
                    toDate: cairoDayKey(Date.now()),
                  });
                }}
              >
                Last 30 Days
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-[11px] font-semibold"
                onClick={() => {
                  const bounds = monthBounds(cairoCurrentMonthKey());
                  if (bounds) patch({ fromDate: bounds.from, toDate: bounds.to });
                }}
              >
                This Month
              </Button>
              {(filters.fromDate || filters.toDate) && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 text-[11px] text-rose-400"
                  onClick={() => patch({ fromDate: '', toDate: '' })}
                >
                  Clear Dates
                </Button>
              )}
            </div>
          </div>
        )}

        {showExpiryFilter && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[200px_160px_160px_1fr] gap-2 items-end pt-2 border-t border-amber-500/20">
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-amber-500 flex items-center gap-1">
                <CalendarClock className="h-3 w-3" /> Expiration Month
              </label>
              <Select
                value={filters.expiryMonth || 'all'}
                onValueChange={(v) => {
                  if (!v || v === 'all') {
                    patch({ expiryMonth: '', expiryFrom: '', expiryTo: '' });
                    return;
                  }
                  const bounds = monthBounds(v);
                  patch({
                    expiryMonth: v,
                    expiryFrom: bounds?.from || `${v}-01`,
                    expiryTo: bounds?.to || `${v}-28`,
                  });
                }}
              >
                <SelectTrigger className="h-8 text-xs border-amber-500/30">
                  <SelectValue placeholder="All Expirations" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Expiration Months</SelectItem>
                  {expiryMonthOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      Expiring in {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-muted-foreground">Expiry From</label>
              <Input
                type="date"
                value={filters.expiryFrom}
                onChange={(e) => patch({ expiryMonth: '', expiryFrom: e.target.value })}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-muted-foreground">Expiry To</label>
              <Input
                type="date"
                value={filters.expiryTo}
                onChange={(e) => patch({ expiryMonth: '', expiryTo: e.target.value })}
                className="h-8 text-xs"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {expiryMonthOptions.slice(1, 7).map((opt) => {
                const isActive = filters.expiryMonth === opt.value;
                return (
                  <Button
                    key={opt.value}
                    type="button"
                    size="sm"
                    variant={isActive ? 'default' : 'outline'}
                    className={`h-8 text-[11px] font-semibold ${isActive ? 'bg-amber-600 hover:bg-amber-700 text-white' : 'border-amber-500/30 text-amber-500 hover:bg-amber-500/10'}`}
                    onClick={() => patch({ expiryMonth: opt.value, expiryFrom: opt.from, expiryTo: opt.to })}
                  >
                    {opt.label}
                  </Button>
                );
              })}
              {(filters.expiryMonth || filters.expiryFrom || filters.expiryTo) && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 text-[11px] text-rose-400"
                  onClick={() => patch({ expiryMonth: '', expiryFrom: '', expiryTo: '' })}
                >
                  Clear Expiry
                </Button>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default SalesSmartFiltersBar;

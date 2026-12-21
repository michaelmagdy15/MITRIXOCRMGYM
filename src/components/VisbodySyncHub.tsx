import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import {
  Scale,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Link2,
  Search,
  FileText,
  Box,
  ExternalLink,
  Settings2,
  Unlink,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Client, User } from '../types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  fetchAllBodyRecords,
  fetchUnmatchedVisbodyScans,
  fetchVisbodyScanLinks,
  getVisbodyStatus,
  linkVisbodyScanToClient,
  saveVisbodyConfig,
  triggerVisbodySync,
  unlinkVisbodyScan,
  type VisbodyStatusResponse,
  type VisbodyUnmatchedResponse,
} from '../services/visbodyService';
import type { InBodyScanRecord } from '../utils/inbodyParser';

interface VisbodySyncHubProps {
  clients: Client[];
  currentUser: User | null;
  isAdmin: boolean;
  onOpenMemberProfile: (clientId: string) => void;
}

function fmtDate(iso?: string): string {
  if (!iso) return '—';
  try {
    return format(parseISO(iso), 'dd MMM yyyy, HH:mm');
  } catch {
    return iso.slice(0, 16);
  }
}

export default function VisbodySyncHub({
  clients,
  currentUser,
  isAdmin,
  onOpenMemberProfile,
}: VisbodySyncHubProps) {
  const [status, setStatus] = useState<VisbodyStatusResponse | null>(null);
  const [unmatchedData, setUnmatchedData] = useState<VisbodyUnmatchedResponse | null>(null);
  const [allRecords, setAllRecords] = useState<InBodyScanRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'linked' | 'unmatched' | 'high_vf'>('all');
  const [search, setSearch] = useState('');
  const [showConfig, setShowConfig] = useState(false);
  const [cfgEmail, setCfgEmail] = useState('');
  const [cfgPassword, setCfgPassword] = useState('');
  const [cfgAutoSync, setCfgAutoSync] = useState(true);
  const [savingCfg, setSavingCfg] = useState(false);
  const [pickerQueries, setPickerQueries] = useState<Record<string, string>>({});
  const [busyRecordId, setBusyRecordId] = useState<string | null>(null);

  const clientById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [st, unm, recs] = await Promise.all([
        getVisbodyStatus().catch(() => null),
        fetchUnmatchedVisbodyScans().catch(() => null),
        fetchAllBodyRecords().catch(() => []),
      ]);
      if (st) {
        setStatus(st);
        setCfgEmail((prev) => prev || st.email || '');
        setCfgAutoSync(st.autoSyncEnabled);
      }
      if (unm) setUnmatchedData(unm);
      setAllRecords(recs.filter((r) => r.source === 'visbody' || r.id.startsWith('visbody_')));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSync = async (forceRefresh = false) => {
    setSyncing(true);
    try {
      const res = await triggerVisbodySync({
        forceRefresh,
        onProgress: (msg) => toast.loading(msg, { id: 'visbody-hub-sync' }),
      });
      toast.success(
        `Synced ${res.storedVisbodyScans} scans (${res.newlySynced} new · ${res.linkedCount} linked · ${res.unmatchedCount} unmatched).`,
        { id: 'visbody-hub-sync' }
      );
      await loadAll();
    } catch (err: any) {
      toast.error(err?.message || 'Visbody sync failed', { id: 'visbody-hub-sync' });
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!cfgEmail.trim()) {
      toast.error('Enter the Visbody account email.');
      return;
    }
    setSavingCfg(true);
    try {
      const res = await saveVisbodyConfig({
        email: cfgEmail.trim(),
        password: cfgPassword,
        autoSyncEnabled: cfgAutoSync,
      });
      toast.success(`Connected to Visbody Store #${res.storeId} (${res.storeName})!`);
      setCfgPassword('');
      setShowConfig(false);
      await loadAll();
    } catch (err: any) {
      toast.error(err?.message || 'Could not verify Visbody credentials.');
    } finally {
      setSavingCfg(false);
    }
  };

  const handleLink = async (rec: Record<string, any>, clientId: string) => {
    setBusyRecordId(rec.id);
    try {
      const res = await linkVisbodyScanToClient({
        recordId: rec.id,
        visbodyUserId: rec.visbodyUserId ? Number(rec.visbodyUserId) : undefined,
        visbodyStudentId: rec.visbodyStudentId ? Number(rec.visbodyStudentId) : undefined,
        clientId,
        linkAllForVisbodyUser: true,
      });
      const targetName = clientById.get(clientId)?.name || 'member';
      toast.success(`Linked ${res.linkedCount} scan(s) to ${targetName}!`);
      await loadAll();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to link scan');
    } finally {
      setBusyRecordId(null);
    }
  };

  const handleUnlink = async (recId: string) => {
    setBusyRecordId(recId);
    try {
      await unlinkVisbodyScan(recId);
      toast.success('Scan unlinked back to queue.');
      await loadAll();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to unlink scan');
    } finally {
      setBusyRecordId(null);
    }
  };

  const handleOpenLink = async (numericId: number, type: 'pdf' | 'html') => {
    try {
      const res = await fetchVisbodyScanLinks(numericId);
      const url = type === 'pdf' ? res.pdfUrl : res.htmlUrl;
      if (!url) {
        toast.error(`No ${type === 'pdf' ? 'PDF' : '3D'} report available.`);
        return;
      }
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to open Visbody report link.');
    }
  };

  const filteredScans = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRecords.filter((r) => {
      const isLinked = Boolean(r.memberId) && r.linkStatus !== 'unmatched';
      if (filterMode === 'linked' && !isLinked) return false;
      if (filterMode === 'unmatched' && isLinked) return false;
      if (filterMode === 'high_vf' && (!r.visceralFatLevel || r.visceralFatLevel < 10)) return false;
      if (!q) return true;
      const member = r.memberId ? clientById.get(r.memberId) : undefined;
      return (
        String(r.visbodyStudentName || '').toLowerCase().includes(q) ||
        String(r.visbodyStudentEmail || '').toLowerCase().includes(q) ||
        String(r.visbodyStudentMobile || '').toLowerCase().includes(q) ||
        String(member?.name || '').toLowerCase().includes(q) ||
        String(member?.memberId || '').toLowerCase().includes(q) ||
        String(member?.phone || '').toLowerCase().includes(q)
      );
    });
  }, [allRecords, filterMode, search, clientById]);

  const unmatchedList = unmatchedData?.unmatched || [];

  return (
    <div className="space-y-5">
      {/* Status Banner */}
      <Card className="border-cyan-500/30 bg-gradient-to-br from-cyan-500/10 via-card to-card">
        <CardContent className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="h-11 w-11 rounded-2xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center shrink-0">
                <Scale className="h-5 w-5 text-cyan-500" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base sm:text-lg font-black tracking-tight">Visbody-M60 Cloud Sync Hub</h2>
                  {status?.configured ? (
                    <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30 text-[10px] gap-1">
                      <CheckCircle2 className="h-3 w-3" />
                      Connected · Store #{status.storeId || '—'} ({status.storeName || 'Visbody'})
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300 text-[10px] gap-1">
                      <AlertTriangle className="h-3 w-3" /> Not Configured
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  Pulls 3D body composition, segmental muscle/fat, posture scores &amp; PDF/3D reports directly into INZAN Member Profiles, Coach Portal, Nutrition &amp; Member App.
                  {status?.lastSyncedAt ? ` Last synced: ${fmtDate(status.lastSyncedAt)}` : ''}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href="https://www.visbody.ai/report/user-bind"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border bg-background hover:bg-muted text-xs font-bold"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Visbody Portal
              </a>
              {isAdmin && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs font-bold gap-1.5"
                  onClick={() => setShowConfig((v) => !v)}
                >
                  <Settings2 className="h-3.5 w-3.5" /> Credentials
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={syncing || !status?.configured}
                onClick={() => handleSync(false)}
                className="h-8 text-xs font-bold gap-1.5 bg-cyan-600 hover:bg-cyan-500 text-white"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Syncing...' : 'Sync Now'}
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
            <div className="rounded-xl border border-border bg-background/70 p-3">
              <div className="text-[10px] font-bold uppercase text-muted-foreground">Synced Scans</div>
              <div className="text-xl font-black font-mono text-foreground">{status?.totalVisbodyScans ?? allRecords.length}</div>
            </div>
            <div className="rounded-xl border border-border bg-background/70 p-3">
              <div className="text-[10px] font-bold uppercase text-muted-foreground">Auto / Linked</div>
              <div className="text-xl font-black font-mono text-emerald-500">{status?.linkedCount ?? 0}</div>
            </div>
            <div className="rounded-xl border border-border bg-background/70 p-3">
              <div className="text-[10px] font-bold uppercase text-muted-foreground">Unmatched Queue</div>
              <div className="text-xl font-black font-mono text-amber-500">{status?.unmatchedCount ?? unmatchedList.length}</div>
            </div>
            <div className="rounded-xl border border-border bg-background/70 p-3">
              <div className="text-[10px] font-bold uppercase text-muted-foreground">Unbound on Scanner</div>
              <div className="text-xl font-black font-mono text-cyan-500">{unmatchedData?.unboundQueue?.length ?? 0}</div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Admin Credentials Form */}
      {isAdmin && showConfig && (
        <Card className="border-border bg-card">
          <CardContent className="p-4 space-y-3">
            <div className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
              Visbody WellnessHub Runtime Credentials (Stored encrypted/admin-only in DB, never in git)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label className="text-xs font-bold">Store Account Email</Label>
                <Input value={cfgEmail} onChange={(e) => setCfgEmail(e.target.value)} placeholder="store@visbody.ai" className="h-9 text-xs" />
              </div>
              <div>
                <Label className="text-xs font-bold">Password {status?.configured ? '(leave blank to keep)' : ''}</Label>
                <Input type="password" value={cfgPassword} onChange={(e) => setCfgPassword(e.target.value)} placeholder="••••••••" className="h-9 text-xs" />
              </div>
              <div className="flex items-end gap-2">
                <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer pb-2">
                  <input type="checkbox" checked={cfgAutoSync} onChange={(e) => setCfgAutoSync(e.target.checked)} />
                  Auto-sync on cron
                </label>
                <Button type="button" size="sm" disabled={savingCfg} onClick={handleSaveConfig} className="ml-auto font-bold">
                  {savingCfg ? 'Verifying...' : 'Verify & Save'}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Unmatched Queue */}
      {unmatchedList.length > 0 && (
        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-black flex items-center gap-2 text-amber-600 dark:text-amber-300">
                <Link2 className="h-4 w-4" />
                Unmatched Visbody Scans ({unmatchedList.length}) — 1-Click Link to Member Profile
              </h3>
            </div>
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
              {unmatchedList.map((rec) => {
                const pq = (pickerQueries[rec.id] || '').trim().toLowerCase();
                const searchMatches = pq.length >= 2
                  ? clients
                      .filter((c) => {
                        return (
                          (c.name || '').toLowerCase().includes(pq) ||
                          (c.phone || '').toLowerCase().includes(pq) ||
                          (c.memberId || '').toLowerCase().includes(pq) ||
                          (c.email || '').toLowerCase().includes(pq)
                        );
                      })
                      .slice(0, 5)
                  : [];
                const suggestions = rec.suggestedClients || [];
                return (
                  <div key={rec.id} className="rounded-xl border border-border bg-card p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm">{String(rec.visbodyStudentName || 'Unnamed Visbody User')}</span>
                          {rec.weight ? (
                            <Badge variant="outline" className="text-[10px] font-mono">
                              {String(rec.weight)}kg
                              {rec.bodyFat ? ` · ${String(rec.bodyFat)}% BF` : ''}
                              {rec.inbodyScore ? ` · Score ${String(rec.inbodyScore)}` : ''}
                            </Badge>
                          ) : null}
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          {fmtDate(String(rec.date || ''))}
                          {rec.visbodyStudentEmail ? ` · ${String(rec.visbodyStudentEmail)}` : ''}
                          {rec.visbodyStudentMobile ? ` · ${String(rec.visbodyStudentMobile)}` : ''}
                        </p>
                      </div>
                      {rec.visbodyNumericId && (
                        <div className="flex items-center gap-1">
                          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-[10px] font-bold" onClick={() => handleOpenLink(Number(rec.visbodyNumericId), 'pdf')}>
                            <FileText className="h-3 w-3 mr-1" /> PDF
                          </Button>
                          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-[10px] font-bold" onClick={() => handleOpenLink(Number(rec.visbodyNumericId), 'html')}>
                            <Box className="h-3 w-3 mr-1" /> 3D
                          </Button>
                        </div>
                      )}
                    </div>

                    {suggestions.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-bold uppercase text-muted-foreground">Suggested:</span>
                        {suggestions.map((sg) => (
                          <Button
                            key={sg.id}
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busyRecordId === rec.id}
                            onClick={() => handleLink(rec, sg.id)}
                            className="h-6 text-[10px] font-bold border-emerald-500/40 text-emerald-600 dark:text-emerald-300 hover:bg-emerald-500/10"
                          >
                            Link {sg.name} {sg.memberId ? `(#${sg.memberId})` : ''}
                          </Button>
                        ))}
                      </div>
                    )}

                    <div className="space-y-1">
                      <Input
                        value={pickerQueries[rec.id] || ''}
                        onChange={(e) => setPickerQueries((p) => ({ ...p, [rec.id]: e.target.value }))}
                        placeholder="Search any INZAN member by name, phone, email, or Member ID to link..."
                        className="h-8 text-xs"
                      />
                      {searchMatches.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {searchMatches.map((m) => (
                            <Button
                              key={m.id}
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={busyRecordId === rec.id}
                              onClick={() => handleLink(rec, m.id)}
                              className="h-6 text-[10px] font-bold"
                            >
                              Link: {m.name} {m.memberId ? `(#${m.memberId})` : m.phone ? `· ${m.phone}` : ''}
                            </Button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* All Synced Scans Directory */}
      <Card className="border-border bg-card">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="relative flex-1 max-w-md">
              <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search Visbody name, email, member, ID..." className="h-8 pl-8 text-xs" />
            </div>
            <div className="flex flex-wrap gap-1">
              {([
                { id: 'all', label: `All (${allRecords.length})` },
                { id: 'linked', label: 'Linked' },
                { id: 'unmatched', label: 'Unmatched' },
                { id: 'high_vf', label: 'High Visceral Fat ≥10' },
              ] as const).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterMode(f.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                    filterMode === f.id
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-muted/50 text-muted-foreground border-transparent hover:text-foreground'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="py-10 text-center text-xs text-muted-foreground">Loading Visbody scans...</div>
          ) : filteredScans.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">No scans match this filter yet. Click <strong>Sync Now</strong> to pull scans from Visbody-M60.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-2 text-left font-bold">Date</th>
                    <th className="py-2 text-left font-bold">Visbody Profile</th>
                    <th className="py-2 text-left font-bold">Linked INZAN Member</th>
                    <th className="py-2 text-right font-bold">Weight</th>
                    <th className="py-2 text-right font-bold">BF%</th>
                    <th className="py-2 text-right font-bold">SMM</th>
                    <th className="py-2 text-right font-bold">Score</th>
                    <th className="py-2 text-right font-bold">VF</th>
                    <th className="py-2 text-right font-bold">Reports</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {filteredScans.map((r) => {
                    const member = r.memberId && r.linkStatus !== 'unmatched' ? clientById.get(r.memberId) : undefined;
                    return (
                      <tr key={r.id} className="hover:bg-muted/30">
                        <td className="py-2 whitespace-nowrap text-muted-foreground">{fmtDate(r.date)}</td>
                        <td className="py-2">
                          <div className="font-semibold text-foreground">{r.visbodyStudentName || '—'}</div>
                          <div className="text-[10px] text-muted-foreground">{r.visbodyStudentEmail || r.visbodyStudentMobile || ''}</div>
                        </td>
                        <td className="py-2">
                          {member ? (
                            <button
                              type="button"
                              onClick={() => onOpenMemberProfile(member.id)}
                              className="inline-flex items-center gap-1 font-bold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                            >
                              {member.name} {member.memberId ? `(#${member.memberId})` : ''}
                              <ExternalLink className="h-3 w-3" />
                            </button>
                          ) : (
                            <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-600 dark:text-amber-300">Unmatched</Badge>
                          )}
                        </td>
                        <td className="py-2 text-right font-mono font-bold">{r.weight ? `${r.weight}kg` : '—'}</td>
                        <td className="py-2 text-right font-mono">{r.bodyFat !== undefined ? `${r.bodyFat}%` : '—'}</td>
                        <td className="py-2 text-right font-mono">{r.muscleMass !== undefined ? `${r.muscleMass}kg` : '—'}</td>
                        <td className="py-2 text-right font-mono font-bold text-cyan-500">{r.inbodyScore ?? '—'}</td>
                        <td className={`py-2 text-right font-mono font-bold ${r.visceralFatLevel && r.visceralFatLevel >= 10 ? 'text-amber-500' : ''}`}>
                          {r.visceralFatLevel ?? '—'}
                        </td>
                        <td className="py-2 text-right whitespace-nowrap">
                          {r.visbodyNumericId && (
                            <>
                              <Button type="button" size="sm" variant="ghost" className="h-6 px-1.5 text-[10px]" onClick={() => handleOpenLink(r.visbodyNumericId!, 'pdf')}>
                                <FileText className="h-3 w-3" />
                              </Button>
                              <Button type="button" size="sm" variant="ghost" className="h-6 px-1.5 text-[10px]" onClick={() => handleOpenLink(r.visbodyNumericId!, 'html')}>
                                <Box className="h-3 w-3" />
                              </Button>
                            </>
                          )}
                          {member && (
                            <Button type="button" size="sm" variant="ghost" className="h-6 px-1.5 text-[10px] text-muted-foreground hover:text-rose-500" title="Unlink" onClick={() => handleUnlink(r.id)}>
                              <Unlink className="h-3 w-3" />
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Globe,
  ExternalLink,
  Copy,
  Check,
  History,
  RotateCcw,
  Trash2,
  Eye,
  Lock,
  Shield,
  Users,
  Upload,
  FileCode2,
  Link2,
  PauseCircle,
  PlayCircle,
  Sparkles,
  RefreshCw,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { auth } from '../firebase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  compileMicrositeHtml,
  detectSourceFormat,
  MicrositeSourceFormat,
  normalizeSlug,
  validateRedirectUrl,
  validateSubdomainSlug,
} from '../utils/micrositeCompiler';

interface MicrositeItem {
  slug: string;
  url: string;
  title: string;
  description: string;
  mode: 'hosted' | 'redirect';
  sourceFormat: string;
  targetUrl: string;
  visibility: 'public' | 'pin' | 'staff';
  hasPin: boolean;
  status: 'live' | 'unpublished';
  currentVersion: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

interface MicrositeVersionItem {
  id: number;
  slug: string;
  version: number;
  mode: 'hosted' | 'redirect';
  sourceFormat: string;
  targetUrl: string;
  note: string;
  createdBy: string;
  createdAt: string;
  sourceCode?: string;
  compiledHtml?: string;
}

const DEFAULT_WORKER_API_URL =
  'https://mitrixo-edge-router.michaelmitry13.workers.dev/api/inzan/microsites';

function resolveMicrositeApiCandidates(): string[] {
  const custom = String((import.meta as any).env?.VITE_INZAN_MICROSITES_API_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const list: string[] = [];
  if (custom) list.push(custom);
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    if (host.includes('inzanathletics.com') && host !== 'inzan-crm.pages.dev') {
      list.push('/api/inzan/microsites');
    }
  }
  list.push(DEFAULT_WORKER_API_URL);
  return Array.from(new Set(list));
}

async function callMicrositeApi<T = any>(
  subPath = '',
  init: RequestInit = {}
): Promise<T> {
  const token = await auth.currentUser?.getIdToken(true);
  if (!token) {
    throw new Error('You must be signed in as an INZAN administrator.');
  }

  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const candidates = resolveMicrositeApiCandidates();
  let lastError: Error | null = null;

  for (const base of candidates) {
    try {
      const res = await fetch(`${base}${subPath}`, {
        ...init,
        headers,
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        // Pages SPA fallback or HTML proxy response — try next API base URL
        lastError = new Error(`Endpoint ${base} returned non-JSON (${res.status}).`);
        continue;
      }
      const data = await res.json();
      if (!res.ok || data?.ok === false) {
        throw new Error(data?.error || `Request failed (${res.status}).`);
      }
      return data as T;
    } catch (err: any) {
      lastError = err instanceof Error ? err : new Error(String(err));
      // Do not fall through on deliberate 400/401/403/404 validation errors from a real API
      if (
        lastError.message &&
        !lastError.message.includes('returned non-JSON') &&
        !lastError.message.includes('Failed to fetch')
      ) {
        throw lastError;
      }
    }
  }

  throw lastError || new Error('Unable to reach Cloudflare Subdomains API.');
}

const SAMPLE_MARKDOWN = `# INZAN Athletics Staff Guidebook

Welcome to the official **INZAN Athletics** operational guide. Edit this text or paste any document from Claude.

## Daily Opening Checklist
1. Verify turnstiles and locker kiosks are online by 05:45.
2. Review today's group class roster in the CRM.
3. Confirm smoothie & towel stock at Earth's Kitchen.

## Role Responsibilities
| Role | Primary Focus |
| --- | --- |
| Front Desk | Member check-in, guest passes, smart lockers |
| Coach | Session delivery, assessments, floor safety |
| Management | Daily closeout, approvals, QA audits |
`;

export default function AdminSubdomainsManager() {
  const [microsites, setMicrosites] = useState<MicrositeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [dnsBannerOpen, setDnsBannerOpen] = useState(false);

  // Form state
  const [slugInput, setSlugInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [descriptionInput, setDescriptionInput] = useState('');
  const [mode, setMode] = useState<'hosted' | 'redirect'>('hosted');
  const [sourceFormat, setSourceFormat] = useState<MicrositeSourceFormat>('markdown');
  const [sourceFormatManual, setSourceFormatManual] = useState(false);
  const [sourceCode, setSourceCode] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'pin' | 'staff'>('public');
  const [pinInput, setPinInput] = useState('');
  const [versionNote, setVersionNote] = useState('');
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Preview & History modals
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [historyModal, setHistoryModal] = useState<{
    site: MicrositeItem;
    versions: MicrositeVersionItem[];
    loading: boolean;
  } | null>(null);

  const fetchMicrosites = useCallback(async () => {
    setLoading(true);
    try {
      const data = await callMicrositeApi<{ microsites: MicrositeItem[] }>('');
      setMicrosites(Array.isArray(data.microsites) ? data.microsites : []);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load published subdomains.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMicrosites();
  }, [fetchMicrosites]);

  const slugValidation = useMemo(() => validateSubdomainSlug(slugInput), [slugInput]);
  const redirectValidation = useMemo(
    () => (mode === 'redirect' ? validateRedirectUrl(targetUrl) : { valid: true }),
    [mode, targetUrl]
  );

  const existingSite = useMemo(
    () => microsites.find((m) => m.slug === slugValidation.slug),
    [microsites, slugValidation.slug]
  );

  const handleSourceChange = (nextText: string, filename = '') => {
    setSourceCode(nextText);
    if (!sourceFormatManual) {
      setSourceFormat(detectSourceFormat(nextText, filename));
    }
  };

  const handleFileImport = async (file: File | undefined | null) => {
    if (!file) return;
    if (file.size > 4.5 * 1024 * 1024) {
      toast.error('File is larger than 4.5 MB.');
      return;
    }
    const text = await file.text();
    const detected = detectSourceFormat(text, file.name);
    setSourceFormatManual(false);
    setSourceFormat(detected);
    setSourceCode(text);
    setMode('hosted');
    if (!slugInput.trim()) {
      setSlugInput(normalizeSlug(file.name.replace(/\.[^.]+$/, '')));
    }
    if (!titleInput.trim()) {
      const cleanName = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
      setTitleInput(cleanName);
    }
    toast.success(`Loaded ${file.name} (${detected.toUpperCase()})`);
  };

  const handleOpenPreview = () => {
    if (!sourceCode.trim()) {
      toast.error('Paste HTML, React Artifact code, or Markdown first.');
      return;
    }
    const html = compileMicrositeHtml({
      title: titleInput.trim() || slugValidation.slug || 'INZAN Preview',
      format: sourceFormat,
      sourceCode,
    });
    setPreviewHtml(html);
  };

  const resetForm = () => {
    setSlugInput('');
    setTitleInput('');
    setDescriptionInput('');
    setMode('hosted');
    setSourceFormat('markdown');
    setSourceFormatManual(false);
    setSourceCode('');
    setTargetUrl('');
    setVisibility('public');
    setPinInput('');
    setVersionNote('');
    setEditingSlug(null);
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slugValidation.valid) {
      toast.error(slugValidation.reason || 'Invalid subdomain name.');
      return;
    }
    if (!titleInput.trim()) {
      toast.error('Enter a page title.');
      return;
    }
    if (mode === 'hosted' && !sourceCode.trim()) {
      toast.error('Paste code/Markdown or upload a file from Claude.');
      return;
    }
    if (mode === 'redirect' && !redirectValidation.valid) {
      toast.error(redirectValidation.reason || 'Enter a valid https:// URL.');
      return;
    }
    if (visibility === 'pin') {
      const hasExistingPin = Boolean(existingSite?.hasPin);
      if (!pinInput.trim() && !hasExistingPin) {
        toast.error('Enter a 4–8 digit PIN for PIN-protected pages.');
        return;
      }
      if (pinInput.trim() && !/^\d{4,8}$/.test(pinInput.trim())) {
        toast.error('PIN must be 4 to 8 digits.');
        return;
      }
    }

    setSaving(true);
    try {
      const compiledHtml =
        mode === 'hosted'
          ? compileMicrositeHtml({
              title: titleInput.trim(),
              format: sourceFormat,
              sourceCode,
            })
          : '';

      const res = await callMicrositeApi<{ microsite: MicrositeItem }>('', {
        method: 'POST',
        body: JSON.stringify({
          slug: slugValidation.slug,
          title: titleInput.trim(),
          description: descriptionInput.trim(),
          mode,
          sourceFormat: mode === 'redirect' ? 'link' : sourceFormat,
          sourceCode: mode === 'redirect' ? targetUrl.trim() : sourceCode,
          compiledHtml,
          targetUrl: mode === 'redirect' ? redirectValidation.normalizedUrl || targetUrl.trim() : '',
          visibility,
          pin: visibility === 'pin' && pinInput.trim() ? pinInput.trim() : undefined,
          status: 'live',
          note: versionNote.trim() || undefined,
        }),
      });

      toast.success(
        `Published ${res.microsite.url} (v${res.microsite.currentVersion})`
      );
      await fetchMicrosites();
      setEditingSlug(res.microsite.slug);
      setVersionNote('');
      setPinInput('');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to publish subdomain.');
    } finally {
      setSaving(false);
    }
  };

  const handleLoadForEdit = async (site: MicrositeItem) => {
    setEditingSlug(site.slug);
    setSlugInput(site.slug);
    setTitleInput(site.title);
    setDescriptionInput(site.description || '');
    setMode(site.mode);
    setVisibility(site.visibility);
    setTargetUrl(site.targetUrl || '');
    setPinInput('');
    setVersionNote('');
    if (site.mode === 'hosted') {
      setSourceFormat(
        (['html', 'react', 'markdown'].includes(site.sourceFormat)
          ? site.sourceFormat
          : 'html') as MicrositeSourceFormat
      );
      setSourceFormatManual(true);
      try {
        const res = await callMicrositeApi<{ versions: MicrositeVersionItem[] }>(
          `/${encodeURIComponent(site.slug)}/versions?includeSource=1`
        );
        const current =
          res.versions.find((v) => v.version === site.currentVersion) || res.versions[0];
        if (current?.sourceCode) {
          setSourceCode(current.sourceCode);
        }
      } catch (err: any) {
        toast.error(err?.message || 'Loaded metadata, but could not fetch source code.');
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenHistory = async (site: MicrositeItem) => {
    setHistoryModal({ site, versions: [], loading: true });
    try {
      const res = await callMicrositeApi<{ versions: MicrositeVersionItem[] }>(
        `/${encodeURIComponent(site.slug)}/versions`
      );
      setHistoryModal({ site, versions: res.versions || [], loading: false });
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load version history.');
      setHistoryModal(null);
    }
  };

  const handleRollback = async (slug: string, version: number) => {
    try {
      const res = await callMicrositeApi<{ microsite: MicrositeItem }>(
        `/${encodeURIComponent(slug)}/rollback`,
        {
          method: 'POST',
          body: JSON.stringify({ version }),
        }
      );
      toast.success(`Restored ${res.microsite.url} to v${version}`);
      setHistoryModal(null);
      await fetchMicrosites();
    } catch (err: any) {
      toast.error(err?.message || 'Rollback failed.');
    }
  };

  const handleToggleStatus = async (site: MicrositeItem) => {
    const nextStatus = site.status === 'live' ? 'unpublished' : 'live';
    try {
      await callMicrositeApi(`/${encodeURIComponent(site.slug)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      toast.success(
        nextStatus === 'live'
          ? `${site.url} is now Live`
          : `${site.url} paused`
      );
      await fetchMicrosites();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update status.');
    }
  };

  const handleDelete = async (site: MicrositeItem) => {
    if (
      !window.confirm(
        `Delete ${site.slug}.inzanathletics.com and all ${site.currentVersion} version(s)? This cannot be undone.`
      )
    ) {
      return;
    }
    try {
      await callMicrositeApi(`/${encodeURIComponent(site.slug)}`, {
        method: 'DELETE',
      });
      toast.success(`Deleted ${site.slug}.inzanathletics.com`);
      if (editingSlug === site.slug) resetForm();
      await fetchMicrosites();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete subdomain.');
    }
  };

  const copyUrl = async (url: string, slug: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedSlug(slug);
      setTimeout(() => setCopiedSlug(null), 2000);
    } catch {
      toast.error('Copy failed.');
    }
  };

  return (
    <div className="space-y-6 p-4 md:p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="h-10 w-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <Globe className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-2xl font-black tracking-tight uppercase">
                Subdomains & Guides
              </h1>
              <p className="text-xs text-muted-foreground">
                Self-serve Cloudflare Edge publisher for owner handbooks, SOPs, and Claude artifacts on{' '}
                <span className="font-mono text-amber-400">*.inzanathletics.com</span>
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDnsBannerOpen((v) => !v)}
          >
            <AlertTriangle className="h-3.5 w-3.5 mr-1.5 text-amber-400" />
            Cloudflare Wildcard Setup
            {dnsBannerOpen ? (
              <ChevronUp className="h-3.5 w-3.5 ml-1" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 ml-1" />
            )}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={fetchMicrosites} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Collapsible 1-time Cloudflare DNS & Route Checklist */}
      {dnsBannerOpen && (
        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2 text-amber-300">
              <Sparkles className="h-4 w-4" />
              One-Time Cloudflare DNS & Wildcard Route Setup
            </CardTitle>
            <CardDescription className="text-xs">
              Once these two rules exist in the <span className="font-mono">inzanathletics.com</span> Cloudflare zone, every new subdomain goes live automatically in under 2 seconds with zero IT involvement.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-xs space-y-2">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-lg border border-border bg-background/60 p-3 space-y-1">
                <div className="font-bold text-foreground">1. Wildcard DNS Record (Cloudflare DNS)</div>
                <div>Type: <code className="text-amber-300">AAAA</code> · Name: <code className="text-amber-300">*</code> · IPv6: <code className="text-amber-300">100::</code> · Proxy: <strong className="text-emerald-400">Proxied (Orange Cloud)</strong></div>
              </div>
              <div className="rounded-lg border border-border bg-background/60 p-3 space-y-1">
                <div className="font-bold text-foreground">2. Wildcard Worker Route (Workers Routes)</div>
                <div>Route: <code className="text-amber-300">*.inzanathletics.com/*</code> → Worker: <code className="text-emerald-400">mitrixo-edge-router</code></div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Publisher Studio */}
        <Card className="lg:col-span-7 border-border/80">
          <CardHeader className="pb-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">
                  {editingSlug ? `Update ${editingSlug}.inzanathletics.com` : 'Publish New Subdomain'}
                </CardTitle>
                <CardDescription className="text-xs">
                  Paste HTML/React/Markdown from Claude for permanent white-label hosting, or paste a Claude link for instant redirect.
                </CardDescription>
              </div>
              {editingSlug && (
                <Button type="button" variant="ghost" size="sm" onClick={resetForm}>
                  + New Site
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={handlePublish} className="space-y-4">
              {/* Subdomain Slug + Title */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Subdomain Name
                  </label>
                  <div className="flex items-center rounded-md border border-input bg-background px-3 focus-within:ring-1 focus-within:ring-amber-500">
                    <input
                      type="text"
                      value={slugInput}
                      onChange={(e) => {
                        setSlugInput(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''));
                        if (editingSlug && e.target.value !== editingSlug) {
                          setEditingSlug(null);
                        }
                      }}
                      placeholder="guidebook"
                      className="h-9 w-full bg-transparent text-sm font-mono outline-none"
                    />
                    <span className="text-xs text-muted-foreground font-mono shrink-0">
                      .inzanathletics.com
                    </span>
                  </div>
                  {slugInput && (
                    <div className="text-[11px] flex items-center gap-1.5">
                      {slugValidation.valid ? (
                        <span className="text-emerald-400 flex items-center gap-1">
                          <CheckCircle2 className="h-3 w-3" />
                          https://{slugValidation.slug}.inzanathletics.com
                          {existingSite ? ` (will publish v${existingSite.currentVersion + 1})` : ' (Available)'}
                        </span>
                      ) : (
                        <span className="text-rose-400">{slugValidation.reason}</span>
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Page Title
                  </label>
                  <Input
                    value={titleInput}
                    onChange={(e) => setTitleInput(e.target.value)}
                    placeholder="INZAN Owner Guidebook"
                  />
                </div>
              </div>

              {/* Dual-Mode Selector */}
              <div className="space-y-2">
                <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Publishing Mode
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMode('hosted')}
                    className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition-all ${
                      mode === 'hosted'
                        ? 'border-amber-500 bg-amber-500/10 text-foreground'
                        : 'border-border bg-background/50 text-muted-foreground hover:border-border/80'
                    }`}
                  >
                    <FileCode2 className="h-4 w-4 shrink-0 text-amber-400" />
                    <div>
                      <div className="text-xs font-bold">Host Permanently</div>
                      <div className="text-[11px] text-muted-foreground">
                        White-label on Cloudflare Edge
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('redirect')}
                    className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition-all ${
                      mode === 'redirect'
                        ? 'border-emerald-500 bg-emerald-500/10 text-foreground'
                        : 'border-border bg-background/50 text-muted-foreground hover:border-border/80'
                    }`}
                  >
                    <Link2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    <div>
                      <div className="text-xs font-bold">Quick Link Redirect</div>
                      <div className="text-[11px] text-muted-foreground">
                        Paste Claude share URL directly
                      </div>
                    </div>
                  </button>
                </div>
              </div>

              {/* Mode-Specific Editor */}
              {mode === 'hosted' ? (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {(['markdown', 'react', 'html'] as MicrositeSourceFormat[]).map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => {
                            setSourceFormat(fmt);
                            setSourceFormatManual(true);
                          }}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold uppercase tracking-wider border transition-colors ${
                            sourceFormat === fmt
                              ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                              : 'border-border text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          {fmt === 'markdown' ? 'Markdown Handbook' : fmt === 'react' ? 'React / Claude TSX' : 'HTML'}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSourceFormat('markdown');
                          setSourceFormatManual(true);
                          handleSourceChange(SAMPLE_MARKDOWN);
                          if (!titleInput) setTitleInput('INZAN Staff Guidebook');
                          if (!slugInput) setSlugInput('guidebook');
                        }}
                        className="text-[11px] text-amber-400 hover:underline"
                      >
                        Load Handbook Template
                      </button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload className="h-3.5 w-3.5 mr-1.5" />
                        Upload File
                      </Button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".html,.htm,.jsx,.tsx,.md,.markdown,.txt"
                        className="hidden"
                        onChange={(e) => handleFileImport(e.target.files?.[0])}
                      />
                    </div>
                  </div>

                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDragging(false);
                      handleFileImport(e.dataTransfer.files?.[0]);
                    }}
                    className={`rounded-xl border transition-colors ${
                      isDragging ? 'border-amber-400 bg-amber-500/10' : 'border-border'
                    }`}
                  >
                    <textarea
                      value={sourceCode}
                      onChange={(e) => handleSourceChange(e.target.value)}
                      rows={11}
                      spellCheck={false}
                      placeholder={
                        sourceFormat === 'markdown'
                          ? 'Paste Markdown guide (# Title, ## Sections...) or drop a .md file here'
                          : sourceFormat === 'react'
                          ? 'Paste Claude React Artifact code (export default function App() ...) or drop .jsx/.tsx'
                          : 'Paste complete HTML or drop an .html file downloaded from Claude'
                      }
                      className="w-full rounded-xl bg-background/80 p-3 font-mono text-xs leading-relaxed outline-none resize-y"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Claude Artifact or Destination URL
                  </label>
                  <Input
                    type="url"
                    value={targetUrl}
                    onChange={(e) => setTargetUrl(e.target.value)}
                    placeholder="https://claude.ai/artifact/QRW3YxabntPyXNymKAxyE1#roles"
                    className="font-mono text-xs"
                  />
                  {targetUrl && (
                    <div className="text-[11px]">
                      {redirectValidation.valid ? (
                        <span className="text-emerald-400 flex items-center gap-1.5">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {redirectValidation.isClaudeArtifact
                            ? 'Detected Claude Artifact URL — hash fragments (#section) are preserved automatically.'
                            : 'Valid HTTPS destination.'}
                        </span>
                      ) : (
                        <span className="text-rose-400">{redirectValidation.reason}</span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Access Control & Note */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setVisibility('public')}
                  className={`flex items-center gap-2 p-2.5 rounded-lg border text-xs font-semibold ${
                    visibility === 'public'
                      ? 'border-emerald-500 bg-emerald-500/10 text-emerald-300'
                      : 'border-border text-muted-foreground'
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" /> Public Link
                </button>
                <button
                  type="button"
                  onClick={() => setVisibility('pin')}
                  className={`flex items-center gap-2 p-2.5 rounded-lg border text-xs font-semibold ${
                    visibility === 'pin'
                      ? 'border-amber-500 bg-amber-500/10 text-amber-300'
                      : 'border-border text-muted-foreground'
                  }`}
                >
                  <Lock className="h-3.5 w-3.5" /> PIN Gate
                </button>
                <button
                  type="button"
                  onClick={() => setVisibility('staff')}
                  className={`flex items-center gap-2 p-2.5 rounded-lg border text-xs font-semibold ${
                    visibility === 'staff'
                      ? 'border-sky-500 bg-sky-500/10 text-sky-300'
                      : 'border-border text-muted-foreground'
                  }`}
                >
                  <Shield className="h-3.5 w-3.5" /> Staff Only
                </button>
              </div>

              {visibility === 'pin' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Passcode (4–8 Digits)
                  </label>
                  <Input
                    type="password"
                    inputMode="numeric"
                    maxLength={8}
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
                    placeholder={
                      existingSite?.hasPin
                        ? 'Leave blank to keep existing PIN, or enter new 4–8 digit PIN'
                        : 'e.g. 2580'
                    }
                    className="font-mono"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  value={descriptionInput}
                  onChange={(e) => setDescriptionInput(e.target.value)}
                  placeholder="Short internal description (optional)"
                  className="text-xs"
                />
                <Input
                  value={versionNote}
                  onChange={(e) => setVersionNote(e.target.value)}
                  placeholder="Version note (e.g. Added locker rules)"
                  className="text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                {mode === 'hosted' && (
                  <Button type="button" variant="outline" onClick={handleOpenPreview}>
                    <Eye className="h-4 w-4 mr-1.5" />
                    Live Preview
                  </Button>
                )}
                <Button
                  type="submit"
                  disabled={saving}
                  className="bg-amber-500 hover:bg-amber-600 text-black font-bold"
                >
                  <Globe className="h-4 w-4 mr-1.5" />
                  {saving
                    ? 'Publishing...'
                    : existingSite
                    ? `Publish v${existingSite.currentVersion + 1}`
                    : 'Publish to Cloudflare'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Right: Published Sites List */}
        <Card className="lg:col-span-5 border-border/80">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center justify-between">
              <span>Published Subdomains ({microsites.length})</span>
            </CardTitle>
            <CardDescription className="text-xs">
              Edit, preview, pause, or roll back any published subdomain in 1 click.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {loading ? (
              <div className="py-12 text-center text-xs text-muted-foreground">
                Loading Cloudflare registry...
              </div>
            ) : microsites.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-8 text-center space-y-2">
                <Globe className="h-8 w-8 mx-auto text-muted-foreground/60" />
                <div className="text-sm font-semibold">No custom subdomains yet</div>
                <p className="text-xs text-muted-foreground">
                  Publish your first handbook or Claude artifact link on the left (for example{' '}
                  <span className="font-mono text-amber-400">guidebook.inzanathletics.com</span>).
                </p>
              </div>
            ) : (
              microsites.map((site) => (
                <div
                  key={site.slug}
                  className="rounded-xl border border-border bg-background/50 p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-sm truncate">{site.title}</span>
                        <Badge
                          variant="outline"
                          className={
                            site.status === 'live'
                              ? 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10 text-[10px]'
                              : 'border-zinc-500/40 text-zinc-400 bg-zinc-500/10 text-[10px]'
                          }
                        >
                          {site.status === 'live' ? 'LIVE' : 'PAUSED'}
                        </Badge>
                        <Badge variant="outline" className="text-[10px] font-mono">
                          v{site.currentVersion}
                        </Badge>
                      </div>
                      <a
                        href={site.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-mono text-amber-400 hover:underline inline-flex items-center gap-1 mt-0.5 break-all"
                      >
                        {site.url}
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Badge variant="secondary" className="text-[10px] uppercase">
                      {site.mode === 'redirect' ? 'Link Redirect' : `${site.sourceFormat} Hosted`}
                    </Badge>
                    <Badge variant="secondary" className="text-[10px] uppercase">
                      {site.visibility === 'pin' ? (
                        <span className="inline-flex items-center gap-1">
                          <Lock className="h-2.5 w-2.5" /> PIN
                        </span>
                      ) : site.visibility === 'staff' ? (
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-2.5 w-2.5" /> Staff Only
                        </span>
                      ) : (
                        'Public'
                      )}
                    </Badge>
                  </div>

                  {site.description && (
                    <p className="text-xs text-muted-foreground line-clamp-2">{site.description}</p>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2.5 text-[11px]"
                      onClick={() => copyUrl(site.url, site.slug)}
                    >
                      {copiedSlug === site.slug ? (
                        <Check className="h-3 w-3 mr-1 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3 mr-1" />
                      )}
                      Copy URL
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2.5 text-[11px]"
                      onClick={() => handleLoadForEdit(site)}
                    >
                      Edit
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2.5 text-[11px]"
                      onClick={() => handleOpenHistory(site)}
                    >
                      <History className="h-3 w-3 mr-1" /> History
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2.5 text-[11px]"
                      onClick={() => handleToggleStatus(site)}
                    >
                      {site.status === 'live' ? (
                        <>
                          <PauseCircle className="h-3 w-3 mr-1" /> Pause
                        </>
                      ) : (
                        <>
                          <PlayCircle className="h-3 w-3 mr-1 text-emerald-400" /> Go Live
                        </>
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[11px] text-rose-400 hover:text-rose-300"
                      onClick={() => handleDelete(site)}
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* Live Preview Modal */}
      <Dialog open={previewHtml !== null} onOpenChange={(open) => !open && setPreviewHtml(null)}>
        <DialogContent className="max-w-5xl h-[85vh] flex flex-col p-0 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <div>
              <DialogTitle className="text-sm">
                Preview: {(slugValidation.slug || 'page')}.inzanathletics.com
              </DialogTitle>
              <DialogDescription className="text-xs">
                Sandboxed preview of the exact HTML bundle that will be served from Cloudflare Edge.
              </DialogDescription>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => setPreviewHtml(null)}>
              <X className="h-4 w-4" />
            </Button>
          </div>
          {previewHtml && (
            <iframe
              title="INZAN Microsite Preview"
              sandbox="allow-scripts"
              srcDoc={previewHtml}
              className="w-full flex-1 bg-black border-0"
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Version History & Rollback Modal */}
      <Dialog
        open={historyModal !== null}
        onOpenChange={(open) => !open && setHistoryModal(null)}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base">
              Version History · {historyModal?.site.slug}.inzanathletics.com
            </DialogTitle>
            <DialogDescription className="text-xs">
              Restore any previous published snapshot immediately without re-uploading.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
            {historyModal?.loading ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                Loading version snapshots...
              </div>
            ) : (
              historyModal?.versions.map((ver) => {
                const isCurrent = ver.version === historyModal.site.currentVersion;
                return (
                  <div
                    key={ver.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border p-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold">v{ver.version}</span>
                        <Badge variant="outline" className="text-[10px] uppercase">
                          {ver.mode === 'redirect' ? 'Link' : ver.sourceFormat}
                        </Badge>
                        {isCurrent && (
                          <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[10px]">
                            Active
                          </Badge>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground truncate mt-0.5">
                        {ver.note || 'No note'}
                      </div>
                      <div className="text-[10px] text-muted-foreground/80">
                        {new Date(ver.createdAt).toLocaleString()} · {ver.createdBy}
                      </div>
                    </div>
                    {!isCurrent && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleRollback(historyModal.site.slug, ver.version)}
                      >
                        <RotateCcw className="h-3.5 w-3.5 mr-1" />
                        Restore
                      </Button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

import React, { useMemo, useState } from 'react';
import {
  Copy,
  Mail,
  MessageCircle,
  Play,
  Plus,
  Shuffle,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Client, User } from '../../types';
import { isAssignableSalesUser } from '../../constants';
import {
  buildTemplateVariablesFromLead,
  matchesAssignmentRule,
  pickNextAssignedRep,
  renderSalesTemplate,
  TEMPLATE_MERGE_VARIABLES,
  type AssignmentRuleStrategy,
  type SalesAssignmentRule,
  type SalesMessageChannel,
  type SalesMessageTemplate,
  type SalesTemplateCategory,
} from '../../utils/frappeSalesSuite';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export interface SalesTemplatesAndRulesPanelProps {
  templates: SalesMessageTemplate[];
  rules: SalesAssignmentRule[];
  clients: Client[];
  users: User[];
  currentUser: User | null;
  canManageRules: boolean;
  onSaveTemplate: (tpl: SalesMessageTemplate) => Promise<void>;
  onDeleteTemplate: (id: string) => Promise<void>;
  onSaveRule: (rule: SalesAssignmentRule) => Promise<void>;
  onDeleteRule: (id: string) => Promise<void>;
  onUpdateClient: (id: string, data: Partial<Client>) => Promise<void>;
}

/**
 * Frappe CRM-inspired Message Templates (WhatsApp/Email + {{variables}})
 * and Automated Round-Robin / Least-Loaded Lead Assignment Rules manager.
 */
export const SalesTemplatesAndRulesPanel: React.FC<SalesTemplatesAndRulesPanelProps> = ({
  templates,
  rules,
  clients,
  users,
  currentUser,
  canManageRules,
  onSaveTemplate,
  onDeleteTemplate,
  onSaveRule,
  onDeleteRule,
  onUpdateClient,
}) => {
  const [subTab, setSubTab] = useState<'templates' | 'rules'>('templates');

  // New/Edit Template state
  const [tplName, setTplName] = useState('');
  const [tplChannel, setTplChannel] = useState<SalesMessageChannel>('whatsapp');
  const [tplCategory, setTplCategory] = useState<SalesTemplateCategory>('cadence');
  const [tplLang, setTplLang] = useState<'ar' | 'en'>('ar');
  const [tplSubject, setTplSubject] = useState('');
  const [tplBody, setTplBody] = useState('');
  const [savingTpl, setSavingTpl] = useState(false);

  // New Rule state
  const [ruleName, setRuleName] = useState('');
  const [ruleStrategy, setRuleStrategy] = useState<AssignmentRuleStrategy>('round_robin');
  const [ruleSources, setRuleSources] = useState('Instagram, Facebook, Website, WhatsApp');
  const [ruleCorporate, setRuleCorporate] = useState(false);
  const [ruleFixedRepId, setRuleFixedRepId] = useState('');
  const [runningRules, setRunningRules] = useState(false);

  const assignableReps = useMemo(
    () => users.filter((u) => isAssignableSalesUser(u)),
    [users]
  );

  const unassignedFreshLeads = useMemo(
    () =>
      clients.filter(
        (c) =>
          c.status === 'Lead' &&
          !c.assignedTo &&
          !(c as Client & { isDeleted?: boolean }).isDeleted
      ),
    [clients]
  );

  const sampleVars = useMemo(
    () =>
      buildTemplateVariablesFromLead(
        clients.find((c) => c.status === 'Lead') || clients[0],
        currentUser?.name || 'INZAN Consultant'
      ),
    [clients, currentUser?.name]
  );

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplName.trim() || !tplBody.trim()) {
      toast.error('Template name and body are required');
      return;
    }
    setSavingTpl(true);
    try {
      await onSaveTemplate({
        id: `tpl-${Date.now()}`,
        name: tplName.trim(),
        channel: tplChannel,
        category: tplCategory,
        lang: tplLang,
        ...(tplChannel === 'email' && tplSubject.trim() ? { subject: tplSubject.trim() } : {}),
        body: tplBody.trim(),
        updatedAt: new Date().toISOString(),
      });
      setTplName('');
      setTplSubject('');
      setTplBody('');
      toast.success('Message template saved');
    } catch {
      toast.error('Could not save template');
    } finally {
      setSavingTpl(false);
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleName.trim()) {
      toast.error('Rule name is required');
      return;
    }
    await onSaveRule({
      id: `rule-${Date.now()}`,
      name: ruleName.trim(),
      enabled: true,
      strategy: ruleStrategy,
      matchSources: ruleSources
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      matchCorporate: ruleCorporate,
      eligibleRepIds: [],
      ...(ruleStrategy === 'fixed_rep' && ruleFixedRepId ? { fixedRepId: ruleFixedRepId } : {}),
      lastAssignedIndex: -1,
      updatedAt: new Date().toISOString(),
    });
    setRuleName('');
    toast.success('Assignment rule created');
  };

  const handleRunAutoAssignNow = async () => {
    if (!canManageRules) return;
    if (assignableReps.length === 0) {
      toast.error('No eligible sales reps available');
      return;
    }
    const enabledRules = rules.filter((r) => r.enabled);
    if (enabledRules.length === 0) {
      toast.error('Enable at least one assignment rule first');
      return;
    }
    if (unassignedFreshLeads.length === 0) {
      toast.info('No unassigned leads waiting in the pool');
      return;
    }

    setRunningRules(true);
    try {
      const countsByRep: Record<string, number> = {};
      for (const c of clients) {
        if (c.status === 'Lead' && c.assignedTo) {
          countsByRep[c.assignedTo] = (countsByRep[c.assignedTo] ?? 0) + 1;
        }
      }

      const workingRules = enabledRules.map((r) => ({ ...r }));
      let assignedCount = 0;

      for (const lead of unassignedFreshLeads.slice(0, 100)) {
        const matchedRule = workingRules.find((r) => matchesAssignmentRule(r, lead));
        if (!matchedRule) continue;

        const { rep, nextIndex } = pickNextAssignedRep(matchedRule, assignableReps, countsByRep);
        if (!rep) continue;

        matchedRule.lastAssignedIndex = nextIndex;
        countsByRep[rep.id] = (countsByRep[rep.id] ?? 0) + 1;

        await onUpdateClient(lead.id, {
          assignedTo: rep.id,
          salesName: rep.name,
          assignedAt: new Date().toISOString(),
          assignedBy: currentUser?.name || 'Auto-Assignment Rule',
        });
        assignedCount += 1;
      }

      for (const wr of workingRules) {
        await onSaveRule({ ...wr, updatedAt: new Date().toISOString() });
      }

      toast.success(`Auto-assigned ${assignedCount} unassigned lead(s)`);
    } catch {
      toast.error('Auto-assignment encountered an error');
    } finally {
      setRunningRules(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={subTab === 'templates' ? 'default' : 'outline'}
            className="h-8 text-xs gap-1.5"
            onClick={() => setSubTab('templates')}
          >
            <MessageCircle className="h-3.5 w-3.5" />
            WhatsApp & Email Templates ({templates.length})
          </Button>
          <Button
            size="sm"
            variant={subTab === 'rules' ? 'default' : 'outline'}
            className="h-8 text-xs gap-1.5"
            onClick={() => setSubTab('rules')}
          >
            <Shuffle className="h-3.5 w-3.5" />
            Auto-Assignment Rules ({rules.filter((r) => r.enabled).length} Active)
          </Button>
        </div>

        {subTab === 'rules' && canManageRules && (
          <Button
            size="sm"
            className="h-8 text-xs gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white"
            onClick={handleRunAutoAssignNow}
            disabled={runningRules}
          >
            <Play className="h-3.5 w-3.5" />
            Run Auto-Assign ({unassignedFreshLeads.length} Unassigned)
          </Button>
        )}
      </div>

      {subTab === 'templates' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-5">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <Plus className="h-4 w-4 text-primary" />
                Create Reusable Template
              </CardTitle>
              <CardDescription className="text-xs">
                Tap any variable chip below to insert dynamic lead fields into WhatsApp or Email templates.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreateTemplate} className="space-y-3">
                <Input
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder="Template name (e.g., Day 5 Recovery Value)"
                  className="h-8 text-xs"
                />
                <div className="grid grid-cols-3 gap-2">
                  <Select
                    value={tplChannel}
                    onValueChange={(v) => setTplChannel(v as SalesMessageChannel)}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="whatsapp">WhatsApp</SelectItem>
                      <SelectItem value="email">Email</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select
                    value={tplCategory}
                    onValueChange={(v) => setTplCategory(v as SalesTemplateCategory)}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="cadence">Cadence</SelectItem>
                      <SelectItem value="objection">Objection</SelectItem>
                      <SelectItem value="renewal">Renewal</SelectItem>
                      <SelectItem value="tour">Tour</SelectItem>
                      <SelectItem value="corporate">Corporate</SelectItem>
                      <SelectItem value="general">General</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={tplLang} onValueChange={(v) => setTplLang(v as 'ar' | 'en')}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ar">العربية</SelectItem>
                      <SelectItem value="en">English</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {tplChannel === 'email' && (
                  <Input
                    value={tplSubject}
                    onChange={(e) => setTplSubject(e.target.value)}
                    placeholder="Email subject line..."
                    className="h-8 text-xs"
                  />
                )}

                <div className="flex flex-wrap gap-1">
                  {TEMPLATE_MERGE_VARIABLES.map((v) => (
                    <button
                      key={v.token}
                      type="button"
                      onClick={() => setTplBody((prev) => `${prev}${prev ? ' ' : ''}${v.token}`)}
                      className="px-2 py-0.5 rounded border border-border bg-muted/50 hover:bg-muted text-[10px] font-mono"
                    >
                      {v.token}
                    </button>
                  ))}
                </div>

                <textarea
                  rows={4}
                  value={tplBody}
                  onChange={(e) => setTplBody(e.target.value)}
                  placeholder="Write message text..."
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                />

                {tplBody && (
                  <div className="rounded bg-muted/40 border border-border p-2.5 text-xs space-y-1">
                    <div className="text-[10px] font-semibold uppercase text-muted-foreground flex items-center gap-1">
                      <Sparkles className="h-3 w-3 text-amber-400" /> Live Preview
                    </div>
                    <p className="text-muted-foreground whitespace-pre-wrap">
                      {renderSalesTemplate(tplBody, sampleVars)}
                    </p>
                  </div>
                )}

                <Button type="submit" size="sm" className="w-full h-8 text-xs" disabled={savingTpl}>
                  Save Template
                </Button>
              </form>
            </CardContent>
          </Card>

          <div className="lg:col-span-7 space-y-2.5">
            {templates.map((tpl) => {
              const preview = renderSalesTemplate(tpl.body, sampleVars);
              return (
                <Card key={tpl.id}>
                  <CardContent className="p-3.5 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-semibold text-sm">
                        {tpl.channel === 'whatsapp' ? (
                          <MessageCircle className="h-4 w-4 text-emerald-400" />
                        ) : (
                          <Mail className="h-4 w-4 text-sky-400" />
                        )}
                        <span>{tpl.name}</span>
                        <Badge variant="outline" className="text-[10px] uppercase">
                          {tpl.category}
                        </Badge>
                        <Badge variant="secondary" className="text-[10px] uppercase">
                          {tpl.lang}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs gap-1"
                          onClick={() => {
                            void navigator.clipboard.writeText(preview);
                            toast.success('Rendered message copied');
                          }}
                        >
                          <Copy className="h-3 w-3" />
                          Copy
                        </Button>
                        {!tpl.id.startsWith('tpl-cadence-') && !tpl.id.startsWith('tpl-objection-') && !tpl.id.startsWith('tpl-renewal-') && !tpl.id.startsWith('tpl-corporate-') && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-muted-foreground hover:text-destructive"
                            onClick={() => void onDeleteTemplate(tpl.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                    {tpl.subject && (
                      <div className="font-medium text-foreground">
                        Subject: {renderSalesTemplate(tpl.subject, sampleVars)}
                      </div>
                    )}
                    <p className="text-muted-foreground whitespace-pre-wrap leading-relaxed">
                      {preview}
                    </p>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {canManageRules && (
            <Card className="lg:col-span-5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">New Assignment Rule</CardTitle>
                <CardDescription className="text-xs">
                  Route digital, walk-in, or corporate B2B inquiries automatically without bottlenecks.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleCreateRule} className="space-y-3">
                  <Input
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                    placeholder="Rule name (e.g., Instagram Evening Round-Robin)"
                    className="h-8 text-xs"
                  />
                  <Select
                    value={ruleStrategy}
                    onValueChange={(v) => setRuleStrategy(v as AssignmentRuleStrategy)}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="round_robin">Round-Robin Rotation</SelectItem>
                      <SelectItem value="least_loaded">Least-Loaded Rep</SelectItem>
                      <SelectItem value="fixed_rep">Fixed Assignee (e.g., Corporate Lead)</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    value={ruleSources}
                    onChange={(e) => setRuleSources(e.target.value)}
                    placeholder="Comma-separated sources: Instagram, Facebook, Walk-in..."
                    className="h-8 text-xs"
                  />
                  {ruleStrategy === 'fixed_rep' && (
                    <Select value={ruleFixedRepId} onValueChange={setRuleFixedRepId}>
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue placeholder="Choose fixed rep/manager" />
                      </SelectTrigger>
                      <SelectContent>
                        {users.map((u) => (
                          <SelectItem key={u.id} value={u.id}>
                            {u.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ruleCorporate}
                      onChange={(e) => setRuleCorporate(e.target.checked)}
                    />
                    Match Corporate / B2B inquiries
                  </label>
                  <Button type="submit" size="sm" className="w-full h-8 text-xs">
                    Save Assignment Rule
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}

          <div className={canManageRules ? 'lg:col-span-7 space-y-2.5' : 'lg:col-span-12 space-y-2.5'}>
            {rules.map((rule) => (
              <Card key={rule.id}>
                <CardContent className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 font-semibold text-sm">
                      <span>{rule.name}</span>
                      <Badge variant={rule.enabled ? 'default' : 'outline'} className="text-[10px]">
                        {rule.enabled ? 'Active' : 'Paused'}
                      </Badge>
                      <Badge variant="secondary" className="text-[10px]">
                        {rule.strategy.replace('_', ' ')}
                      </Badge>
                    </div>
                    <div className="text-muted-foreground">
                      Sources: {rule.matchSources.length > 0 ? rule.matchSources.join(', ') : 'Any'}
                      {rule.matchCorporate ? ' · Includes Corporate B2B' : ''}
                    </div>
                  </div>

                  {canManageRules && (
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() =>
                          void onSaveRule({
                            ...rule,
                            enabled: !rule.enabled,
                            updatedAt: new Date().toISOString(),
                          })
                        }
                      >
                        {rule.enabled ? 'Pause' : 'Enable'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-muted-foreground hover:text-destructive"
                        onClick={() => void onDeleteRule(rule.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

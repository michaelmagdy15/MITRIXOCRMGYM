import React, { useEffect, useMemo, useState } from 'react';
import { Clock, CheckCircle2, PauseCircle, Moon, UserCheck } from 'lucide-react';
import { collection, onSnapshot } from 'firebase/firestore';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { db, getTenantId } from '../firebase';
import type { Coach, User } from '../types';
import { buildUnifiedCoachRoster } from '../utils/coachDirectory';

interface CoachesFreeNowCardProps {
  coaches: Coach[];
  users?: User[];
}

function getCairoNowInfo() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    weekday: 'long',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  const hh = Number(get('hour')) % 24;
  const mm = Number(get('minute'));
  return {
    ymd: `${get('year')}-${get('month')}-${get('day')}`,
    weekday: get('weekday').toLowerCase(),
    minutes: hh * 60 + mm,
    label: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
  };
}

function toMin(hm?: string): number | null {
  if (!hm) return null;
  const m = String(hm).trim().match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export const CoachesFreeNowCard: React.FC<CoachesFreeNowCardProps> = ({ coaches, users = [] }) => {
  const [schedules, setSchedules] = useState<Record<string, any>>({});
  const [tick, setTick] = useState(0);
  const isInzan = (getTenantId() || '').toLowerCase() === 'inzanathletics';

  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'coachSchedules'),
      (snap) => {
        const map: Record<string, any> = {};
        snap.docs.forEach((d) => {
          map[d.id] = d.data();
        });
        setSchedules(map);
      },
      () => {}
    );
    const id = window.setInterval(() => setTick((x) => x + 1), 60_000);
    return () => {
      unsub();
      window.clearInterval(id);
    };
  }, []);

  const unifiedCoaches = useMemo(
    () => buildUnifiedCoachRoster(coaches, users, isInzan),
    [coaches, users, isInzan]
  );

  const rows = useMemo(() => {
    const nowInfo = getCairoNowInfo();
    return unifiedCoaches
      .filter((c) => c.active !== false && String(c.status || '').toLowerCase() !== 'inactive')
      .map((c) => {
        const sched = schedules[c.userId || ''] || schedules[c.id] || null;
        const live = String(sched?.liveStatus || '').toLowerCase();
        const dayCfg = sched?.days?.[nowInfo.weekday];
        const oneOffs: any[] = Array.isArray(sched?.oneOffBlocks) ? sched.oneOffBlocks : [];
        const onOneOff = oneOffs.find(
          (b) =>
            String(b?.date || '').slice(0, 10) === nowInfo.ymd &&
            (() => {
              const s = toMin(b?.startTime);
              const e = toMin(b?.endTime) ?? (s !== null ? s + 60 : null);
              return s !== null && e !== null && nowInfo.minutes >= s && nowInfo.minutes < e;
            })()
        );
        const rules: any[] = [
          ...(Array.isArray(dayCfg?.breakBlocks) ? dayCfg.breakBlocks : []),
          ...(Array.isArray(dayCfg?.prayerBlocks) ? dayCfg.prayerBlocks : []),
          ...(Array.isArray(sched?.prayerBlocks) ? sched.prayerBlocks : []),
        ];
        const onRuleBlock = rules.find(
          (b) =>
            b?.enabled !== false &&
            (() => {
              const s = toMin(b?.startTime);
              const e = toMin(b?.endTime) ?? (s !== null ? s + 30 : null);
              return s !== null && e !== null && nowInfo.minutes >= s && nowInfo.minutes < e;
            })()
        );

        let state: 'free' | 'in_session' | 'on_break' | 'off_shift' = 'off_shift';
        let detail = 'No shift configured';
        if (live === 'in_session') {
          state = 'in_session';
          detail = 'In session';
        } else if (live === 'on_break') {
          state = 'on_break';
          detail = 'On break';
        } else if (onOneOff) {
          state = 'on_break';
          detail = onOneOff.label || 'Blocked';
        } else if (onRuleBlock) {
          state = 'on_break';
          detail = onRuleBlock.label || 'Break / Prayer';
        } else if (dayCfg && dayCfg.enabled !== false) {
          const ss = toMin(dayCfg.startTime);
          const se = toMin(dayCfg.endTime);
          if (ss !== null && se !== null && nowInfo.minutes >= ss && nowInfo.minutes < se) {
            state = 'free';
            detail = `On shift (${dayCfg.startTime}–${dayCfg.endTime})`;
          } else {
            state = 'off_shift';
            detail = `Shift ${dayCfg.startTime || ''}–${dayCfg.endTime || ''}`;
          }
        } else if (live === 'available') {
          state = 'free';
          detail = 'Marked available';
        }
        return { coach: c, state, detail };
      });
  }, [unifiedCoaches, schedules, tick]);

  const freeCount = rows.filter((r) => r.state === 'free').length;
  const nowLabel = getCairoNowInfo().label;

  return (
    <Card className="border-border bg-card">
      <CardHeader className="p-4 pb-2 flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-sm font-bold flex items-center gap-2">
          <UserCheck className="h-4 w-4 text-emerald-500" />
          Free Now — Live Coach Floor Status
        </CardTitle>
        <div className="flex items-center gap-2">
          <Badge className="bg-emerald-600 text-white text-[10px]">{freeCount} Free Now</Badge>
          <span className="text-[11px] text-muted-foreground flex items-center gap-1 font-mono">
            <Clock className="h-3 w-3" /> {nowLabel} Cairo
          </span>
        </div>
      </CardHeader>
      <CardContent className="p-4 pt-2">
        {rows.length === 0 ? (
          <p className="text-xs text-muted-foreground">No active coaches found.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {rows.map(({ coach, state, detail }) => {
              const validCoachBadge =
                coach.coachId && /^COACH-\d+$/i.test(coach.coachId)
                  ? coach.coachId.toUpperCase()
                  : undefined;
              return (
                <div
                  key={coach.id}
                  className={`rounded-lg border p-2.5 text-xs flex items-center justify-between gap-2 ${
                    state === 'free'
                      ? 'border-emerald-500/40 bg-emerald-500/5'
                      : state === 'in_session'
                        ? 'border-rose-500/30 bg-rose-500/5'
                        : state === 'on_break'
                          ? 'border-amber-500/30 bg-amber-500/5'
                          : 'border-border bg-muted/20'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-bold truncate">{coach.name}</span>
                      {validCoachBadge && (
                        <span className="font-mono text-[9px] font-bold px-1.5 py-0.2 rounded bg-primary/10 text-primary shrink-0">
                          {validCoachBadge}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-muted-foreground truncate">{detail}</div>
                  </div>
                  {state === 'free' ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                  ) : state === 'on_break' ? (
                    <PauseCircle className="h-4 w-4 text-amber-500 shrink-0" />
                  ) : state === 'in_session' ? (
                    <Badge variant="destructive" className="text-[9px] shrink-0">
                      Busy
                    </Badge>
                  ) : (
                    <Moon className="h-4 w-4 text-muted-foreground shrink-0" />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
};

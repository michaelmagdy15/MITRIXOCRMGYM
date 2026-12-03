import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { BellRing, CalendarClock, ChevronRight, X } from 'lucide-react';
import { doc, getDoc, getDocs, collection } from 'firebase/firestore';
import { db } from '../firebase';
import { useAppContext } from '../context';
import { isGeneralManagerOrCEO } from '../utils/permissions';
import {
  InzanMonthlyPlanDoc,
  MONTHLY_PLAN_DEPARTMENTS,
  MonthlyReminderEvalResult,
  resolveUserMonthlyDepartment,
  shouldPromptMonthlyPlanReminder,
} from '../utils/inzanMonthlyPlanSchema';

interface InzanMonthlyPlanReminderModalProps {
  onOpenMonthlyWizard: () => void;
}

export default function InzanMonthlyPlanReminderModal({
  onOpenMonthlyWizard,
}: InzanMonthlyPlanReminderModalProps) {
  const { currentUser } = useAppContext();
  const [open, setOpen] = useState(false);
  const [reminder, setReminder] = useState<MonthlyReminderEvalResult | null>(null);
  const [pendingDeptCount, setPendingDeptCount] = useState<number>(0);

  const cycleMonth = new Date().toISOString().slice(0, 7);
  const userDept = resolveUserMonthlyDepartment(currentUser);
  const isManagerOrExec = Boolean(
    currentUser &&
      (['manager', 'admin', 'super_admin', 'crm_admin', 'fitness_manager'].includes(
        String(currentUser.role || '').toLowerCase()
      ) ||
        isGeneralManagerOrCEO(currentUser))
  );

  useEffect(() => {
    if (!currentUser?.id || !isManagerOrExec) return;
    const snoozeKey = `inzan_monthly_plan_snooze_${currentUser.id}_${cycleMonth}`;
    try {
      if (sessionStorage.getItem(snoozeKey) === '1') return;
    } catch {}

    let cancelled = false;
    (async () => {
      try {
        const docSnap = await getDoc(doc(db, 'inzanMonthlyPlans', `${cycleMonth}_${userDept}`));
        const existingPlan = docSnap.exists() ? (docSnap.data() as InzanMonthlyPlanDoc) : null;
        const evalRes = shouldPromptMonthlyPlanReminder({
          today: new Date(),
          userDepartment: userDept,
          existingPlan,
          isManagerOrExec,
        });

        let pendingCount = 0;
        if (isGeneralManagerOrCEO(currentUser) || ['super_admin', 'admin', 'crm_admin'].includes(String(currentUser.role || '').toLowerCase())) {
          const allSnap = await getDocs(collection(db, 'inzanMonthlyPlans'));
          const doneSet = new Set<string>();
          for (const d of allSnap.docs) {
            const p = d.data() as InzanMonthlyPlanDoc;
            if (p.cycleMonth === cycleMonth && p.status !== 'draft') {
              doneSet.add(p.department);
            }
          }
          pendingCount = MONTHLY_PLAN_DEPARTMENTS.length - doneSet.size;
        }

        if (!cancelled && (evalRes.shouldPrompt || pendingCount > 0)) {
          setPendingDeptCount(pendingCount);
          setReminder(
            evalRes.shouldPrompt
              ? evalRes
              : {
                  shouldPrompt: true,
                  urgency: new Date().getDate() >= 4 ? 'overdue' : 'due',
                  daysIntoMonth: new Date().getDate(),
                  message: `${pendingCount} of ${MONTHLY_PLAN_DEPARTMENTS.length} departments have not yet submitted their ${cycleMonth} Monthly Plan.`,
                }
          );
          setOpen(true);
        }
      } catch {
        // Non-blocking reminder check
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentUser?.id, cycleMonth, userDept, isManagerOrExec]);

  if (!open || !reminder) return null;

  const snoozeForSession = () => {
    try {
      sessionStorage.setItem(`inzan_monthly_plan_snooze_${currentUser?.id}_${cycleMonth}`, '1');
    } catch {}
    setOpen(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 animate-in fade-in">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 text-zinc-100 shadow-2xl overflow-hidden">
        <div
          className={`h-1.5 w-full ${
            reminder.urgency === 'overdue'
              ? 'bg-rose-500'
              : reminder.urgency === 'mid_month'
              ? 'bg-blue-500'
              : 'bg-emerald-500'
          }`}
        />
        <div className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                <BellRing className="h-4 w-4" />
              </div>
              <div>
                <Badge
                  className={
                    reminder.urgency === 'overdue'
                      ? 'bg-rose-500/20 text-rose-300 border-rose-500/40 text-[10px]'
                      : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[10px]'
                  }
                >
                  {reminder.urgency === 'overdue'
                    ? `Overdue · Day ${reminder.daysIntoMonth}`
                    : reminder.urgency === 'mid_month'
                    ? 'Mid-Month KPI Check'
                    : `1st-of-Month Cycle · ${cycleMonth}`}
                </Badge>
                <h3 className="text-base font-extrabold tracking-tight text-white mt-1">
                  Monthly Plan Action Required
                </h3>
              </div>
            </div>
            <button
              type="button"
              onClick={snoozeForSession}
              className="text-zinc-400 hover:text-white p-1"
              aria-label="Close reminder"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <p className="text-xs text-zinc-300 leading-relaxed">{reminder.message}</p>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 text-xs space-y-1">
            <div className="flex items-center justify-between text-zinc-400">
              <span>Assigned Department:</span>
              <span className="font-bold text-white">{userDept}</span>
            </div>
            {pendingDeptCount > 0 && (
              <div className="flex items-center justify-between text-zinc-400">
                <span>Club Submission Status:</span>
                <span className="font-bold text-amber-400">{pendingDeptCount} / 7 Depts Pending</span>
              </div>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <Button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenMonthlyWizard();
              }}
              className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl"
            >
              <span>Open Monthly Plan Wizard</span>
              <ChevronRight className="h-4 w-4 ml-1" />
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={snoozeForSession}
              className="border-zinc-700 text-zinc-300 hover:bg-zinc-900 text-xs rounded-xl"
            >
              <CalendarClock className="h-3.5 w-3.5 mr-1.5" />
              Remind Next Login
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

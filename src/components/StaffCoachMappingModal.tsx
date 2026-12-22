import React, { useMemo, useState } from 'react';
import { Users, Search, Loader2, CheckCircle2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import type { User } from '../types';
import { isArchivedStaff } from '../utils/staffLifecycle';

interface StaffCoachMappingModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  users: User[];
  updateUser: (id: string, updates: Partial<User>) => Promise<void>;
}

export const StaffCoachMappingModal: React.FC<StaffCoachMappingModalProps> = ({
  open,
  onOpenChange,
  users,
  updateUser,
}) => {
  const [search, setSearch] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const activeUsers = useMemo(() => users.filter((u) => !isArchivedStaff(u)), [users]);
  const coaches = useMemo(
    () => activeUsers.filter((u) => ['coach', 'instructor', 'fitness_manager'].includes(String(u.role || '').toLowerCase())),
    [activeUsers]
  );

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeUsers.filter((u) => {
      if (!q) return true;
      return `${u.name || ''} ${u.email || ''} ${u.role || ''} ${u.department || ''}`.toLowerCase().includes(q);
    });
  }, [activeUsers, search]);

  const handleAssign = async (staff: User, coachUserId: string) => {
    const coach = coaches.find((c) => c.id === coachUserId);
    setSavingId(staff.id);
    try {
      await updateUser(staff.id, {
        managedBy: coach ? coach.id : '',
        ...(coach ? { assignedCoachId: (coach as any).coachId || coach.id, assignedCoachName: coach.name } : { assignedCoachId: '', assignedCoachName: '' }),
      } as Partial<User>);
      toast.success(
        coach ? `Mapped ${staff.name} → ${coach.name}` : `Cleared coach mapping for ${staff.name}`
      );
    } catch (err: any) {
      toast.error('Failed to update mapping: ' + (err?.message || String(err)));
    } finally {
      setSavingId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-primary" />
            Map Staff to Coach / Head Coach
          </DialogTitle>
          <DialogDescription>
            Assign any active staff member to a supervising coach or fitness manager. Changes save immediately.
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search staff by name, role, or department..."
            className="pl-9"
          />
        </div>

        <div className="flex-1 overflow-y-auto border rounded-lg divide-y">
          {filteredStaff.map((staff) => {
            const currentCoachId = String((staff as any).managedBy || (staff as any).assignedCoachId || '');
            return (
              <div key={staff.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm truncate">{staff.name || staff.email}</span>
                    <Badge variant="outline" className="text-[10px] uppercase">{staff.role}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground truncate">
                    {staff.email || 'No email'}{staff.department ? ` · ${staff.department}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <select
                    value={currentCoachId}
                    disabled={savingId === staff.id}
                    onChange={(e) => handleAssign(staff, e.target.value)}
                    className="h-9 rounded-md border bg-background px-2.5 text-xs min-w-[200px]"
                    aria-label={`Assign coach for ${staff.name}`}
                  >
                    <option value="">— Unassigned —</option>
                    {coaches.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.role})
                      </option>
                    ))}
                  </select>
                  {savingId === staff.id ? (
                    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                  ) : currentCoachId ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  ) : null}
                </div>
              </div>
            );
          })}
          {filteredStaff.length === 0 && (
            <div className="p-8 text-center text-xs text-muted-foreground">No staff members match "{search}".</div>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

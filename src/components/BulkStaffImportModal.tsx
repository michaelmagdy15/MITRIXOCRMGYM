import React, { useMemo, useState } from 'react';
import { Upload, Download, AlertCircle, CheckCircle2, Loader2, FileSpreadsheet, Copy } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { toast } from 'sonner';
import type { UserRole } from '../types';
import { downloadFile } from '../utils/download';

export interface StaffImportRow {
  rowNum: number;
  name: string;
  email: string;
  phone: string;
  role: string;
  branch: string;
  department: string;
  jobTitle: string;
  errors: string[];
}

export interface StaffImportResult {
  name: string;
  email: string;
  role: string;
  branch: string;
  tempPassword: string;
  status: 'created' | 'failed';
  error?: string;
}

const VALID_ROLES = new Set<string>([
  'rep',
  'coach',
  'instructor',
  'fitness_manager',
  'studio_manager',
  'sgf_owner',
  'manager',
  'admin',
  'crm_admin',
  'super_admin',
  'kitchen',
  'front_desk',
  'reception',
  'nutritionist',
  'staff',
]);

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

interface BulkStaffImportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existingEmails: Set<string>;
  defaultBranch: string;
  inviteUser: (
    email: string,
    role: UserRole,
    name: string,
    branch?: string,
    target?: number,
    options?: Record<string, unknown>
  ) => Promise<any>;
}

export const BulkStaffImportModal: React.FC<BulkStaffImportModalProps> = ({
  open,
  onOpenChange,
  existingEmails,
  defaultBranch,
  inviteUser,
}) => {
  const [rows, setRows] = useState<StaffImportRow[]>([]);
  const [importing, setImporting] = useState(false);
  const [results, setResults] = useState<StaffImportResult[] | null>(null);

  const validRows = useMemo(() => rows.filter((r) => r.errors.length === 0), [rows]);
  const errorRows = useMemo(() => rows.filter((r) => r.errors.length > 0), [rows]);

  const handleDownloadTemplate = () => {
    const csv = [
      'name,email,phone,role,branch,department,jobTitle',
      `Example Rep,example.rep@inzan.com,01001234567,rep,${defaultBranch || 'Garden 8'},Sales,Membership Advisor`,
      `Example Coach,example.coach@inzan.com,01009876543,coach,${defaultBranch || 'Garden 8'},Fitness,Coach`,
    ].join('\n');
    downloadFile(csv, 'inzan_staff_import_template.csv', 'text/csv;charset=utf-8;');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setResults(null);
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      toast.error('CSV must contain a header row and at least one staff row.');
      return;
    }
    const headers = parseCsvLine(lines[0] || '').map((h) => h.toLowerCase().replace(/\s+/g, ''));
    const idx = (keys: string[]) => headers.findIndex((h) => keys.includes(h));
    const iName = idx(['name', 'fullname', 'staffname']);
    const iEmail = idx(['email', 'workemail']);
    const iPhone = idx(['phone', 'mobile', 'phonenumber']);
    const iRole = idx(['role', 'userrole']);
    const iBranch = idx(['branch', 'location']);
    const iDept = idx(['department', 'dept']);
    const iTitle = idx(['jobtitle', 'title', 'position']);

    if (iName === -1 || iEmail === -1 || iRole === -1 || iBranch === -1) {
      toast.error('Missing required CSV columns: name, email, role, branch.');
      return;
    }

    const seenInFile = new Set<string>();
    const parsed: StaffImportRow[] = [];
    for (let li = 1; li < lines.length; li++) {
      const cols = parseCsvLine(lines[li] || '');
      const name = String(cols[iName] || '').trim();
      const email = String(cols[iEmail] || '').trim().toLowerCase();
      const phone = iPhone >= 0 ? String(cols[iPhone] || '').trim() : '';
      const role = String(cols[iRole] || '').trim().toLowerCase();
      const branch = String(cols[iBranch] || '').trim();
      const department = iDept >= 0 ? String(cols[iDept] || '').trim() : '';
      const jobTitle = iTitle >= 0 ? String(cols[iTitle] || '').trim() : '';
      const errors: string[] = [];

      if (!name) errors.push('Name is required');
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Valid email is required');
      else if (existingEmails.has(email)) errors.push('Email already exists');
      else if (seenInFile.has(email)) errors.push('Duplicate email in CSV');
      if (!role) errors.push('Role is required');
      else if (!VALID_ROLES.has(role)) errors.push(`Unknown role "${role}"`);
      if (!branch) errors.push('Branch is required');

      if (email) seenInFile.add(email);
      parsed.push({ rowNum: li + 1, name, email, phone, role, branch, department, jobTitle, errors });
    }
    setRows(parsed);
  };

  const handleRunImport = async () => {
    if (validRows.length === 0) {
      toast.error('No valid rows to import.');
      return;
    }
    setImporting(true);
    const out: StaffImportResult[] = [];
    for (const row of validRows) {
      const tempPassword = `${Math.random().toString(36).slice(2, 6).toUpperCase()}${Math.floor(1000 + Math.random() * 9000)}!`;
      try {
        await inviteUser(row.email, row.role as UserRole, row.name, row.branch, undefined, {
          phone: row.phone || undefined,
          department: row.department || undefined,
          jobTitle: row.jobTitle || undefined,
          status: 'working',
          mustChangePassword: true,
          tempPassword,
        });
        out.push({ name: row.name, email: row.email, role: row.role, branch: row.branch, tempPassword, status: 'created' });
      } catch (err: any) {
        out.push({
          name: row.name,
          email: row.email,
          role: row.role,
          branch: row.branch,
          tempPassword: '',
          status: 'failed',
          error: err?.message || String(err),
        });
      }
    }
    setResults(out);
    setImporting(false);
    const ok = out.filter((r) => r.status === 'created').length;
    toast.success(`Bulk import finished: ${ok} created, ${out.length - ok} failed.`);
  };

  const handleExportReport = () => {
    if (!results) return;
    const csv = [
      'name,email,role,branch,status,tempPassword,error',
      ...results.map((r) =>
        [r.name, r.email, r.role, r.branch, r.status, r.tempPassword, (r.error || '').replace(/,/g, ';')]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(',')
      ),
    ].join('\n');
    downloadFile(csv, 'inzan_staff_import_report.csv', 'text/csv;charset=utf-8;');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-primary" />
            Bulk Import Staff Accounts (CSV)
          </DialogTitle>
          <DialogDescription>
            Upload a CSV with required columns: <strong>name, email, role, branch</strong> (optional: phone, department, jobTitle). Preview errors per row before creating accounts.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2 py-2 border-y">
          <div className="flex items-center gap-2">
            <label className="cursor-pointer inline-flex items-center gap-2 px-3 py-2 rounded-lg border bg-background hover:bg-muted text-xs font-semibold">
              <Upload className="h-4 w-4" /> Choose CSV File
              <input type="file" accept=".csv,text/csv" className="hidden" onChange={handleFileChange} />
            </label>
            <Button type="button" variant="outline" size="sm" onClick={handleDownloadTemplate} className="gap-1.5 text-xs">
              <Download className="h-3.5 w-3.5" /> Download Template
            </Button>
          </div>
          {rows.length > 0 && !results && (
            <div className="flex items-center gap-2 text-xs">
              <Badge variant="secondary">{rows.length} rows</Badge>
              <Badge className="bg-emerald-600 text-white">{validRows.length} valid</Badge>
              {errorRows.length > 0 && <Badge variant="destructive">{errorRows.length} with errors</Badge>}
            </div>
          )}
        </div>

        {results ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold">
                Import Report: {results.filter((r) => r.status === 'created').length} created, {results.filter((r) => r.status === 'failed').length} failed
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="text-xs gap-1"
                  onClick={async () => {
                    const txt = results
                      .filter((r) => r.status === 'created')
                      .map((r) => `${r.name} | ${r.email} | ${r.role} | ${r.tempPassword}`)
                      .join('\n');
                    await navigator.clipboard.writeText(txt).catch(() => {});
                    toast.success('Copied created account credentials.');
                  }}
                >
                  <Copy className="h-3.5 w-3.5" /> Copy Credentials
                </Button>
                <Button type="button" size="sm" onClick={handleExportReport} className="text-xs gap-1">
                  <Download className="h-3.5 w-3.5" /> Download Report CSV
                </Button>
              </div>
            </div>
            <div className="border rounded-lg overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Branch</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Temp Password / Error</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {results.map((r, i) => (
                    <TableRow key={i}>
                      <TableCell className="font-medium text-xs">{r.name}</TableCell>
                      <TableCell className="text-xs">{r.email}</TableCell>
                      <TableCell className="text-xs">{r.role}</TableCell>
                      <TableCell className="text-xs">{r.branch}</TableCell>
                      <TableCell>
                        {r.status === 'created' ? (
                          <Badge className="bg-emerald-600 text-white text-[10px]">Created</Badge>
                        ) : (
                          <Badge variant="destructive" className="text-[10px]">Failed</Badge>
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{r.status === 'created' ? r.tempPassword : r.error}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        ) : rows.length > 0 ? (
          <div className="border rounded-lg overflow-hidden max-h-[50vh] overflow-y-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Branch</TableHead>
                  <TableHead>Validation</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.rowNum} className={r.errors.length > 0 ? 'bg-rose-500/5' : ''}>
                    <TableCell className="text-xs text-muted-foreground">{r.rowNum}</TableCell>
                    <TableCell className="text-xs font-medium">{r.name || '—'}</TableCell>
                    <TableCell className="text-xs">{r.email || '—'}</TableCell>
                    <TableCell className="text-xs">{r.role || '—'}</TableCell>
                    <TableCell className="text-xs">{r.branch || '—'}</TableCell>
                    <TableCell className="text-xs">
                      {r.errors.length === 0 ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600 font-semibold">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Ready
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-600 font-semibold">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" /> {r.errors.join('; ')}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div className="py-10 text-center text-xs text-muted-foreground border border-dashed rounded-lg">
            Upload a CSV file or download the template to get started.
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => { setRows([]); setResults(null); onOpenChange(false); }}>
            Close
          </Button>
          {!results && (
            <Button type="button" disabled={importing || validRows.length === 0} onClick={handleRunImport}>
              {importing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              Import {validRows.length} Valid Account{validRows.length === 1 ? '' : 's'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

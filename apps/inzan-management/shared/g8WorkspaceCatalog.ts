import type { InzanDepartment } from './inzanOrg';

export type WorkspaceFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'date'
  | 'time'
  | 'select'
  | 'rating_5'
  | 'rating_10'
  | 'checkbox';

export interface WorkspaceFormField {
  key: string;
  label: string;
  type: WorkspaceFieldType;
  required?: boolean;
  placeholder?: string;
  options?: string[];
  defaultValue?: string | number | boolean;
  section?: string;
  maxPoints?: number;
}

export interface WorkspaceFormSchema {
  formKey: string;
  department: InzanDepartment;
  title: string;
  sourceFile: string;
  description: string;
  category: 'evaluation' | 'compliance' | 'finance' | 'legal' | 'operations' | 'sales' | 'marketing' | 'planning';
  printable?: boolean;
  fields: WorkspaceFormField[];
}

export const WORKSPACE_FORM_SCHEMAS: WorkspaceFormSchema[] = [
  // =========================================================================
  // 1. EXPERIENCE DEPARTMENT
  // =========================================================================
  {
    formKey: 'exp_fd_evaluation',
    department: 'Experience',
    title: 'Front Desk Team Evaluation (/100)',
    sourceFile: 'I _ A G8 Experience Documentation/Front_Desk_Team_Evaluation.docx',
    description: 'Monthly 100-point structured scorecard covering Customer Service (25), Operational Performance (25), Engagement (20), Teamwork (15), and Professionalism (15).',
    category: 'evaluation',
    printable: true,
    fields: [
      { key: 'employeeName', label: 'Employee Name', type: 'text', required: true, section: 'Staff Info' },
      { key: 'positionShift', label: 'Position & Shift', type: 'select', options: ['Morning Shift (7AM-3PM)', 'Mid Shift (12PM-8PM)', 'Night Shift (3PM-12AM)', 'Team Leader'], required: true, section: 'Staff Info' },
      { key: 'evalMonth', label: 'Evaluation Month', type: 'text', placeholder: 'e.g. 2026-12', required: true, section: 'Staff Info' },
      { key: 'cs_greet', label: '1.1 Greets members & guests within 3s (1–5)', type: 'rating_5', defaultValue: 4, maxPoints: 5, section: 'Customer Service (25 pts)' },
      { key: 'cs_calls', label: '1.2 Answers calls & WhatsApp messages promptly (1–5)', type: 'rating_5', defaultValue: 4, maxPoints: 5, section: 'Customer Service (25 pts)' },
      { key: 'cs_resolve', label: '1.3 Resolves issues politely via LAST method (1–5)', type: 'rating_5', defaultValue: 4, maxPoints: 5, section: 'Customer Service (25 pts)' },
      { key: 'cs_tone', label: '1.4 Warm hospitality & Triple-A standard (1–5)', type: 'rating_5', defaultValue: 4, maxPoints: 5, section: 'Customer Service (25 pts)' },
      { key: 'cs_followup', label: '1.5 Timely member concern follow-up (1–5)', type: 'rating_5', defaultValue: 4, maxPoints: 5, section: 'Customer Service (25 pts)' },
      { key: 'op_checkin', label: '2.1 Accurate member check-in & ID verification (1–5)', type: 'rating_5', defaultValue: 4, maxPoints: 5, section: 'Operational Performance (25 pts)' },
      { key: 'op_data', label: '2.2 Fast & clean CRM data entry (1–5)', type: 'rating_5', defaultValue: 4, maxPoints: 5, section: 'Operational Performance (25 pts)' },
      { key: 'op_desk', label: '2.3 Desk organization & locker readiness (1–5)', type: 'rating_5', defaultValue: 4, maxPoints: 5, section: 'Operational Performance (25 pts)' },
      { key: 'op_cash', label: '2.4 POS cash/card/InstaPay reconciliation discipline (1–5)', type: 'rating_5', defaultValue: 5, maxPoints: 5, section: 'Operational Performance (25 pts)' },
      { key: 'op_handover', label: '2.5 Shift handover sheet completeness (1–5)', type: 'rating_5', defaultValue: 4, maxPoints: 5, section: 'Operational Performance (25 pts)' },
      { key: 'eng_upsell', label: '3.1 Encourages classes, PT & nutrition trials (1–10)', type: 'rating_10', defaultValue: 8, maxPoints: 10, section: 'Engagement (20 pts)' },
      { key: 'eng_feedback', label: '3.2 Collects member feedback & referrals (1–10)', type: 'rating_10', defaultValue: 8, maxPoints: 10, section: 'Engagement (20 pts)' },
      { key: 'tm_teamwork', label: '4.1 Teamwork, Sales/Coach handoff & Communication (1–10)', type: 'rating_10', defaultValue: 8, maxPoints: 10, section: 'Teamwork (15 pts)' },
      { key: 'tm_punctuality', label: '4.2 Shift punctuality & reliability (1–5)', type: 'rating_5', defaultValue: 4, maxPoints: 5, section: 'Teamwork (15 pts)' },
      { key: 'pro_uniform', label: '5.1 Uniform, grooming & phone discipline (1–5)', type: 'rating_5', defaultValue: 5, maxPoints: 5, section: 'Professionalism (15 pts)' },
      { key: 'pro_initiative', label: '5.2 Proactive problem ownership (1–10)', type: 'rating_10', defaultValue: 8, maxPoints: 10, section: 'Professionalism (15 pts)' },
      { key: 'strengths', label: 'Key Strengths', type: 'textarea', section: 'Summary' },
      { key: 'improvements', label: 'Areas for Improvement', type: 'textarea', section: 'Summary' },
    ],
  },
  {
    formKey: 'exp_must_not_do',
    department: 'Experience',
    title: '"Must Not Do" Disciplinary Action Form',
    sourceFile: 'I _ A G8 Experience Documentation/Front_Desk_Must_Not_Do_Form.docx',
    description: 'Log policy violations and track disciplinary progression: Verbal Warning -> Written Warning -> Deduction / Suspension.',
    category: 'compliance',
    printable: true,
    fields: [
      { key: 'staffName', label: 'Staff Member Name', type: 'text', required: true },
      { key: 'violationType', label: 'Violation / Behavior', type: 'select', required: true, options: ['Being late or leaving desk unattended', 'Eating or drinking visible at front desk', 'Unprofessional communication / arguing with member', 'Personal phone use on shift', 'Inaccurate cash / POS handling', 'Dress code / uniform breach', 'Unauthorized guest / outsider entry'] },
      { key: 'actionLevel', label: 'Disciplinary Action Level', type: 'select', required: true, options: ['1. Verbal Warning (1st Minor Offense)', '2. Written Warning (Repeat / Medium)', '3. Deduction / Suspension (Serious)'] },
      { key: 'incidentDate', label: 'Incident Date', type: 'date', required: true },
      { key: 'description', label: 'Incident Details & Witness Notes', type: 'textarea', required: true },
      { key: 'deductionEgp', label: 'Salary Deduction (EGP, if applicable)', type: 'number', defaultValue: 0 },
      { key: 'signedByEmployee', label: 'Acknowledged / Signed by Employee', type: 'checkbox', defaultValue: false },
    ],
  },
  {
    formKey: 'exp_final_warning',
    department: 'Experience',
    title: 'Member Final Warning Notice',
    sourceFile: 'I _ A G8 Experience Documentation/final warning.docx',
    description: 'Official formal conduct warning notice issued to a member before membership termination.',
    category: 'compliance',
    printable: true,
    fields: [
      { key: 'memberName', label: 'Member Full Name', type: 'text', required: true },
      { key: 'membershipId', label: 'Membership ID', type: 'text', required: true },
      { key: 'noticeDate', label: 'Notice Date', type: 'date', required: true },
      { key: 'conductViolation', label: 'Conduct Violation Summary', type: 'textarea', required: true },
      { key: 'gmName', label: 'General Manager Approver', type: 'text', defaultValue: 'General Manager' },
      { key: 'memberNotified', label: 'Delivered & Signed Copy on File', type: 'checkbox', defaultValue: false },
    ],
  },
  {
    formKey: 'exp_lost_found',
    department: 'Experience',
    title: 'Lost & Found Request Form',
    sourceFile: 'I _ A G8 Experience Documentation/Lost request.docx',
    description: 'Native member lost-item report & reception recovery tracking.',
    category: 'operations',
    fields: [
      { key: 'clientName', label: 'Client Name', type: 'text', required: true },
      { key: 'membershipId', label: 'Membership ID', type: 'text' },
      { key: 'phone', label: 'Phone Number', type: 'text', required: true },
      { key: 'lostDateTime', label: 'Date / Time Item Was Lost', type: 'text', required: true },
      { key: 'areaLost', label: 'Zone / Area Where Lost', type: 'select', options: ['Men Lockers', 'Women Lockers', 'Main Gym Floor', 'Reception', 'Studio / Group Zone', 'SGF / MMA', 'Earth Kitchen', 'Bathrooms & Showers'], required: true },
      { key: 'itemDescription', label: 'Detailed Item Description', type: 'textarea', required: true },
      { key: 'recoveryStatus', label: 'Status', type: 'select', options: ['Searching', 'Found - Held at Desk', 'Returned to Member', 'Unclaimed'], defaultValue: 'Searching' },
    ],
  },
  {
    formKey: 'exp_client_concerns',
    department: 'Experience',
    title: 'Client Concerns & LAST Resolution Log',
    sourceFile: 'I _ A G8 Experience Documentation/client concerns.pdf',
    description: 'Structured intake for member concerns using IA Listen-Apologize-Solve-Thank protocol.',
    category: 'operations',
    fields: [
      { key: 'fullName', label: 'Member Full Name', type: 'text', required: true },
      { key: 'membershipId', label: 'Membership ID', type: 'text' },
      { key: 'phone', label: 'Phone Number', type: 'text', required: true },
      { key: 'concernDate', label: 'Date', type: 'date', required: true },
      { key: 'category', label: 'Concern Category', type: 'select', options: ['Facility / HVAC / Cleanliness', 'Smart Locker', 'Equipment', 'Coach / Class', 'Membership / Billing', 'Staff Behavior', 'Other'] },
      { key: 'details', label: 'Concern Details', type: 'textarea', required: true },
      { key: 'resolutionAction', label: 'Resolution Taken (LAST Method)', type: 'textarea' },
    ],
  },
  {
    formKey: 'exp_class_attendance',
    department: 'Experience',
    title: 'Studio Class Attendance Sheet',
    sourceFile: 'I _ A G8 Experience Documentation/class att.pdf',
    description: 'Rapid studio headcount & instructor sign-off ledger.',
    category: 'operations',
    fields: [
      { key: 'classDate', label: 'Date', type: 'date', required: true },
      { key: 'className', label: 'Class Name', type: 'text', required: true },
      { key: 'instructorName', label: 'Instructor / Coach', type: 'text', required: true },
      { key: 'totalAttendees', label: 'Total Attendees Count', type: 'number', defaultValue: 0, required: true },
      { key: 'attendeeRoster', label: 'Attendee Names / Member IDs / Notes', type: 'textarea', required: true },
    ],
  },
  {
    formKey: 'exp_rules_outsider_waiver',
    department: 'Experience',
    title: 'Membership Rules & Outsider Coach Agreement',
    sourceFile: 'I _ A G8 Experience Documentation/Membership rules agreement.pdf',
    description: 'Signed acknowledgment of IA Membership Rules (sportswear, zero outside coaching, equipment etiquette).',
    category: 'legal',
    printable: true,
    fields: [
      { key: 'agreementType', label: 'Agreement Type', type: 'select', options: ['Standard Membership Rules Agreement', 'Outsider Coach Strict Non-Coaching Policy'], required: true },
      { key: 'memberName', label: 'Member Name', type: 'text', required: true },
      { key: 'membershipId', label: 'Membership ID', type: 'text', required: true },
      { key: 'phone', label: 'Mobile Number', type: 'text', required: true },
      { key: 'acceptedSportswear', label: 'Confirmed sportswear & towel rules', type: 'checkbox', defaultValue: true },
      { key: 'acceptedNoOutsideCoaching', label: 'Confirmed strict prohibition on outsider/unauthorized coaching', type: 'checkbox', defaultValue: true },
    ],
  },

  // =========================================================================
  // 2. FINANCE DEPARTMENT
  // =========================================================================
  {
    formKey: 'fin_budget_transaction',
    department: 'Finance',
    title: 'Monthly Budget Income / Expense Entry',
    sourceFile: 'I _ A G8 Finance/I _ A G8 Finance Documentation/Monthly budget.xlsx',
    description: 'Log department income or expense line items into the Garden 8 monthly budget ledger.',
    category: 'finance',
    fields: [
      { key: 'txType', label: 'Transaction Type', type: 'select', options: ['Expense', 'Income'], required: true },
      { key: 'txDate', label: 'Transaction Date', type: 'date', required: true },
      { key: 'category', label: 'Budget Category', type: 'select', options: ['Memberships', 'Private Training', 'Zones / Classes / SGF', 'Earth Kitchen', 'Equipment & Maintenance', 'Uniforms & Supplies', 'Marketing & Ads', 'Payroll & Commissions', 'Utilities & Rent', 'Other'], required: true },
      { key: 'description', label: 'Description / Vendor', type: 'text', required: true },
      { key: 'amountEgp', label: 'Amount (EGP)', type: 'number', required: true, defaultValue: 0 },
    ],
  },
  {
    formKey: 'fin_uniform_calculator',
    department: 'Finance',
    title: 'Uniform Production Batch Calculator',
    sourceFile: 'I _ A G8 Finance/I _ A G8 Finance Documentation/IA G8 Uniform Production Analysis.xlsx',
    description: 'Calculate total material, production & print cost per batch across staff sizes.',
    category: 'finance',
    fields: [
      { key: 'batchName', label: 'Batch / Collection Name', type: 'text', required: true, placeholder: 'e.g. Coaching Tees Q1' },
      { key: 'quantity', label: 'Total Quantity (Units)', type: 'number', required: true, defaultValue: 25 },
      { key: 'sizeMix', label: 'Size Breakdown (S / M / L / XL / XXL)', type: 'text', defaultValue: 'S:4, M:8, L:8, XL:5' },
      { key: 'materialCostPerUnit', label: 'Material Cost / Unit (EGP)', type: 'number', defaultValue: 180 },
      { key: 'productionCostPerUnit', label: 'Stitching / Production / Unit (EGP)', type: 'number', defaultValue: 110 },
      { key: 'printCostPerUnit', label: 'Screen Print / Embroidery / Unit (EGP)', type: 'number', defaultValue: 65 },
    ],
  },
  {
    formKey: 'fin_equipment_asset',
    department: 'Finance',
    title: 'Equipment Asset & Capital Ledger Entry',
    sourceFile: 'I _ A G8 Finance/I _ A G8 Finance Documentation/G8 Equipment Inventory.xlsx',
    description: 'Register newly acquired Matrix / Technogym / Assault cardio or strength assets.',
    category: 'finance',
    fields: [
      { key: 'brand', label: 'Brand', type: 'select', options: ['Matrix', 'Technogym', 'Assault Fitness', 'Rogue / Custom', 'Electronic / Locker'], required: true },
      { key: 'itemName', label: 'Equipment Item Name', type: 'text', required: true },
      { key: 'model', label: 'Model Code', type: 'text' },
      { key: 'qty', label: 'Quantity', type: 'number', defaultValue: 1, required: true },
      { key: 'unitPriceEgp', label: 'Unit Price (EGP)', type: 'number', defaultValue: 0, required: true },
      { key: 'status', label: 'Operational Status', type: 'select', options: ['Active on Floor', 'Ordered', 'Under Maintenance', 'Decommissioned'], defaultValue: 'Active on Floor' },
    ],
  },

  // =========================================================================
  // 3. FITNESS DEPARTMENT
  // =========================================================================
  {
    formKey: 'fit_coach_exam',
    department: 'Fitness',
    title: 'Coach Hiring Oral & Practical Examination Scorecard',
    sourceFile: 'I _ A G8 Fitness/Fitness Manual.xlsx',
    description: 'Official INZAN coaching assessment covering Motor Units & Anatomy oral exam + Barbell Back Squat, Deadlift & Movement practical exam.',
    category: 'evaluation',
    printable: true,
    fields: [
      { key: 'candidateName', label: 'Candidate Coach Name', type: 'text', required: true, section: 'Candidate' },
      { key: 'targetRole', label: 'Target Position', type: 'select', options: ['Trainee Coach', 'Junior Coach', 'Full-Time Coach', 'Senior Coach', 'Zone Head'], required: true, section: 'Candidate' },
      { key: 'examDate', label: 'Exam Date', type: 'date', required: true, section: 'Candidate' },
      { key: 'oral_anatomy', label: 'Oral 1: Motor Units, Kinesiology & Joint Actions (1–10)', type: 'rating_10', defaultValue: 7, maxPoints: 10, section: 'Oral Exam (50 pts)' },
      { key: 'oral_physiology', label: 'Oral 2: Energy Systems, Hypertrophy & Recovery (1–10)', type: 'rating_10', defaultValue: 7, maxPoints: 10, section: 'Oral Exam (50 pts)' },
      { key: 'oral_programming', label: 'Oral 3: Assessment & Periodization Programming (1–10)', type: 'rating_10', defaultValue: 7, maxPoints: 10, section: 'Oral Exam (50 pts)' },
      { key: 'oral_safety', label: 'Oral 4: Injury Contraindications & Safety (1–10)', type: 'rating_10', defaultValue: 8, maxPoints: 10, section: 'Oral Exam (50 pts)' },
      { key: 'oral_comms', label: 'Oral 5: Client Cueing & Empathy (1–10)', type: 'rating_10', defaultValue: 8, maxPoints: 10, section: 'Oral Exam (50 pts)' },
      { key: 'prac_squat', label: 'Practical 1: BB Back Squat Mechanics & Cueing (1–10)', type: 'rating_10', defaultValue: 8, maxPoints: 10, section: 'Practical Floor Exam (50 pts)' },
      { key: 'prac_dl', label: 'Practical 2: BB Traditional Deadlift Setup & Hip Hinge (1–10)', type: 'rating_10', defaultValue: 8, maxPoints: 10, section: 'Practical Floor Exam (50 pts)' },
      { key: 'prac_press', label: 'Practical 3: Overhead Press & Scapular Control (1–10)', type: 'rating_10', defaultValue: 7, maxPoints: 10, section: 'Practical Floor Exam (50 pts)' },
      { key: 'prac_hinge', label: 'Practical 4: Spotting, Breathing & Bracing Coaching (1–10)', type: 'rating_10', defaultValue: 8, maxPoints: 10, section: 'Practical Floor Exam (50 pts)' },
      { key: 'prac_floor', label: 'Practical 5: Session Pacing & Floor Presence (1–10)', type: 'rating_10', defaultValue: 8, maxPoints: 10, section: 'Practical Floor Exam (50 pts)' },
      { key: 'recommendation', label: 'Hiring Decision', type: 'select', options: ['Pass - Immediate Hire', 'Pass - Trainee Probation', 'Hold / Re-test in 14 Days', 'Reject'] },
      { key: 'notes', label: 'Examiner Notes & Red Flags', type: 'textarea' },
    ],
  },
  {
    formKey: 'fit_coach_monthly_kpi',
    department: 'Fitness',
    title: 'Coach Monthly Assessments & Conversion Check-in',
    sourceFile: 'I _ A G8 Fitness/Fitness Manual.xlsx',
    description: 'Track monthly assessments completed, converted paying PT clients, and active athlete roster.',
    category: 'evaluation',
    fields: [
      { key: 'coachName', label: 'Coach Name', type: 'text', required: true },
      { key: 'monthKey', label: 'Month (YYYY-MM)', type: 'text', required: true },
      { key: 'assessmentsCompleted', label: 'Assessments Completed', type: 'number', defaultValue: 0 },
      { key: 'convertedPt', label: 'Converted to Paid PT Clients', type: 'number', defaultValue: 0 },
      { key: 'payingAthletes', label: 'Total Active Paying Athletes', type: 'number', defaultValue: 0 },
      { key: 'incomeEgp', label: 'Generated PT Revenue (EGP)', type: 'number', defaultValue: 0 },
    ],
  },

  // =========================================================================
  // 4. LEGAL DEPARTMENT
  // =========================================================================
  {
    formKey: 'leg_shoot_rental',
    department: 'Legal',
    title: 'Facility Shoot Rental Agreement & Liability Calculator',
    sourceFile: 'I _ A G8 Legal/rental for shoots.docx',
    description: 'Standard INZAN facility shoot booking (5,000 EGP/hour + 10,000 EGP refundable liability deposit) with printable waiver.',
    category: 'legal',
    printable: true,
    fields: [
      { key: 'productionCompany', label: 'Client / Production Company Name', type: 'text', required: true },
      { key: 'contactPerson', label: 'Authorized Representative', type: 'text', required: true },
      { key: 'contactPhone', label: 'Phone Number', type: 'text', required: true },
      { key: 'shootDate', label: 'Shoot Date', type: 'date', required: true },
      { key: 'hoursBooked', label: 'Hours Booked (× 5,000 EGP/hr)', type: 'number', defaultValue: 4, required: true },
      { key: 'depositCollected', label: '10,000 EGP Refundable Liability Deposit Collected', type: 'checkbox', defaultValue: true },
      { key: 'zonesRequested', label: 'Permitted Shooting Zones', type: 'text', defaultValue: 'Main Floor & Studio' },
      { key: 'notes', label: 'Special Clauses & Crew Size', type: 'textarea' },
    ],
  },
  {
    formKey: 'leg_membership_contract',
    department: 'Legal',
    title: 'Member Terms & Liability Waiver Sign-off',
    sourceFile: 'I _ A G8 Legal/contract.pdf',
    description: 'Printable / digital execution of INZAN Athletics 16-clause Liability & Conduct Membership Contract.',
    category: 'legal',
    printable: true,
    fields: [
      { key: 'memberName', label: 'Member Full Name', type: 'text', required: true },
      { key: 'nationalId', label: 'National ID / Passport', type: 'text', required: true },
      { key: 'phone', label: 'Mobile Number', type: 'text', required: true },
      { key: 'packageName', label: 'Selected Package', type: 'text', required: true },
      { key: 'contractDate', label: 'Contract Date', type: 'date', required: true },
      { key: 'waiverAccepted', label: 'Member accepts Clauses 1–16 (assumption of risk & medical clearance)', type: 'checkbox', defaultValue: true },
    ],
  },
  {
    formKey: 'leg_sponsorship_proposal',
    department: 'Legal',
    title: 'Brand Sponsorship & Display Zone Proposal',
    sourceFile: 'I _ A G8 Legal/Soundcore proposal.docx',
    description: 'Configure brand display/sponsorship placements (Reception Counter Display 40k/qtr, Workout Floor Display, Women Lounge Care, etc.).',
    category: 'legal',
    printable: true,
    fields: [
      { key: 'brandName', label: 'Partner Brand Name', type: 'text', required: true },
      { key: 'placementZone', label: 'Placement Tier', type: 'select', options: ['Front Desk Counter Display (40,000 EGP/qtr)', 'Workout Floor Wall Mount (25,000 EGP/qtr)', 'Women Locker Care Partnership (Rush Brush model)', 'Full Quarterly Bundle (60,000 EGP/qtr)'], required: true },
      { key: 'startDate', label: 'Start Date', type: 'date', required: true },
      { key: 'amountEgp', label: 'Agreed Proposal Value (EGP)', type: 'number', defaultValue: 40000, required: true },
      { key: 'deliverables', label: 'Deliverables & Activations', type: 'textarea' },
    ],
  },

  // =========================================================================
  // 5. MANAGEMENT / EXECUTIVE DEPARTMENT
  // =========================================================================
  {
    formKey: 'mgmt_dept_scorecard',
    department: 'Executive',
    title: 'Monthly Department Performance Evaluation (/100)',
    sourceFile: 'I _ A G8 Management/Monthly Performance Evaluation.xlsx',
    description: 'Official 8-KPI Weighted Scorecard (used across Sales, Fitness, Experience, Operations, Marketing & Accounting).',
    category: 'evaluation',
    printable: true,
    fields: [
      { key: 'targetDepartment', label: 'Department Evaluated', type: 'select', options: ['Sales', 'Fitness', 'Experience', 'Operations', 'Marketing', 'Finance'], required: true },
      { key: 'departmentHead', label: 'Department Head Name', type: 'text', required: true },
      { key: 'evalMonth', label: 'Reporting Month', type: 'text', placeholder: 'e.g. 2026-12', required: true },
      { key: 'kpi1', label: 'KPI 1: Core Target Achievement (1–10)', type: 'rating_10', defaultValue: 8, maxPoints: 10 },
      { key: 'kpi2', label: 'KPI 2: Monthly Plan & Report On-Time Submission (1–10)', type: 'rating_10', defaultValue: 9, maxPoints: 10 },
      { key: 'kpi3', label: 'KPI 3: SOP & Standard Compliance (1–10)', type: 'rating_10', defaultValue: 8, maxPoints: 10 },
      { key: 'kpi4', label: 'KPI 4: Team Attendance & Punctuality (1–10)', type: 'rating_10', defaultValue: 9, maxPoints: 10 },
      { key: 'kpi5', label: 'KPI 5: Inter-Department Coordination (1–10)', type: 'rating_10', defaultValue: 8, maxPoints: 10 },
      { key: 'kpi6', label: 'KPI 6: CRM / System Data Accuracy (1–10)', type: 'rating_10', defaultValue: 9, maxPoints: 10 },
      { key: 'kpi7', label: 'KPI 7: Member Satisfaction / Quality Audit (1–10)', type: 'rating_10', defaultValue: 8, maxPoints: 10 },
      { key: 'kpi8', label: 'KPI 8: Cost Discipline & Initiative (1–10)', type: 'rating_10', defaultValue: 8, maxPoints: 10 },
      { key: 'execNotes', label: 'GM / Executive Review Notes', type: 'textarea' },
    ],
  },

  // =========================================================================
  // 6. MARKETING DEPARTMENT
  // =========================================================================
  {
    formKey: 'mkt_corporate_deal',
    department: 'Marketing',
    title: 'Corporate B2B Deal Sheet & Tier Calculator',
    sourceFile: 'I _ A G8 Marketing/I _ A G8 Marketing Documentation/Design/Corporate Deal Template.xlsx',
    description: 'Generate company deals matching Amazon/EFG/GSK/Nestle/Unilever structure (Flat Rate vs 20+ Athletes Discount).',
    category: 'marketing',
    printable: true,
    fields: [
      { key: 'companyName', label: 'Corporate Partner Name', type: 'text', required: true },
      { key: 'tier', label: 'Discount Tier', type: 'select', options: ['Flat Corporate Rate (10–19 Staff)', '20+ Athletes Enterprise Tier'], required: true },
      { key: 'packageType', label: 'Base Package', type: 'select', options: ['Annual Premium', 'Annual Basic', '6 Months Premium', '3 Months Premium'], required: true },
      { key: 'expectedHeadcount', label: 'Expected Employee Signups', type: 'number', defaultValue: 20 },
      { key: 'validUntil', label: 'Offer Valid Until', type: 'date', required: true },
      { key: 'hrContact', label: 'Company HR / Wellness Contact', type: 'text' },
    ],
  },
  {
    formKey: 'mkt_content_post',
    department: 'Marketing',
    title: 'Media Content Calendar & Shoot Brief',
    sourceFile: 'I _ A G8 Marketing/I _ A G8 Marketing Documentation/G8 Media Content Calendar.xlsx',
    description: 'Plan social posts/reels with INZAN 3 pillars: Coaching & Programs, Member Experience, Wellness Lifestyle.',
    category: 'marketing',
    fields: [
      { key: 'publishDate', label: 'Target Publish Date', type: 'date', required: true },
      { key: 'pillar', label: 'Content Pillar', type: 'select', options: ['Coaching & Programs', 'Member Experience', 'Wellness Lifestyle', 'Promo / Event'], required: true },
      { key: 'format', label: 'Format', type: 'select', options: ['Instagram Reel', 'Carousel Post', 'Story Series', 'Static Editorial'] },
      { key: 'headline', label: 'Hook / Key Message', type: 'text', required: true },
      { key: 'shotZone', label: 'Filming Zone', type: 'text', defaultValue: 'Main Track / Studio' },
      { key: 'ownerName', label: 'Creator / Talent', type: 'text' },
    ],
  },

  // =========================================================================
  // 7. OPERATIONS DEPARTMENT
  // =========================================================================
  {
    formKey: 'ops_bathroom_qc',
    department: 'Operations',
    title: 'Luxury Bathroom, Stalls & Locker Room QC Inspection',
    sourceFile: 'I _ A G8 Operation/I _ A G8 Operation Documentation/Bathrooms.xlsx',
    description: 'Verified shift inspection across Men & Women bathrooms (4 stalls + 4 showers each, outward TP roll, right-side basket, supplies, smart locks).',
    category: 'operations',
    fields: [
      { key: 'zone', label: 'Restroom / Locker Zone', type: 'select', options: ['Male Bathroom (4 Stalls + 4 Showers)', 'Female Bathroom (4 Stalls + 4 Showers)', 'Male Smart Lockers', 'Female Smart Lockers'], required: true },
      { key: 'shift', label: 'Shift', type: 'select', options: ['Morning (7AM-3PM)', 'Evening (3PM-12AM)'], required: true },
      { key: 'inspectDate', label: 'Inspection Date', type: 'date', required: true },
      { key: 'stallsDisinfected', label: 'All toilets/stalls disinfected & flushed', type: 'checkbox', defaultValue: true },
      { key: 'showersDrained', label: 'Shower drains clear, hot water & glass spotless', type: 'checkbox', defaultValue: true },
      { key: 'tpOutward', label: 'Toilet paper rolls full & facing outward', type: 'checkbox', defaultValue: true },
      { key: 'basketRight', label: 'Waste baskets emptied & placed right side of toilet', type: 'checkbox', defaultValue: true },
      { key: 'amenitiesStocked', label: 'Castile soap, lotion, tissues & towels stocked', type: 'checkbox', defaultValue: true },
      { key: 'inspectorNotes', label: 'Cleaner / Supervisor Notes or Maintenance Faults', type: 'textarea' },
    ],
  },

  // =========================================================================
  // 8. SALES DEPARTMENT
  // =========================================================================
  {
    formKey: 'sales_discovery_quote',
    department: 'Sales',
    title: 'Sales Discovery Audit, Tour Checklist & Quote',
    sourceFile: 'I _ A G8 Sales/I _ A G8 Sales Documentation/Nov 2025 Price List.pdf',
    description: '15-minute lead response & tour protocol: audit prospect goals BEFORE quoting official Nov 2025/2026 rack/renew/corporate rates.',
    category: 'sales',
    printable: true,
    fields: [
      { key: 'prospectName', label: 'Prospect Full Name', type: 'text', required: true },
      { key: 'phone', label: 'Mobile Number', type: 'text', required: true },
      { key: 'responseMinutes', label: 'Lead Response Time (Mins, Target <=15)', type: 'number', defaultValue: 5 },
      { key: 'primaryGoal', label: 'Audited Fitness Goal', type: 'select', options: ['Fat Loss / Conditioning', 'Strength & Muscle', 'Rehab & Mobility', 'Combat / Boxing / MMA', 'Corporate / Lifestyle'], required: true },
      { key: 'quotedTier', label: 'Recommended Package', type: 'select', options: ['Annual Premium (25,000 EGP)', 'Annual Basic (23,000 EGP)', 'Renew Basic (17,250 EGP)', 'Renew Premium (18,750 EGP)', 'Student / Early Bird Basic (18,000 EGP)', '1 Month (4,950 EGP)', '1 Week (2,600 EGP)', 'Drop In (600 EGP)'], required: true },
      { key: 'amountEgp', label: 'Quoted Price (EGP)', type: 'number', defaultValue: 25000, required: true },
      { key: 'tourCompleted', label: '12-Zone Facility Tour Completed', type: 'checkbox', defaultValue: true },
      { key: 'notes', label: 'Objections & Next Follow-Up Step', type: 'textarea' },
    ],
  },

  // =========================================================================
  // ALL DEPARTMENTS — MONTHLY PLAN SUBMISSION
  // =========================================================================
  {
    formKey: 'dept_monthly_plan',
    department: 'Executive',
    title: 'Department Monthly Plan Submission',
    sourceFile: 'I _ A G8 Management Planning/Gym Monthly Department Plans.xlsx',
    description: 'Native replacement for the 7 department Monthly Plan Excel sheets (Focus this month, KPI targets, blockers, key initiatives).',
    category: 'planning',
    fields: [
      { key: 'planDepartment', label: 'Department', type: 'select', options: ['Executive', 'Experience', 'Operations', 'Fitness', 'Sales', 'Marketing', 'Finance', 'Legal'], required: true },
      { key: 'planMonth', label: 'Month (YYYY-MM)', type: 'text', required: true },
      { key: 'departmentManager', label: 'Department Manager', type: 'text', required: true },
      { key: 'monthFocus', label: 'Primary Focus This Month', type: 'textarea', required: true },
      { key: 'kpiTargets', label: 'Top 3 Measurable Targets / Numbers', type: 'textarea', required: true },
      { key: 'budgetNeededEgp', label: 'Requested Budget (EGP)', type: 'number', defaultValue: 0 },
      { key: 'supportNeeded', label: 'Cross-Department Dependencies / Blockers', type: 'textarea' },
    ],
  },
];

export function evaluateFormCalculation(
  formKey: string,
  payload: Record<string, unknown>
): { score: number | null; amountEgp: number; gradeLabel: string } {
  const num = (k: string, fallback = 0) => {
    const v = Number(payload[k]);
    return Number.isFinite(v) ? v : fallback;
  };

  if (formKey === 'exp_fd_evaluation') {
    const total =
      num('cs_greet') + num('cs_calls') + num('cs_resolve') + num('cs_tone') + num('cs_followup') +
      num('op_checkin') + num('op_data') + num('op_desk') + num('op_cash') + num('op_handover') +
      num('eng_upsell') + num('eng_feedback') + num('tm_teamwork') + num('tm_punctuality') +
      num('pro_uniform') + num('pro_initiative');
    const score = Math.min(100, Math.max(0, total));
    const gradeLabel =
      score >= 90 ? 'Excellent (10% Bonus Eligible)' : score >= 80 ? 'Very Good' : score >= 70 ? 'Good' : 'Needs Improvement';
    return { score, amountEgp: 0, gradeLabel };
  }

  if (formKey === 'fit_coach_exam') {
    const total =
      num('oral_anatomy') + num('oral_physiology') + num('oral_programming') + num('oral_safety') + num('oral_comms') +
      num('prac_squat') + num('prac_dl') + num('prac_press') + num('prac_hinge') + num('prac_floor');
    const score = Math.min(100, Math.max(0, total));
    return {
      score,
      amountEgp: 0,
      gradeLabel: score >= 80 ? 'Pass (Senior / Full-Time)' : score >= 65 ? 'Pass (Trainee)' : 'Below Standard',
    };
  }

  if (formKey === 'mgmt_dept_scorecard') {
    const raw =
      num('kpi1') + num('kpi2') + num('kpi3') + num('kpi4') +
      num('kpi5') + num('kpi6') + num('kpi7') + num('kpi8');
    const score = Math.round((raw / 80) * 100);
    return {
      score,
      amountEgp: 0,
      gradeLabel: score >= 90 ? 'Outstanding' : score >= 80 ? 'Strong' : score >= 70 ? 'On Track' : 'Action Required',
    };
  }

  if (formKey === 'ops_bathroom_qc') {
    const checks = ['stallsDisinfected', 'showersDrained', 'tpOutward', 'basketRight', 'amenitiesStocked'];
    const passed = checks.filter((k) => Boolean(payload[k])).length;
    const score = Math.round((passed / checks.length) * 100);
    return {
      score,
      amountEgp: 0,
      gradeLabel: score === 100 ? '100% Luxury Standard' : `${passed}/${checks.length} Passed`,
    };
  }

  if (formKey === 'leg_shoot_rental') {
    const hours = Math.max(1, num('hoursBooked', 1));
    const rentalFee = hours * 5000;
    const deposit = payload.depositCollected ? 10000 : 0;
    return {
      score: null,
      amountEgp: rentalFee + deposit,
      gradeLabel: `${rentalFee.toLocaleString()} EGP Fee${deposit ? ' + 10,000 Deposit' : ''}`,
    };
  }

  if (formKey === 'fin_uniform_calculator') {
    const qty = Math.max(0, num('quantity'));
    const unitCost = num('materialCostPerUnit') + num('productionCostPerUnit') + num('printCostPerUnit');
    const total = qty * unitCost;
    return {
      score: null,
      amountEgp: total,
      gradeLabel: `${unitCost.toLocaleString()} EGP/unit`,
    };
  }

  if (formKey === 'fin_equipment_asset') {
    const total = Math.max(1, num('qty', 1)) * Math.max(0, num('unitPriceEgp'));
    return { score: null, amountEgp: total, gradeLabel: `${total.toLocaleString()} EGP Total` };
  }

  const amount = num('amountEgp') || num('deductionEgp') || num('incomeEgp') || num('budgetNeededEgp');
  return {
    score: null,
    amountEgp: Math.max(0, amount),
    gradeLabel: amount > 0 ? `${amount.toLocaleString()} EGP` : 'Submitted',
  };
}
